"""Key/value application state shared by the API and the worker."""

import threading
import time
from datetime import datetime
from typing import Any

from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .clock import now
from .config import settings
from .marketdata.synthetic import SyntheticMarket
from .models import AppState

OUTAGE_KEY = "feed_outage"
HEARTBEAT_KEY = "worker_heartbeat"


def get(session: Session, key: str) -> dict[str, Any] | None:
    row = session.get(AppState, key)
    return row.value if row else None


def put(session: Session, key: str, value: dict[str, Any]) -> None:
    at = now()
    session.execute(
        insert(AppState)
        .values(key=key, value=value, updated_at=at)
        .on_conflict_do_update(index_elements=["key"], set_={"value": value, "updated_at": at})
    )


class OutageFlag:
    """The simulated-outage switch, re-read at most once a second.

    Quotes are read while callers already hold a pooled connection, so this uses one connection of its
    own. Sharing the main pool here could deadlock it under load.
    """

    def __init__(self, ttl_s: float = 1.0) -> None:
        self._engine = create_engine(settings.database_url, pool_size=1, max_overflow=0, pool_pre_ping=True)
        self._lock = threading.Lock()
        self._ttl_s = ttl_s
        self._read_at = float("-inf")
        self._since: datetime | None = None

    def __call__(self) -> datetime | None:
        with self._lock:
            if time.monotonic() - self._read_at > self._ttl_s:
                with Session(self._engine) as session:
                    value = get(session, OUTAGE_KEY)
                self._since = datetime.fromisoformat(value["since"]) if value and value["since"] else None
                self._read_at = time.monotonic()
            return self._since

    def clear(self) -> None:
        with self._lock:
            self._read_at = float("-inf")


outage_since = OutageFlag()
market = SyntheticMarket(frozen_at=outage_since)
