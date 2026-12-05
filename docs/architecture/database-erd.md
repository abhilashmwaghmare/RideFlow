# RIDEFLOW — PostgreSQL + PostGIS Database ERD

All 12 normalized tables, GIST spatial indexes, check constraints, triggers, and 3 analytics views are defined in [001_init_postgis.sql](file:///c:/Users/Greamio/OneDrive/Desktop/RideFlow/database/migrations/001_init_postgis.sql) and seeded idempotently via [seed.sql](file:///c:/Users/Greamio/OneDrive/Desktop/RideFlow/database/seeds/seed.sql).

## Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "has"
    users ||--o| customer_profiles : "extends (customer)"
    users ||--o| drivers : "extends (driver)"
    drivers ||--o{ vehicles : "owns"
    users ||--o{ fare_rules : "updates (admin)"
    users ||--o{ rides : "books (customer)"
    drivers ||--o{ rides : "fulfills"
    vehicles ||--o{ rides : "used_in"
    rides ||--o{ ride_status_history : "audits"
    rides ||--o{ ride_offers : "dispatches"
    drivers ||--o{ ride_offers : "receives"
    rides ||--o| payments : "billed_by"
    rides ||--o{ ratings : "rated_in"
    users ||--o{ notifications : "notified"
    rides ||--o{ notifications : "triggers"

    users {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar full_name
        varchar phone UK
        varchar role "customer | driver | admin"
        varchar status "active | suspended | deleted"
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        varchar token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
    }

    customer_profiles {
        uuid user_id PK,FK
        varchar default_payment_method
        geography home_location "POINT 4326 (GIST)"
        numeric average_rating
        int total_rides
    }

    drivers {
        uuid user_id PK,FK
        varchar license_number UK
        date license_expiry
        varchar verification_status "pending | verified | rejected | suspended"
        boolean is_online
        boolean is_available
        geography current_location "POINT 4326 (GIST)"
        boolean is_simulated_location
        numeric average_rating
        int total_completed_rides
    }

    vehicles {
        uuid id PK
        uuid driver_id FK
        varchar plate_number UK
        varchar vehicle_class "ECONOMY | COMFORT | XL"
        boolean is_active
    }

    fare_rules {
        uuid id PK
        varchar vehicle_class UK
        numeric base_fare
        numeric per_km_rate
        numeric per_minute_rate
        numeric minimum_fare
        numeric surge_multiplier
    }

    rides {
        uuid id PK
        uuid customer_id FK
        uuid driver_id FK
        uuid vehicle_id FK
        varchar vehicle_class
        varchar status
        geography pickup_location "POINT 4326 (GIST)"
        geography dropoff_location "POINT 4326 (GIST)"
        numeric estimated_distance_km
        numeric estimated_fare
        numeric final_fare
        boolean is_simulated_route
        varchar routing_source
    }

    ride_status_history {
        uuid id PK
        uuid ride_id FK
        varchar from_status
        varchar to_status
        uuid changed_by FK
        jsonb metadata
    }

    ride_offers {
        uuid id PK
        uuid ride_id FK
        uuid driver_id FK
        varchar status "OFFERED | ACCEPTED | DECLINED | EXPIRED"
        numeric distance_to_pickup_km
        numeric estimated_eta_min
        boolean is_simulated_eta
        timestamptz expires_at
    }

    payments {
        uuid id PK
        uuid ride_id UK,FK
        uuid customer_id FK
        uuid driver_id FK
        numeric amount
        varchar payment_method
        varchar status
        boolean is_simulated_payment
        varchar receipt_number UK
        jsonb fare_breakdown
    }

    ratings {
        uuid id PK
        uuid ride_id FK
        uuid rater_id FK
        uuid ratee_id FK
        smallint score "1..5"
        text comment
    }

    notifications {
        uuid id PK
        uuid user_id FK
        uuid ride_id FK
        varchar event_type
        varchar title
        text body
        boolean is_read
    }
```

## Spatial Indexes & Analytics Views

- **GIST Indexes:** `idx_drivers_location_gist`, `idx_rides_pickup_gist`, `idx_rides_dropoff_gist`, `idx_customer_profiles_home_loc_gist` accelerate `ST_DWithin` matching queries to sub-millisecond lookups.
- **SQL KPI Views (read by `analytics-service`):**
  1. `v_daily_ride_kpis` — Daily totals (rides, completed, cancelled, active, gross simulated revenue, avg fare, avg distance).
  2. `v_driver_performance` — Per-driver ratings, completed rides, simulated earnings, and latest PostGIS coordinates.
  3. `v_active_fleet_summary` — Real-time fleet counts (verified, pending, online, available, fleet average rating).
