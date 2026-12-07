import os


class Settings:
    SERVICE_NAME: str = "analytics-service"
    PORT: int = int(os.getenv("PORT", "8009"))
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql://rideflow:rideflow_dev_password_change_me@postgres:5432/rideflow",
    )
    JWT_ACCESS_SECRET: str = os.getenv(
        "JWT_ACCESS_SECRET",
        "change_me_access_secret_min_32_chars_rideflow_2026",
    )


settings = Settings()
