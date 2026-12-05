from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from .config import settings
from .db import get_cursor, get_db_conn, get_redis, publish_event
from .geo import estimate_haversine_eta

DRIVER_LOCK_PREFIX = "rideflow:lock:driver:"
DRIVERS_GEO_KEY = "rideflow:drivers:geo"


def acquire_driver_lock(redis_client: Any, driver_id: str, ride_id: str, ttl_seconds: int) -> bool:
    """Acquire Redis distributed lock (SET NX EX) so two rides cannot offer the same driver simultaneously."""
    key = f"{DRIVER_LOCK_PREFIX}{driver_id}"
    return bool(redis_client.set(key, ride_id, nx=True, ex=ttl_seconds))


def release_driver_lock(redis_client: Any, driver_id: str, ride_id: Optional[str] = None) -> None:
    key = f"{DRIVER_LOCK_PREFIX}{driver_id}"
    if ride_id is None:
        redis_client.delete(key)
        return
    current = redis_client.get(key)
    if current == ride_id:
        redis_client.delete(key)


def find_nearby_drivers(
    lat: float,
    lng: float,
    radius_meters: int = 5000,
    vehicle_class: Optional[str] = None,
    exclude_ride_id: Optional[str] = None,
    limit: int = 10,
) -> List[Dict[str, Any]]:
    """Query PostgreSQL/PostGIS ST_DWithin for verified, online, available nearby drivers."""
    sql = """
        SELECT
            d.user_id AS driver_id,
            u.full_name,
            d.average_rating,
            ST_Y(d.current_location::geometry) AS lat,
            ST_X(d.current_location::geometry) AS lng,
            d.is_simulated_location,
            v.id AS vehicle_id,
            v.make,
            v.model,
            v.plate_number,
            v.vehicle_class,
            ST_Distance(
                d.current_location,
                ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
            ) AS distance_meters
        FROM drivers d
        JOIN users u ON u.id = d.user_id
        JOIN vehicles v ON v.driver_id = d.user_id AND v.is_active = TRUE
        WHERE d.verification_status = 'verified'
          AND d.is_online = TRUE
          AND d.is_available = TRUE
          AND d.current_location IS NOT NULL
          AND ST_DWithin(
              d.current_location,
              ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
              %s
          )
          AND (%s::varchar IS NULL OR v.vehicle_class = %s)
          AND (
              %s::uuid IS NULL
              OR NOT EXISTS (
                  SELECT 1 FROM ride_offers ro
                  WHERE ro.ride_id = %s::uuid
                    AND ro.driver_id = d.user_id
                    AND ro.status IN ('OFFERED', 'DECLINED', 'EXPIRED')
              )
          )
        ORDER BY distance_meters ASC
        LIMIT %s
    """
    with get_db_conn() as conn:
        with get_cursor(conn) as cur:
            cur.execute(
                sql,
                (
                    lng,
                    lat,
                    lng,
                    lat,
                    radius_meters,
                    vehicle_class,
                    vehicle_class,
                    exclude_ride_id,
                    exclude_ride_id,
                    limit,
                ),
            )
            rows = cur.fetchall()

    results: List[Dict[str, Any]] = []
    for r in rows:
        eta = estimate_haversine_eta(
            float(r["lat"]),
            float(r["lng"]),
            lat,
            lng,
            settings.AVG_CITY_SPEED_KMH,
        )
        results.append(
            {
                "driverId": str(r["driver_id"]),
                "fullName": r["full_name"],
                "averageRating": float(r["average_rating"]),
                "lat": float(r["lat"]),
                "lng": float(r["lng"]),
                "isSimulatedLocation": bool(r["is_simulated_location"]),
                "vehicleId": str(r["vehicle_id"]),
                "vehicle": {
                    "make": r["make"],
                    "model": r["model"],
                    "plateNumber": r["plate_number"],
                    "vehicleClass": r["vehicle_class"],
                },
                "distanceMeters": round(float(r["distance_meters"]), 1),
                "distanceKm": eta["distance_km"],
                "estimatedEtaMin": eta["estimated_eta_min"],
                "isSimulatedEta": True,
                "routingSource": "haversine-simulated",
            }
        )
    return results


