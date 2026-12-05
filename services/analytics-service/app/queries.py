from typing import Any, Dict, List


def compute_completion_rate(total_rides: int, completed_rides: int) -> float:
    if total_rides <= 0:
        return 0.0
    return round((completed_rides / total_rides) * 100.0, 2)


def fetch_overview(conn: Any) -> Dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                COALESCE(SUM(total_rides), 0) AS total_rides,
                COALESCE(SUM(completed_rides), 0) AS completed_rides,
                COALESCE(SUM(cancelled_rides), 0) AS cancelled_rides,
                COALESCE(SUM(active_rides), 0) AS active_rides,
                COALESCE(SUM(gross_revenue), 0)::float AS gross_revenue,
                COALESCE(AVG(avg_fare) FILTER (WHERE completed_rides > 0), 0)::float AS avg_fare,
                COALESCE(AVG(avg_distance_km) FILTER (WHERE completed_rides > 0), 0)::float AS avg_distance_km
            FROM v_daily_ride_kpis
            """
        )
        ride_row = cur.fetchone()

        cur.execute(
            """
            SELECT
                total_drivers,
                verified_drivers,
                pending_verification_drivers,
                online_drivers,
                available_drivers,
                fleet_avg_rating::float AS fleet_avg_rating
            FROM v_active_fleet_summary
            """
        )
        fleet_row = cur.fetchone()

        cur.execute("SELECT COUNT(*) FROM users WHERE role = 'customer' AND status = 'active'")
        active_customers = int(cur.fetchone()[0])

    total_rides = int(ride_row[0])
    completed_rides = int(ride_row[1])
    cancelled_rides = int(ride_row[2])
    active_rides = int(ride_row[3])

    return {
        "rides": {
            "total": total_rides,
            "completed": completed_rides,
            "cancelled": cancelled_rides,
            "active": active_rides,
            "completionRatePct": compute_completion_rate(total_rides, completed_rides),
            "avgFare": round(float(ride_row[5]), 2),
            "avgDistanceKm": round(float(ride_row[6]), 2),
        },
        "revenue": {
            "grossSimulatedRevenue": round(float(ride_row[4]), 2),
            "currency": "USD",
            "isSimulatedPayment": True,
        },
        "fleet": {
            "totalDrivers": int(fleet_row[0]) if fleet_row else 0,
            "verifiedDrivers": int(fleet_row[1]) if fleet_row else 0,
            "pendingVerificationDrivers": int(fleet_row[2]) if fleet_row else 0,
            "onlineDrivers": int(fleet_row[3]) if fleet_row else 0,
            "availableDrivers": int(fleet_row[4]) if fleet_row else 0,
            "fleetAvgRating": round(float(fleet_row[5]), 2) if fleet_row else 5.0,
        },
        "customers": {
            "activeCustomers": active_customers,
        },
    }


def fetch_daily_kpis(conn: Any, days: int = 14) -> List[Dict[str, Any]]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                TO_CHAR(metric_date, 'YYYY-MM-DD') AS date,
                total_rides,
                completed_rides,
                cancelled_rides,
                active_rides,
                gross_revenue::float AS gross_revenue,
                avg_fare::float AS avg_fare,
                avg_distance_km::float AS avg_distance_km
            FROM v_daily_ride_kpis
            WHERE metric_date >= NOW() - (%s || ' days')::interval
            ORDER BY metric_date ASC
            """,
            (days,),
        )
        rows = cur.fetchall()

    return [
        {
            "date": r[0],
            "totalRides": int(r[1]),
            "completedRides": int(r[2]),
            "cancelledRides": int(r[3]),
            "activeRides": int(r[4]),
            "grossRevenue": round(float(r[5]), 2),
            "avgFare": round(float(r[6]), 2),
            "avgDistanceKm": round(float(r[7]), 2),
        }
        for r in rows
    ]


def fetch_driver_leaderboard(conn: Any, limit: int = 25) -> List[Dict[str, Any]]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                driver_id,
                full_name,
                email,
                verification_status,
                is_online,
                is_available,
                average_rating::float AS average_rating,
                total_completed_rides,
                total_earnings::float AS total_earnings,
                current_lat,
                current_lng,
                is_simulated_location,
                location_updated_at
            FROM v_driver_performance
            ORDER BY total_earnings DESC, total_completed_rides DESC
            LIMIT %s
            """,
            (limit,),
        )
        rows = cur.fetchall()

    return [
        {
            "driverId": str(r[0]),
            "fullName": r[1],
            "email": r[2],
            "verificationStatus": r[3],
            "isOnline": bool(r[4]),
            "isAvailable": bool(r[5]),
            "averageRating": round(float(r[6]), 2),
            "totalCompletedRides": int(r[7]),
            "totalEarnings": round(float(r[8]), 2),
            "currentLocation": (
                {
                    "lat": float(r[9]),
                    "lng": float(r[10]),
                    "isSimulatedLocation": bool(r[11]),
                    "updatedAt": r[12].isoformat() if r[12] else None,
                }
                if r[9] is not None and r[10] is not None
                else None
            ),
        }
        for r in rows
    ]


def fetch_ride_status_breakdown(conn: Any) -> Dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT status, COUNT(*) AS count
            FROM rides
            GROUP BY status
            ORDER BY count DESC
            """
        )
        by_status = [{"status": r[0], "count": int(r[1])} for r in cur.fetchall()]

        cur.execute(
            """
            SELECT vehicle_class, COUNT(*) AS count,
                   COALESCE(SUM(final_fare) FILTER (WHERE status = 'COMPLETED'), 0)::float AS revenue
            FROM rides
            GROUP BY vehicle_class
            ORDER BY count DESC
            """
        )
        by_vehicle_class = [
            {
                "vehicleClass": r[0],
                "count": int(r[1]),
                "revenue": round(float(r[2]), 2),
            }
            for r in cur.fetchall()
        ]

    return {"byStatus": by_status, "byVehicleClass": by_vehicle_class}


def fetch_pickup_heatmap(conn: Any, limit: int = 200) -> List[Dict[str, Any]]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                id,
                ST_Y(pickup_location::geometry) AS lat,
                ST_X(pickup_location::geometry) AS lng,
                status,
                vehicle_class,
                created_at
            FROM rides
            ORDER BY created_at DESC
            LIMIT %s
            """,
            (limit,),
        )
        rows = cur.fetchall()

    return [
        {
            "rideId": str(r[0]),
            "lat": float(r[1]),
            "lng": float(r[2]),
            "status": r[3],
            "vehicleClass": r[4],
            "createdAt": r[5].isoformat() if r[5] else None,
        }
        for r in rows
    ]
