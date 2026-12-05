from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
import jwt
from prometheus_client import CONTENT_TYPE_LATEST, Counter, generate_latest

from .config import settings
from .db import close_pool, get_db_conn, init_pool
from .queries import (
    fetch_daily_kpis,
    fetch_driver_leaderboard,
    fetch_overview,
    fetch_pickup_heatmap,
    fetch_ride_status_breakdown,
)

ANALYTICS_QUERIES = Counter(
    "rideflow_analytics_queries_total",
    "Total analytics API queries served",
    ["endpoint"],
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_pool()
    yield
    close_pool()


app = FastAPI(title="RideFlow Analytics Service", version="1.0.0", lifespan=lifespan)


def require_admin(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization Bearer token")
    token = authorization[7:].strip()
    try:
        claims = jwt.decode(token, settings.JWT_ACCESS_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired access token")
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    return claims


@app.get("/health")
def health():
    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
        return {"status": "ok", "service": settings.SERVICE_NAME, "db": "connected"}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"unhealthy: {exc}")


@app.get("/metrics")
def metrics():
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.get("/analytics/overview")
def api_overview(_admin: Dict[str, Any] = Depends(require_admin)):
    ANALYTICS_QUERIES.labels(endpoint="overview").inc()
    with get_db_conn() as conn:
        return fetch_overview(conn)


@app.get("/analytics/daily")
def api_daily(
    days: int = Query(default=14, ge=1, le=90),
    _admin: Dict[str, Any] = Depends(require_admin),
):
    ANALYTICS_QUERIES.labels(endpoint="daily").inc()
    with get_db_conn() as conn:
        return {"days": days, "series": fetch_daily_kpis(conn, days=days)}


@app.get("/analytics/drivers")
def api_drivers(
    limit: int = Query(default=25, ge=1, le=100),
    _admin: Dict[str, Any] = Depends(require_admin),
):
    ANALYTICS_QUERIES.labels(endpoint="drivers").inc()
    with get_db_conn() as conn:
        return {"drivers": fetch_driver_leaderboard(conn, limit=limit)}


@app.get("/analytics/ride-status-breakdown")
def api_breakdown(_admin: Dict[str, Any] = Depends(require_admin)):
    ANALYTICS_QUERIES.labels(endpoint="breakdown").inc()
    with get_db_conn() as conn:
        return fetch_ride_status_breakdown(conn)


@app.get("/analytics/pickup-heatmap")
def api_heatmap(
    limit: int = Query(default=200, ge=10, le=1000),
    _admin: Dict[str, Any] = Depends(require_admin),
):
    ANALYTICS_QUERIES.labels(endpoint="heatmap").inc()
    with get_db_conn() as conn:
        return {"points": fetch_pickup_heatmap(conn, limit=limit)}
