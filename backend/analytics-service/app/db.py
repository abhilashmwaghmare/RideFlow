from contextlib import contextmanager
from typing import Generator, Optional

import psycopg2
from psycopg2.extras import RealDictCursor
from psycopg2.pool import SimpleConnectionPool

from .config import settings

_pool: Optional[SimpleConnectionPool] = None


def init_pool() -> None:
    global _pool
    if _pool is None:
        # Free-Tier cap: max 4 connections per service under PostgreSQL max_connections=40
        _pool = SimpleConnectionPool(minconn=1, maxconn=4, dsn=settings.DATABASE_URL)


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.closeall()
        _pool = None


@contextmanager
def get_db_conn() -> Generator[psycopg2.extensions.connection, None, None]:
    if _pool is None:
        init_pool()
    assert _pool is not None
    conn = _pool.getconn()
    try:
        yield conn
    finally:
        _pool.putconn(conn)


def get_cursor(conn: psycopg2.extensions.connection) -> RealDictCursor:
    return conn.cursor(cursor_factory=RealDictCursor)
