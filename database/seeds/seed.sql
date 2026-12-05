-- =============================================================================
-- RIDEFLOW — Initial Seed Data (Idempotent)
-- Default Demo Password for all seeded accounts: RideFlow123!
-- Default Simulation Metro Center: Bengaluru (12.9716, 77.5946)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Seed Users (1 Admin, 3 Customers, 5 Drivers)
-- Uses pgcrypto bcrypt (cost 10), compatible with Node.js bcryptjs / bcrypt
-- -----------------------------------------------------------------------------
INSERT INTO users (id, email, password_hash, full_name, phone, role, status)
VALUES
    -- Admin
    ('00000000-0000-4000-8000-000000000001', 'admin@rideflow.dev',    crypt('RideFlow123!', gen_salt('bf', 10)), 'Aarav Ops Admin',   '+15550000001', 'admin',    'active'),
    -- Customers
    ('00000000-0000-4000-8000-000000000101', 'alice@rideflow.dev',    crypt('RideFlow123!', gen_salt('bf', 10)), 'Alice Nair',        '+15550000101', 'customer', 'active'),
    ('00000000-0000-4000-8000-000000000102', 'bob@rideflow.dev',      crypt('RideFlow123!', gen_salt('bf', 10)), 'Bob Verma',         '+15550000102', 'customer', 'active'),
    ('00000000-0000-4000-8000-000000000103', 'clara@rideflow.dev',    crypt('RideFlow123!', gen_salt('bf', 10)), 'Clara Dsouza',      '+15550000103', 'customer', 'active'),
    -- Drivers
    ('00000000-0000-4000-8000-000000000201', 'driver1@rideflow.dev',  crypt('RideFlow123!', gen_salt('bf', 10)), 'Vikram Rao',        '+15550000201', 'driver',   'active'),
    ('00000000-0000-4000-8000-000000000202', 'driver2@rideflow.dev',  crypt('RideFlow123!', gen_salt('bf', 10)), 'Meera Kulkarni',    '+15550000202', 'driver',   'active'),
    ('00000000-0000-4000-8000-000000000203', 'driver3@rideflow.dev',  crypt('RideFlow123!', gen_salt('bf', 10)), 'Rohan Shetty',      '+15550000203', 'driver',   'active'),
    ('00000000-0000-4000-8000-000000000204', 'driver4@rideflow.dev',  crypt('RideFlow123!', gen_salt('bf', 10)), 'Priya Menon',       '+15550000204', 'driver',   'active'),
    ('00000000-0000-4000-8000-000000000205', 'driver5@rideflow.dev',  crypt('RideFlow123!', gen_salt('bf', 10)), 'Karthik Gowda',     '+15550000205', 'driver',   'active')
ON CONFLICT (email) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Seed Customer Profiles
-- -----------------------------------------------------------------------------
INSERT INTO customer_profiles (user_id, default_payment_method, emergency_contact_name, emergency_contact_phone, home_address, home_location)
VALUES
    ('00000000-0000-4000-8000-000000000101', 'SIMULATED_WALLET', 'Dev Nair',    '+15550009101', 'MG Road, Bengaluru',        ST_SetSRID(ST_MakePoint(77.6066, 12.9756), 4326)::geography),
    ('00000000-0000-4000-8000-000000000102', 'SIMULATED_CARD',   'Neha Verma',  '+15550009102', 'Indiranagar, Bengaluru',    ST_SetSRID(ST_MakePoint(77.6408, 12.9784), 4326)::geography),
    ('00000000-0000-4000-8000-000000000103', 'SIMULATED_WALLET', 'Leo Dsouza',  '+15550009103', 'Koramangala, Bengaluru',    ST_SetSRID(ST_MakePoint(77.6245, 12.9352), 4326)::geography)
