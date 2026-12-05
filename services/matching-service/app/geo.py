import math
from typing import Dict

EARTH_RADIUS_KM = 6371.0088
ROAD_TORTUOSITY_FACTOR = 1.25


def estimate_haversine_eta(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    avg_speed_kmh: float = 28.0,
) -> Dict[str, object]:
    """Compute Haversine distance & road-adjusted ETA with explicit simulation transparency."""
    safe_speed = avg_speed_kmh if avg_speed_kmh > 0 else 28.0
    lat1 = math.radians(origin_lat)
    lat2 = math.radians(dest_lat)
    dlat = math.radians(dest_lat - origin_lat)
    dlng = math.radians(dest_lng - origin_lng)

    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    straight_line_km = EARTH_RADIUS_KM * c
    road_km = round(straight_line_km * ROAD_TORTUOSITY_FACTOR, 3)
    eta_min = round(max(1.0, (road_km / safe_speed) * 60.0), 2)

    return {
        "straight_line_km": round(straight_line_km, 3),
        "distance_km": road_km,
        "estimated_eta_min": eta_min,
        "is_simulated_eta": True,
        "routing_source": "haversine-simulated",
    }
