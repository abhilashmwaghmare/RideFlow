from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
import jwt
from prometheus_client import CONTENT_TYPE_LATEST, Counter, generate_latest
from pydantic import BaseModel

from .config import settings
from .db import close_connections, get_cursor, get_db_conn, get_redis, init_connections
from .matcher import (
    dispatch_ride,
    expire_stale_offers_and_retry,
    find_nearby_drivers,
    respond_to_offer,
)

MATCH_REQUESTS = Counter(
    "rideflow_matching_requests_total",
    "Total matching operations handled by matching-service",
    ["operation", "outcome"],
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_connections()
    yield
    close_connections()


app = FastAPI(title="RideFlow Matching Service", version="1.0.0", lifespan=lifespan)


def require_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization Bearer token")
    token = authorization[7:].strip()
    try:
        return jwt.decode(token, settings.JWT_ACCESS_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired access token")


class DispatchBody(BaseModel):
    ride_id: str
    radius_meters: Optional[int] = None


class OfferResponseBody(BaseModel):
    decision: str


@app.get("/health")
def health():
    try:
        with get_db_conn() as conn:
            with get_cursor(conn) as cur:
                cur.execute("SELECT 1")
        pong = get_redis().ping()
        return {
            "status": "ok",
            "service": settings.SERVICE_NAME,
            "db": "connected",
            "redis": "connected" if pong else "degraded",
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"unhealthy: {exc}")


@app.get("/metrics")
def metrics():
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.post("/matching/dispatch")
def api_dispatch(body: DispatchBody, _user: Dict[str, Any] = Depends(require_user)):
    result = dispatch_ride(body.ride_id, body.radius_meters)
    MATCH_REQUESTS.labels(
        operation="dispatch",
        outcome="matched" if result.get("matched") else "unmatched",
    ).inc()
    return result


@app.get("/matching/offers/pending")
def api_pending_offers(user: Dict[str, Any] = Depends(require_user)):
    if user.get("role") not in ("driver", "admin"):
        raise HTTPException(status_code=403, detail="Only drivers or admins can view offers")

    # Opportunistically expire stale offers before listing
    expire_stale_offers_and_retry()

    driver_id = user["sub"]
    with get_db_conn() as conn:
        with get_cursor(conn) as cur:
            cur.execute(
                """
                SELECT
                    ro.id AS offer_id,
                    ro.ride_id,
                    ro.status,
                    ro.distance_to_pickup_km,
                    ro.estimated_eta_min,
                    ro.is_simulated_eta,
                    ro.expires_at,
                    r.pickup_address,
                    ST_Y(r.pickup_location::geometry) AS pickup_lat,
                    ST_X(r.pickup_location::geometry) AS pickup_lng,
                    r.dropoff_address,
                    ST_Y(r.dropoff_location::geometry) AS dropoff_lat,
                    ST_X(r.dropoff_location::geometry) AS dropoff_lng,
                    r.estimated_fare,
                    r.estimated_distance_km,
                    r.vehicle_class,
                    r.currency
                FROM ride_offers ro
                JOIN rides r ON r.id = ro.ride_id
                WHERE ro.driver_id = %s
                  AND ro.status = 'OFFERED'
                  AND ro.expires_at > NOW()
                ORDER BY ro.created_at DESC
                """,
                (driver_id,),
            )
            rows = cur.fetchall()

    return {
        "offers": [
            {
                "offerId": str(r["offer_id"]),
                "rideId": str(r["ride_id"]),
                "status": r["status"],
                "distanceToPickupKm": float(r["distance_to_pickup_km"]),
                "estimatedEtaMin": float(r["estimated_eta_min"]),
                "isSimulatedEta": bool(r["is_simulated_eta"]),
                "routingSource": "haversine-simulated",
                "expiresAt": r["expires_at"].isoformat(),
                "pickupAddress": r["pickup_address"],
                "pickupLocation": {"lat": float(r["pickup_lat"]), "lng": float(r["pickup_lng"])},
                "dropoffAddress": r["dropoff_address"],
                "dropoffLocation": {
                    "lat": float(r["dropoff_lat"]),
                    "lng": float(r["dropoff_lng"]),
                },
                "estimatedFare": float(r["estimated_fare"]),
                "estimatedDistanceKm": float(r["estimated_distance_km"]),
                "vehicleClass": r["vehicle_class"],
                "currency": r["currency"],
            }
            for r in rows
        ]
    }


@app.post("/matching/offers/{offer_id}/respond")
def api_respond_offer(
    offer_id: str,
    body: OfferResponseBody,
    user: Dict[str, Any] = Depends(require_user),
):
    if user.get("role") != "driver":
        raise HTTPException(status_code=403, detail="Only drivers can respond to ride offers")
    result = respond_to_offer(offer_id, user["sub"], body.decision)
    if not result.get("ok"):
        MATCH_REQUESTS.labels(operation="respond", outcome="rejected").inc()
        raise HTTPException(
            status_code=int(result.get("statusCode", 400)),
            detail=result.get("error", "Failed to process offer"),
        )
    MATCH_REQUESTS.labels(operation="respond", outcome=result["decision"].lower()).inc()
    return result


@app.post("/matching/expire-stale")
def api_expire_stale(_user: Dict[str, Any] = Depends(require_user)):
    return expire_stale_offers_and_retry()


@app.get("/matching/nearby-drivers")
def api_nearby_drivers(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_m: int = Query(default=5000, ge=100, le=50000),
    vehicle_class: Optional[str] = Query(default=None),
    _user: Dict[str, Any] = Depends(require_user),
):
    drivers = find_nearby_drivers(
        lat=lat, lng=lng, radius_meters=radius_m, vehicle_class=vehicle_class
    )
    return {
        "drivers": drivers,
        "radiusMeters": radius_m,
        "simulation": {
            "isSimulated": True,
            "routingSource": "haversine-simulated",
            "note": "Distances queried via PostGIS ST_DWithin; ETAs estimated via Haversine math.",
        },
    }
