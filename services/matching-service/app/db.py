import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Generator, Optional

import psycopg2
from psycopg2.extras import RealDictCursor
from psycopg2.pool import SimpleConnectionPool
import redis

from .config import settings

_pool: Optional[SimpleConnectionPool] = None
_redis: Optional[redis.Redis] = None
_kafka_producer: Any = None


def init_connections() -> None:
    global _pool, _redis
    if _pool is None:
        # Free-Tier cap: max 4 connections per service under PostgreSQL max_connections=40
        _pool = SimpleConnectionPool(minconn=1, maxconn=4, dsn=settings.DATABASE_URL)
    if _redis is None:
        _redis = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)


def close_connections() -> None:
    global _pool, _redis, _kafka_producer
    if _pool is not None:
        _pool.closeall()
        _pool = None
    if _redis is not None:
        _redis.close()
        _redis = None
    if _kafka_producer is not None:
        try:
            _kafka_producer.close()
        except Exception:
            pass
        _kafka_producer = None


def get_redis() -> redis.Redis:
    if _redis is None:
        init_connections()
    assert _redis is not None
    return _redis


@contextmanager
def get_db_conn() -> Generator[psycopg2.extensions.connection, None, None]:
    if _pool is None:
        init_connections()
    assert _pool is not None
    conn = _pool.getconn()
    try:
        yield conn
    finally:
        _pool.putconn(conn)


def _get_kafka_producer() -> Any:
    global _kafka_producer
    if _kafka_producer is None:
        from kafka import KafkaProducer

        brokers = [b.strip() for b in settings.KAFKA_BROKERS.split(",") if b.strip()]
        _kafka_producer = KafkaProducer(
            bootstrap_servers=brokers,
            value_serializer=lambda v: json.dumps(v).encode("utf-8"),
        )
    return _kafka_producer


def publish_event(topic: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Publish EventEnvelope compatible with @rideflow/shared over Redis Pub/Sub or Kafka KRaft."""
    envelope = {
        "eventId": str(uuid.uuid4()),
        "topic": topic,
        "occurredAt": datetime.now(timezone.utc).isoformat(),
        "producer": settings.SERVICE_NAME,
        "payload": payload,
    }
    try:
        if settings.EVENT_BUS == "kafka":
            _get_kafka_producer().send(topic, envelope)
        else:
            get_redis().publish(topic, json.dumps(envelope))
    except Exception:
        # Non-fatal if broker is transiently unavailable
        pass
    return envelope


def get_cursor(conn: psycopg2.extensions.connection) -> RealDictCursor:
    return conn.cursor(cursor_factory=RealDictCursor)
