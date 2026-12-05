-- =============================================================================
-- RIDEFLOW — Migration 001: Core PostGIS Schema (12 Normalized Tables + Views)
-- Target: PostgreSQL 16 + PostGIS 3.4 (postgis/postgis:16-3.4-alpine)
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Shared trigger function to maintain updated_at timestamps
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 1. users — Authentication identity & RBAC (customer | driver | admin)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    full_name       VARCHAR(160) NOT NULL,
    phone           VARCHAR(32)  NOT NULL UNIQUE,
    role            VARCHAR(16)  NOT NULL CHECK (role IN ('customer', 'driver', 'admin')),
    status          VARCHAR(16)  NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. refresh_tokens — Revocable JWT refresh token store
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  VARCHAR(255) NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ  NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires_at ON refresh_tokens (expires_at);

-- -----------------------------------------------------------------------------
-- 3. customer_profiles — Customer preferences, emergency contact & stats
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_profiles (
    user_id                  UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    default_payment_method   VARCHAR(32) NOT NULL DEFAULT 'SIMULATED_WALLET'
                             CHECK (default_payment_method IN ('SIMULATED_WALLET', 'SIMULATED_CARD', 'CASH')),
    emergency_contact_name   VARCHAR(160),
    emergency_contact_phone  VARCHAR(32),
    home_address             TEXT,
    home_location            GEOGRAPHY(POINT, 4326),
    average_rating           NUMERIC(3, 2) NOT NULL DEFAULT 5.00 CHECK (average_rating BETWEEN 1.00 AND 5.00),
    total_rides              INTEGER       NOT NULL DEFAULT 0 CHECK (total_rides >= 0),
    created_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_profiles_home_loc_gist
    ON customer_profiles USING GIST (home_location);

DROP TRIGGER IF EXISTS trg_customer_profiles_updated_at ON customer_profiles;
CREATE TRIGGER trg_customer_profiles_updated_at
    BEFORE UPDATE ON customer_profiles
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. drivers — Driver verification, availability & PostGIS live coordinates
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drivers (
    user_id                UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    license_number         VARCHAR(64) NOT NULL UNIQUE,
    license_expiry         DATE        NOT NULL,
    verification_status    VARCHAR(16) NOT NULL DEFAULT 'pending'
                           CHECK (verification_status IN ('pending', 'verified', 'rejected', 'suspended')),
    verified_at            TIMESTAMPTZ,
    verified_by            UUID REFERENCES users(id) ON DELETE SET NULL,
    is_online              BOOLEAN     NOT NULL DEFAULT FALSE,
    is_available           BOOLEAN     NOT NULL DEFAULT FALSE,
    current_location       GEOGRAPHY(POINT, 4326),
    heading_deg            NUMERIC(5, 2) CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg <= 360)),
    speed_kmh              NUMERIC(6, 2) CHECK (speed_kmh IS NULL OR speed_kmh >= 0),
    location_updated_at    TIMESTAMPTZ,
    is_simulated_location  BOOLEAN     NOT NULL DEFAULT TRUE,
    average_rating         NUMERIC(3, 2) NOT NULL DEFAULT 5.00 CHECK (average_rating BETWEEN 1.00 AND 5.00),
    total_completed_rides  INTEGER       NOT NULL DEFAULT 0 CHECK (total_completed_rides >= 0),
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drivers_location_gist
    ON drivers USING GIST (current_location);
CREATE INDEX IF NOT EXISTS idx_drivers_match_eligibility
    ON drivers (verification_status, is_online, is_available);