ON CONFLICT (user_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Seed Drivers (4 verified & online near metro center, 1 pending for Admin review)
-- -----------------------------------------------------------------------------
INSERT INTO drivers (
    user_id, license_number, license_expiry, verification_status, verified_at, verified_by,
    is_online, is_available, current_location, heading_deg, speed_kmh, location_updated_at, is_simulated_location
)
VALUES
    ('00000000-0000-4000-8000-000000000201', 'RF-DL-2026-0001', '2029-12-31', 'verified', NOW(), '00000000-0000-4000-8000-000000000001', TRUE,  TRUE,  ST_SetSRID(ST_MakePoint(77.5946, 12.9716), 4326)::geography, 45.0,  22.5, NOW(), TRUE),
    ('00000000-0000-4000-8000-000000000202', 'RF-DL-2026-0002', '2029-06-30', 'verified', NOW(), '00000000-0000-4000-8000-000000000001', TRUE,  TRUE,  ST_SetSRID(ST_MakePoint(77.6101, 12.9742), 4326)::geography, 120.0, 18.0, NOW(), TRUE),
    ('00000000-0000-4000-8000-000000000203', 'RF-DL-2026-0003', '2028-11-15', 'verified', NOW(), '00000000-0000-4000-8000-000000000001', TRUE,  TRUE,  ST_SetSRID(ST_MakePoint(77.6387, 12.9719), 4326)::geography, 270.0, 26.0, NOW(), TRUE),
    ('00000000-0000-4000-8000-000000000204', 'RF-DL-2026-0004', '2030-03-20', 'verified', NOW(), '00000000-0000-4000-8000-000000000001', TRUE,  TRUE,  ST_SetSRID(ST_MakePoint(77.6221, 12.9389), 4326)::geography, 15.0,  14.0, NOW(), TRUE),
    ('00000000-0000-4000-8000-000000000205', 'RF-DL-2026-0005', '2029-08-01', 'pending',  NULL,  NULL,                                   FALSE, FALSE, ST_SetSRID(ST_MakePoint(77.5806, 12.9611), 4326)::geography, 0.0,   0.0,  NOW(), TRUE)
ON CONFLICT (user_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Seed Vehicles
-- -----------------------------------------------------------------------------
INSERT INTO vehicles (id, driver_id, make, model, year, color, plate_number, vehicle_class, capacity, is_active)
VALUES
    ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'Toyota',  'Corolla',   2022, 'Silver', 'RF-KA01-1001', 'ECONOMY', 4, TRUE),
    ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000202', 'Hyundai', 'Elantra',   2023, 'White',  'RF-KA01-1002', 'COMFORT', 4, TRUE),
    ('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000203', 'Toyota',  'Innova',    2024, 'Black',  'RF-KA01-1003', 'XL',      6, TRUE),
    ('00000000-0000-4000-8000-000000000304', '00000000-0000-4000-8000-000000000204', 'Honda',   'Civic',     2023, 'Blue',   'RF-KA01-1004', 'ECONOMY', 4, TRUE),
    ('00000000-0000-4000-8000-000000000305', '00000000-0000-4000-8000-000000000205', 'Kia',     'Carnival',  2024, 'Grey',   'RF-KA01-1005', 'XL',      7, TRUE)
ON CONFLICT (plate_number) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Seed Dynamic Fare Rules
-- -----------------------------------------------------------------------------
INSERT INTO fare_rules (id, vehicle_class, currency, base_fare, per_km_rate, per_minute_rate, minimum_fare, cancellation_fee, surge_multiplier, is_active, updated_by)
VALUES
    ('00000000-0000-4000-8000-000000000401', 'ECONOMY', 'USD', 2.50, 1.15, 0.25, 4.50, 2.00, 1.00, TRUE, '00000000-0000-4000-8000-000000000001'),
    ('00000000-0000-4000-8000-000000000402', 'COMFORT', 'USD', 4.00, 1.65, 0.35, 6.50, 3.00, 1.00, TRUE, '00000000-0000-4000-8000-000000000001'),
    ('00000000-0000-4000-8000-000000000403', 'XL',      'USD', 5.50, 2.20, 0.45, 8.50, 4.00, 1.00, TRUE, '00000000-0000-4000-8000-000000000001')
ON CONFLICT (vehicle_class) DO NOTHING;

COMMIT;
