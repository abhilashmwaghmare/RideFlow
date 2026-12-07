#!/usr/bin/env bash
# ==============================================================================
# RIDEFLOW — Idempotent PostgreSQL/PostGIS Migration Runner
# Tracks applied files in `schema_migrations` so new 002_*.sql, 003_*.sql
# migrations can be safely applied to existing databases in local/EC2/CI/CD.
#
# Usage:
#   ./scripts/migrate.sh              # Apply pending migrations via Docker Compose postgres
#   ./scripts/migrate.sh --seed       # Apply pending migrations + idempotent seed.sql
#   DATABASE_URL=postgresql://... ./scripts/migrate.sh  # Run directly with psql
# ==============================================================================

set -euo pipefail

RUN_SEED=false
for arg in "$@"; do
  if [ "$arg" = "--seed" ]; then
    RUN_SEED=true
  fi
done

run_psql() {
  if [ -n "${DATABASE_URL:-}" ] && command -v psql >/dev/null 2>&1; then
    psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 "$@"
  else
    docker exec -i rideflow-postgres psql -U "${POSTGRES_USER:-rideflow}" -d "${POSTGRES_DB:-rideflow}" -v ON_ERROR_STOP=1 "$@"
  fi
}

echo "==> Ensuring schema_migrations tracking table exists..."
run_psql <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename   VARCHAR(255) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

for file in database/migrations/*.sql; do
  [ -e "$file" ] || continue
  fname=$(basename "$file")
  already=$(run_psql -tAc "SELECT 1 FROM schema_migrations WHERE filename = '${fname}'" | tr -d '[:space:]')
  if [ "$already" = "1" ]; then
    echo "  [SKIP] ${fname} (already applied)"
  else
    echo "  [APPLY] ${fname}..."
    run_psql < "$file"
    run_psql -c "INSERT INTO schema_migrations (filename) VALUES ('${fname}') ON CONFLICT DO NOTHING;"
    echo "  [DONE] ${fname}"
  fi
done

if [ "${RUN_SEED}" = "true" ]; then
  echo "==> Applying idempotent seed data (database/seeds/seed.sql)..."
  run_psql < database/seeds/seed.sql
  echo "  [DONE] seed.sql"
fi

echo "==> Migration check complete."