def dispatch_ride(ride_id: str, radius_meters: Optional[int] = None) -> Dict[str, Any]:
    """Find closest unlocked driver via PostGIS ST_DWithin and issue a TTL-bound ride offer."""
    search_radius = radius_meters or settings.MATCHING_RADIUS_METERS
    offer_ttl = settings.MATCHING_OFFER_TTL_SECONDS
    redis_client = get_redis()

    with get_db_conn() as conn:
        with get_cursor(conn) as cur:
            cur.execute(
                """
                SELECT id, customer_id, vehicle_class, status,
                       ST_Y(pickup_location::geometry) AS pickup_lat,
                       ST_X(pickup_location::geometry) AS pickup_lng
                FROM rides WHERE id = %s
                """,
                (ride_id,),
            )
            ride = cur.fetchone()
            if not ride:
                return {"matched": False, "reason": "RIDE_NOT_FOUND"}
            if ride["status"] not in ("REQUESTED", "MATCHING"):
                return {"matched": False, "reason": f"RIDE_STATUS_{ride['status']}"}

    # Try exact vehicle class first, then fall back to any nearby verified driver if none found
    candidates = find_nearby_drivers(
        lat=float(ride["pickup_lat"]),
        lng=float(ride["pickup_lng"]),
        radius_meters=search_radius,
        vehicle_class=ride["vehicle_class"],
        exclude_ride_id=ride_id,
        limit=10,
    )
    if not candidates:
        candidates = find_nearby_drivers(
            lat=float(ride["pickup_lat"]),
            lng=float(ride["pickup_lng"]),
            radius_meters=search_radius * 2,
            vehicle_class=None,
            exclude_ride_id=ride_id,
            limit=10,
        )

    chosen: Optional[Dict[str, Any]] = None
    for candidate in candidates:
        if acquire_driver_lock(redis_client, candidate["driverId"], ride_id, offer_ttl):
            chosen = candidate
            break

    if chosen is None:
        return {
            "matched": False,
            "rideId": ride_id,
            "reason": "NO_AVAILABLE_DRIVERS_IN_RADIUS",
            "searchedRadiusMeters": search_radius,
        }

    expires_at = datetime.now(timezone.utc) + timedelta(seconds=offer_ttl)
    offer_id = ""
    try:
        with get_db_conn() as conn:
            with get_cursor(conn) as cur:
                cur.execute(
                    """
                    INSERT INTO ride_offers (
                        ride_id, driver_id, status,
                        distance_to_pickup_km, estimated_eta_min, is_simulated_eta, expires_at
                    ) VALUES (%s, %s, 'OFFERED', %s, %s, TRUE, %s)
                    RETURNING id
                    """,
                    (
                        ride_id,
                        chosen["driverId"],
                        chosen["distanceKm"],
                        chosen["estimatedEtaMin"],
                        expires_at,
                    ),
                )
                offer_id = str(cur.fetchone()["id"])

                if ride["status"] == "REQUESTED":
                    cur.execute(
                        """
                        UPDATE rides SET status = 'MATCHING', matched_at = NOW()
                        WHERE id = %s AND status = 'REQUESTED'
                        """,
                        (ride_id,),
                    )
                    cur.execute(
                        """
                        INSERT INTO ride_status_history (ride_id, from_status, to_status, reason)
                        VALUES (%s, 'REQUESTED', 'MATCHING', 'Dispatched offer to nearby driver')
                        """,
                        (ride_id,),
                    )
            conn.commit()
    except Exception:
        release_driver_lock(redis_client, chosen["driverId"], ride_id)
        raise

    publish_event(
        "ride.matched",
        {
            "rideId": ride_id,
            "offerId": offer_id,
            "driverId": chosen["driverId"],
            "customerId": str(ride["customer_id"]),
            "distanceToPickupKm": chosen["distanceKm"],
            "estimatedEtaMin": chosen["estimatedEtaMin"],
            "isSimulatedEta": True,
            "expiresAt": expires_at.isoformat(),
        },
    )

    return {
        "matched": True,
        "rideId": ride_id,
        "offerId": offer_id,
        "driverId": chosen["driverId"],
        "driverName": chosen["fullName"],
        "distanceToPickupKm": chosen["distanceKm"],
        "estimatedEtaMin": chosen["estimatedEtaMin"],
        "isSimulatedEta": True,
        "routingSource": "haversine-simulated",
        "expiresAt": expires_at.isoformat(),
        "lockTtlSeconds": offer_ttl,
    }


