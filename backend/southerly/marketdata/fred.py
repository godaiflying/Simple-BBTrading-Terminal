"""Daily index closes from FRED's public CSV download. No key.

FRED's terms restrict storing and caching its content, so this holds one copy in memory, never writes
it to the database, and asks for each series a few times a day. Set FRED_CSV_URL blank to turn it off.
"""

import csv
import io
import logging
import threading
from collections.abc import Callable
from datetime import UTC, date, datetime, time
from decimal import Decimal

import httpx

from .base import FeedUnavailable
from .reference import ReferenceBar, ReferencePrice

log = logging.getLogger("southerly.fred")

REFRESH_S = 6 * 3600
RETRY_S = 300


class FredCloses:
    def __init__(
        self,
        url: str,
        series: list[str],
        transport: httpx.BaseTransport | None = None,
        wait: Callable[[threading.Event, float], object] = threading.Event.wait,
    ) -> None:
        self._url = url
        self._http = httpx.Client(timeout=20, transport=transport)
        self._wait = wait
        # Replaced whole, never changed in place, so readers need no lock.
        self._bars: dict[str, list[ReferenceBar]] = {s: [] for s in series}
        self._failed: set[str] = set()

    def run(self, stop: threading.Event) -> None:
        while not stop.is_set():
            for series in self._bars:
                if not stop.is_set():
                    self.refresh(series)
            self._wait(stop, RETRY_S if self._failed else REFRESH_S)

    def refresh(self, series: str) -> None:
        """A failure keeps the closes already held: each is shown with its own date."""
        try:
            answer = self._http.get(self._url, params={"id": series})
            answer.raise_for_status()
            self._bars[series] = parse(answer.text)
            self._failed.discard(series)
        except Exception as error:  # Whatever went wrong, the thread must live to try again.
            self._failed.add(series)
            log.warning("FRED %s failed: %r", series, error)

    def _closes(self, series: str) -> list[ReferenceBar]:
        bars = self._bars[series]
        if not bars:
            state = "did not return its closes" if series in self._failed else "closes are still loading"
            raise FeedUnavailable(f"FRED {state}")
        return bars

    def price(self, symbol: str) -> ReferencePrice:
        bars = self._closes(symbol)
        last = bars[-1]
        before = bars[-2].close if len(bars) > 1 else None
        change = float(last.close / before - 1) * 100 if before else None
        return ReferencePrice(
            last.close, None, None, datetime.fromtimestamp(last.time, UTC), change, "previous close"
        )

    def bars(self, symbol: str, timeframe: str, start: int, end: int) -> list[ReferenceBar]:
        return [b for b in self._closes(symbol) if start <= b.time < end]


def parse(text: str) -> list[ReferenceBar]:
    """Reads `observation_date,SERIES` rows. A holiday has a date and no value."""
    rows = list(csv.reader(io.StringIO(text)))
    if not rows or rows[0][:1] != ["observation_date"]:
        raise ValueError("FRED did not send a CSV of observations")
    out = []
    for day, value in rows[1:]:
        if value in ("", "."):
            continue
        close = Decimal(value)
        opens = int(datetime.combine(date.fromisoformat(day), time(), UTC).timestamp())
        out.append(ReferenceBar(opens, close, close, close, close, None))
    if not out:
        raise ValueError("FRED sent no closes")
    return out
