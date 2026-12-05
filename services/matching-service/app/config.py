import os


class Settings:
    SERVICE_NAME: str = "matching-service"
    PORT: int = int(os.getenv("PORT", "8005"))
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql://rideflow:rideflow_dev_password_change_me@postgres:5432/rideflow",
    )
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://redis:6379")
    EVENT_BUS: str = os.getenv("EVENT_BUS", "redis")
    KAFKA_BROKERS: str = os.getenv("KAFKA_BROKERS", "kafka:9092")
    JWT_ACCESS_SECRET: str = os.getenv(
        "JWT_ACCESS_SECRET",
        "change_me_access_secret_min_32_chars_rideflow_2026",
    )
    MATCHING_RADIUS_METERS: int = int(os.getenv("MATCHING_RADIUS_METERS", "5000"))
    MATCHING_OFFER_TTL_SECONDS: int = int(os.getenv("MATCHING_OFFER_TTL_SECONDS", "15"))
    AVG_CITY_SPEED_KMH: float = float(os.getenv("AVG_CITY_SPEED_KMH", "28"))


settings = Settings()