def respond_to_offer(offer_id: str, driver_id: str, decision: str) -> Dict[str, Any]:
    """Handle driver ACCEPT or DECLINE atomically with Redis lock cleanup and fallback re-dispatch."""
    redis_client = get_redis()
    normalized = decision.upper()
    if normalized not in ("ACCEPT", "DECLINE"):
        return {"ok": False, "statusCode": 400, "error": "decision must be ACCEPT or DECLINE"}

    with get_db_conn() as conn:
        with get_cursor(conn) as cur:
            cur.execute(
                """
                SELECT ro.id, ro.ride_id, ro.driver_id, ro.status, ro.expires_at,
                       r.customer_id, r.status AS ride_status
                FROM ride_offers ro
                JOIN rides r ON r.id = ro.ride_id
                WHERE ro.id = %s
                FOR UPDATE
                """,
                (offer_id,),
            )
            offer = cur.fetchone()
            if not offer:
                return {"ok": False, "statusCode": 404, "error": "Offer not found"}

            if str(offer["driver_id"]) != driver_id:
                return {"ok": False, "statusCode": 403, "error": "Offer belongs to another driver"}

            ride_id = str(offer["ride_id"])
            customer_id = str(offer["customer_id"])

            if offer["status"] != "OFFERED":
                return {
                    "ok": False,
                    "statusCode": 409,
                    "error": f"Offer already {offer['status']}",
                }

            now = datetime.now(timezone.utc)
            if offer["expires_at"] < now:
                cur.execute(
                    "UPDATE ride_offers SET status = 'EXPIRED', responded_at = NOW() WHERE id = %s",
                    (offer_id,),
                )
                conn.commit()
                release_driver_lock(redis_client, driver_id, ride_id)
                return {"ok": False, "statusCode": 410, "error": "Offer has expired"}

            if normalized == "DECLINE":
                cur.execute(
                    "UPDATE ride_offers SET status = 'DECLINED', responded_at = NOW() WHERE id = %s",
                    (offer_id,),
                )
                conn.commit()
                release_driver_lock(redis_client, driver_id, ride_id)
                fallback = dispatch_ride(ride_id)
                return {
                    "ok": True,
                    "decision": "DECLINED",
                    "offerId": offer_id,
                    "rideId": ride_id,
                    "fallbackMatch": fallback,
                }

            # ACCEPT flow
            if offer["ride_status"] not in ("REQUESTED", "MATCHING"):
                cur.execute(
                    "UPDATE ride_offers SET status = 'EXPIRED', responded_at = NOW() WHERE id = %s",
                    (offer_id,),
                )
                conn.commit()
                release_driver_lock(redis_client, driver_id, ride_id)
                return {
                    "ok": False,
                    "statusCode": 409,
                    "error": f"Ride is no longer available ({offer['ride_status']})",
                }

            cur.execute(
                "SELECT id FROM vehicles WHERE driver_id = %s AND is_active = TRUE LIMIT 1",
                (driver_id,),
            )
            vehicle = cur.fetchone()
            vehicle_id = str(vehicle["id"]) if vehicle else None

            cur.execute(
                "UPDATE ride_offers SET status = 'ACCEPTED', responded_at = NOW() WHERE id = %s",
                (offer_id,),
            )
            cur.execute(
                """
                UPDATE rides
                SET status = 'ACCEPTED',
                    driver_id = %s,
                    vehicle_id = %s,
                    accepted_at = NOW()
                WHERE id = %s
                """,
                (driver_id, vehicle_id, ride_id),
            )
            cur.execute(
                "UPDATE drivers SET is_available = FALSE WHERE user_id = %s",
                (driver_id,),
            )
            cur.execute(
                """
                INSERT INTO ride_status_history (ride_id, from_status, to_status, changed_by, reason)
                VALUES (%s, %s, 'ACCEPTED', %s, 'Driver accepted ride offer')
                """,
                (ride_id, offer["ride_status"], driver_id),
            )
            conn.commit()

    release_driver_lock(redis_client, driver_id, ride_id)
    redis_client.zrem(DRIVERS_GEO_KEY, driver_id)

    accepted_iso = datetime.now(timezone.utc).isoformat()
    publish_event(
        "ride.accepted",
        {
            "rideId": ride_id,
            "driverId": driver_id,
            "customerId": customer_id,
            "vehicleId": vehicle_id or "",
            "acceptedAt": accepted_iso,
        },
    )
    publish_event(
        "ride.status_changed",
        {
            "rideId": ride_id,
            "customerId": customer_id,
            "driverId": driver_id,
            "fromStatus": offer["ride_status"],
            "toStatus": "ACCEPTED",
            "changedBy": driver_id,
            "reason": "Driver accepted ride offer",
        },
    )

    return {
        "ok": True,
        "decision": "ACCEPTED",
        "offerId": offer_id,
        "rideId": ride_id,
        "driverId": driver_id,
        "vehicleId": vehicle_id,
        "acceptedAt": accepted_iso,
    }


def expire_stale_offers_and_retry() -> Dict[str, Any]:
    """Expire offers past expires_at, free Redis locks, and retry matching."""
    redis_client = get_redis()
    expired_rides: List[str] = []

    with get_db_conn() as conn:
        with get_cursor(conn) as cur:
            cur.execute(
                """
                UPDATE ride_offers
                SET status = 'EXPIRED', responded_at = NOW()
                WHERE status = 'OFFERED' AND expires_at < NOW()
                RETURNING id, ride_id, driver_id
                """
            )
            rows = cur.fetchall()
            conn.commit()

    for row in rows:
        ride_id = str(row["ride_id"])
        release_driver_lock(redis_client, str(row["driver_id"]), ride_id)
        expired_rides.append(ride_id)

    retried = [dispatch_ride(rid) for rid in set(expired_rides)]
    return {"expiredCount": len(rows), "retried": retried}