DROP TRIGGER IF EXISTS trg_drivers_updated_at ON drivers;
CREATE TRIGGER trg_drivers_updated_at
    BEFORE UPDATE ON drivers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. vehicles — Registered vehicles belonging to drivers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vehicles (
    id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    driver_id      UUID        NOT NULL REFERENCES drivers(user_id) ON DELETE CASCADE,
    make           VARCHAR(64) NOT NULL,
    model          VARCHAR(64) NOT NULL,
    year           SMALLINT    NOT NULL CHECK (year BETWEEN 1995 AND 2100),
    color          VARCHAR(32) NOT NULL,
    plate_number   VARCHAR(32) NOT NULL UNIQUE,
    vehicle_class  VARCHAR(16) NOT NULL CHECK (vehicle_class IN ('ECONOMY', 'COMFORT', 'XL')),
    capacity       SMALLINT    NOT NULL DEFAULT 4 CHECK (capacity BETWEEN 1 AND 8),
    is_active      BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicles_driver_active ON vehicles (driver_id, is_active);
CREATE INDEX IF NOT EXISTS idx_vehicles_class ON vehicles (vehicle_class);

DROP TRIGGER IF EXISTS trg_vehicles_updated_at ON vehicles;
CREATE TRIGGER trg_vehicles_updated_at
    BEFORE UPDATE ON vehicles
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. fare_rules — Dynamic pricing rules per vehicle class
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fare_rules (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    vehicle_class     VARCHAR(16)    NOT NULL UNIQUE CHECK (vehicle_class IN ('ECONOMY', 'COMFORT', 'XL')),
    currency          CHAR(3)        NOT NULL DEFAULT 'USD',
    base_fare         NUMERIC(10, 2) NOT NULL CHECK (base_fare >= 0),
    per_km_rate       NUMERIC(10, 2) NOT NULL CHECK (per_km_rate >= 0),
    per_minute_rate   NUMERIC(10, 2) NOT NULL CHECK (per_minute_rate >= 0),
    minimum_fare      NUMERIC(10, 2) NOT NULL CHECK (minimum_fare >= 0),
    cancellation_fee  NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (cancellation_fee >= 0),
    surge_multiplier  NUMERIC(4, 2)  NOT NULL DEFAULT 1.00 CHECK (surge_multiplier BETWEEN 1.00 AND 5.00),
    is_active         BOOLEAN        NOT NULL DEFAULT TRUE,
    updated_by        UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_fare_rules_updated_at ON fare_rules;
CREATE TRIGGER trg_fare_rules_updated_at
    BEFORE UPDATE ON fare_rules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. rides — Full ride lifecycle state machine + PostGIS pickup/dropoff
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rides (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    customer_id             UUID           NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    driver_id               UUID REFERENCES drivers(user_id) ON DELETE SET NULL,
    vehicle_id              UUID REFERENCES vehicles(id) ON DELETE SET NULL,
    vehicle_class           VARCHAR(16)    NOT NULL CHECK (vehicle_class IN ('ECONOMY', 'COMFORT', 'XL')),
    status                  VARCHAR(20)    NOT NULL DEFAULT 'REQUESTED'
                            CHECK (status IN (
                                'REQUESTED',
                                'MATCHING',
                                'ACCEPTED',
                                'DRIVER_ARRIVED',
                                'IN_PROGRESS',
                                'COMPLETED',
                                'CANCELLED'
                            )),
    pickup_address          TEXT           NOT NULL,
    pickup_location         GEOGRAPHY(POINT, 4326) NOT NULL,
    dropoff_address         TEXT           NOT NULL,
    dropoff_location        GEOGRAPHY(POINT, 4326) NOT NULL,
    estimated_distance_km   NUMERIC(8, 3)  NOT NULL CHECK (estimated_distance_km >= 0),
    estimated_duration_min  NUMERIC(8, 2)  NOT NULL CHECK (estimated_duration_min >= 0),
    actual_distance_km      NUMERIC(8, 3)  CHECK (actual_distance_km IS NULL OR actual_distance_km >= 0),
    actual_duration_min     NUMERIC(8, 2)  CHECK (actual_duration_min IS NULL OR actual_duration_min >= 0),
    is_simulated_route      BOOLEAN        NOT NULL DEFAULT TRUE,
    routing_source          VARCHAR(64)    NOT NULL DEFAULT 'haversine-simulated',
    estimated_fare          NUMERIC(10, 2) NOT NULL CHECK (estimated_fare >= 0),
    final_fare              NUMERIC(10, 2) CHECK (final_fare IS NULL OR final_fare >= 0),
    surge_multiplier        NUMERIC(4, 2)  NOT NULL DEFAULT 1.00 CHECK (surge_multiplier BETWEEN 1.00 AND 5.00),
    currency                CHAR(3)        NOT NULL DEFAULT 'USD',
    cancelled_by            VARCHAR(16)    CHECK (cancelled_by IS NULL OR cancelled_by IN ('customer', 'driver', 'admin', 'system')),
    cancellation_reason     TEXT,
    requested_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    matched_at              TIMESTAMPTZ,
    accepted_at             TIMESTAMPTZ,
    arrived_at              TIMESTAMPTZ,
    started_at              TIMESTAMPTZ,
    completed_at            TIMESTAMPTZ,
    cancelled_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rides_pickup_gist ON rides USING GIST (pickup_location);
CREATE INDEX IF NOT EXISTS idx_rides_dropoff_gist ON rides USING GIST (dropoff_location);
CREATE INDEX IF NOT EXISTS idx_rides_customer_created ON rides (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rides_driver_created ON rides (driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rides_status_created ON rides (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_rides_updated_at ON rides;
CREATE TRIGGER trg_rides_updated_at
    BEFORE UPDATE ON rides
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. ride_status_history — Immutable audit log of ride state transitions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ride_status_history (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ride_id      UUID        NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    from_status  VARCHAR(20),
    to_status    VARCHAR(20) NOT NULL CHECK (to_status IN (
                     'REQUESTED',
                     'MATCHING',
                     'ACCEPTED',
                     'DRIVER_ARRIVED',
                     'IN_PROGRESS',
                     'COMPLETED',
                     'CANCELLED'
                 )),
    changed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    reason       TEXT,
    metadata     JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ride_status_history_ride ON ride_status_history (ride_id, created_at ASC);

-- -----------------------------------------------------------------------------
-- 9. ride_offers — Matching offers sent to drivers with TTL tracking
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ride_offers (
    id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ride_id                UUID           NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    driver_id              UUID           NOT NULL REFERENCES drivers(user_id) ON DELETE CASCADE,
    status                 VARCHAR(16)    NOT NULL DEFAULT 'OFFERED'
                           CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED')),
    distance_to_pickup_km  NUMERIC(8, 3)  NOT NULL CHECK (distance_to_pickup_km >= 0),
    estimated_eta_min      NUMERIC(8, 2)  NOT NULL CHECK (estimated_eta_min >= 0),
    is_simulated_eta       BOOLEAN        NOT NULL DEFAULT TRUE,
    expires_at             TIMESTAMPTZ    NOT NULL,
    responded_at           TIMESTAMPTZ,
    created_at             TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ride_offers_ride_status ON ride_offers (ride_id, status);
CREATE INDEX IF NOT EXISTS idx_ride_offers_driver_status ON ride_offers (driver_id, status, expires_at);

-- -----------------------------------------------------------------------------
-- 10. payments — Simulated payments & digital receipts (zero real card data)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
    id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ride_id               UUID           NOT NULL UNIQUE REFERENCES rides(id) ON DELETE RESTRICT,
    customer_id           UUID           NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    driver_id             UUID REFERENCES drivers(user_id) ON DELETE SET NULL,
    amount                NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
    currency              CHAR(3)        NOT NULL DEFAULT 'USD',
    payment_method        VARCHAR(32)    NOT NULL DEFAULT 'SIMULATED_WALLET'
                          CHECK (payment_method IN ('SIMULATED_WALLET', 'SIMULATED_CARD', 'CASH')),
    status                VARCHAR(16)    NOT NULL DEFAULT 'PENDING'
                          CHECK (status IN ('PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED')),
    is_simulated_payment  BOOLEAN        NOT NULL DEFAULT TRUE,
    receipt_number        VARCHAR(64)    NOT NULL UNIQUE,
    fare_breakdown        JSONB          NOT NULL DEFAULT '{}'::jsonb,
    paid_at               TIMESTAMPTZ,
    created_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_driver ON payments (driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (status, paid_at DESC);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON payments;
CREATE TRIGGER trg_payments_updated_at
    BEFORE UPDATE ON payments
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 11. ratings — Post-ride ratings between customers and drivers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ratings (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ride_id     UUID        NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    rater_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ratee_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rater_role  VARCHAR(16) NOT NULL CHECK (rater_role IN ('customer', 'driver')),
    score       SMALLINT    NOT NULL CHECK (score BETWEEN 1 AND 5),
    comment     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_ratings_ride_rater UNIQUE (ride_id, rater_id),
    CONSTRAINT chk_ratings_distinct_users CHECK (rater_id <> ratee_id)
);

CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings (ratee_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 12. notifications — Persistent push alerts delivered via notification-service
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ride_id     UUID REFERENCES rides(id) ON DELETE SET NULL,
    event_type  VARCHAR(64)  NOT NULL,
    title       VARCHAR(160) NOT NULL,
    body        TEXT         NOT NULL,
    payload     JSONB        NOT NULL DEFAULT '{}'::jsonb,
    is_read     BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON notifications (user_id, is_read, created_at DESC);

-- =============================================================================
-- Analytics Views (consumed by analytics-service on port 8009)
-- =============================================================================

CREATE OR REPLACE VIEW v_daily_ride_kpis AS
SELECT
    DATE_TRUNC('day', r.created_at) AS metric_date,
    COUNT(*) AS total_rides,
    COUNT(*) FILTER (WHERE r.status = 'COMPLETED') AS completed_rides,
    COUNT(*) FILTER (WHERE r.status = 'CANCELLED') AS cancelled_rides,
    COUNT(*) FILTER (WHERE r.status IN ('REQUESTED', 'MATCHING', 'ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS')) AS active_rides,
    COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'CAPTURED'), 0)::NUMERIC(12, 2) AS gross_revenue,
    COALESCE(AVG(r.final_fare) FILTER (WHERE r.status = 'COMPLETED'), 0)::NUMERIC(10, 2) AS avg_fare,
    COALESCE(AVG(COALESCE(r.actual_distance_km, r.estimated_distance_km)) FILTER (WHERE r.status = 'COMPLETED'), 0)::NUMERIC(8, 2) AS avg_distance_km
FROM rides r
LEFT JOIN payments p ON p.ride_id = r.id
GROUP BY DATE_TRUNC('day', r.created_at)
ORDER BY metric_date DESC;

CREATE OR REPLACE VIEW v_driver_performance AS
SELECT
    d.user_id AS driver_id,
    u.full_name,
    u.email,
    d.verification_status,
    d.is_online,
    d.is_available,
    d.average_rating,
    d.total_completed_rides,
    COUNT(r.id) FILTER (WHERE r.status = 'COMPLETED') AS recorded_completed_rides,
    COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'CAPTURED'), 0)::NUMERIC(12, 2) AS total_earnings,
    ST_Y(d.current_location::geometry) AS current_lat,
    ST_X(d.current_location::geometry) AS current_lng,
    d.is_simulated_location,
    d.location_updated_at
FROM drivers d
JOIN users u ON u.id = d.user_id
LEFT JOIN rides r ON r.driver_id = d.user_id
LEFT JOIN payments p ON p.ride_id = r.id
GROUP BY d.user_id, u.full_name, u.email;

CREATE OR REPLACE VIEW v_active_fleet_summary AS
SELECT
    COUNT(*) AS total_drivers,
    COUNT(*) FILTER (WHERE verification_status = 'verified') AS verified_drivers,
    COUNT(*) FILTER (WHERE verification_status = 'pending') AS pending_verification_drivers,
    COUNT(*) FILTER (WHERE verification_status = 'verified' AND is_online = TRUE) AS online_drivers,
    COUNT(*) FILTER (WHERE verification_status = 'verified' AND is_online = TRUE AND is_available = TRUE) AS available_drivers,
    COALESCE(AVG(average_rating) FILTER (WHERE verification_status = 'verified'), 5.00)::NUMERIC(3, 2) AS fleet_avg_rating
FROM drivers;

COMMIT;
