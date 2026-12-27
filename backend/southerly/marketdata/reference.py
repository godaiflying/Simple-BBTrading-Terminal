"""Real prices from outside sources, for looking at only.

They must never price or fill an order. So these types are deliberately not `Quote`, `Bar` or
`MarketData`, the markets are not in the dealing catalogue, and only the API may import this module
(see the import rules in pyproject.toml).
"""

import threading
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Literal, Protocol

from .base import TIMEFRAMES, FeedUnavailable

PREFIX = "REF:"
# A close is dated midnight UTC and the next one appears the morning after it, US time. So before a
# three-day weekend, a Friday close is still the newest 5.6 days later, on the Wednesday morning.
MAX_CLOSE_AGE_S = 6 * 86400.0


@dataclass(frozen=True)
class ReferenceMarket:
    id: str
    name: str
    asset_class: str
    currency: str
    # Who publishes the price, and how it gets here. Shown beside every price.
    source: str
    feed: str
    # The feed's own name for this market.
    symbol: str
    freshness: Literal["live", "end_of_day"]
    timeframes: tuple[str, ...]
    has_volume: bool
    keywords: str
    decimals: int = 2
    tick: Decimal = Decimal("0.01")


@dataclass(frozen=True)
class ReferencePrice:
    price: Decimal
    # Indices are calculated, not dealt, so they have neither.
    bid: Decimal | None
    ask: Decimal | None
    as_of: datetime
    change_pct: float | None
    change_since: str

    def age(self, at: datetime) -> float:
        return max(0.0, (at - self.as_of).total_seconds())


@dataclass(frozen=True)
class ReferenceBar:
    """`time` is the bar's opening second (Unix, UTC). A daily close repeats it in all four prices."""

    time: int
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: Decimal | None


class ReferenceFeed(Protocol):
    def run(self, stop: threading.Event) -> None:
        """Keeps the feed current until `stop` is set. Runs in a thread of its own."""
        ...

    def price(self, symbol: str) -> ReferencePrice: ...

    def bars(self, symbol: str, timeframe: str, start: int, end: int) -> list[ReferenceBar]:
        """Bars opening in [start, end), oldest first. The last one may still be forming."""
        ...


def _index(symbol: str, name: str, publisher: str, series: str, keywords: str) -> ReferenceMarket:
    return ReferenceMarket(
        f"{PREFIX}{symbol}",
        name,
        "Indices",
        "USD",
        f"{publisher} via FRED",
        "fred",
        series,
        "end_of_day",
        ("1D",),
        False,
        keywords,
    )


_ALL = [
    ReferenceMarket(
        f"{PREFIX}BTCUSD",
        "Bitcoin",
        "Crypto",
        "USD",
        "Coinbase",
        "coinbase",
        "BTC-USD",
        "live",
        tuple(TIMEFRAMES),
        True,
        "btc crypto coin",
    ),
    _index("NDX", "Nasdaq 100", "Nasdaq", "NASDAQ100", "nas100 nasdaq100 us tech 100 index america"),
    _index("COMP", "Nasdaq Composite", "Nasdaq", "NASDAQCOM", "us index america"),
    _index("DJIA", "Dow Jones Industrial Average", "S&P Dow Jones", "DJIA", "us30 wall street 30 us index"),
]

REFERENCE: dict[str, ReferenceMarket] = {m.id: m for m in _ALL}


class ReferenceData:
    """The one place reference prices are read from. A feed that is turned off is simply not in `feeds`."""

    def __init__(self, feeds: Mapping[str, ReferenceFeed]) -> None:
        self._feeds = dict(feeds)
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

    def start(self) -> None:
        self._stop.clear()
        self._threads = [
            threading.Thread(target=feed.run, args=(self._stop,), name=name, daemon=True)
            for name, feed in self._feeds.items()
        ]
        for thread in self._threads:
            thread.start()

    def stop(self) -> None:
        self._stop.set()
        for thread in self._threads:
            thread.join(timeout=3)

    def enabled(self, market: ReferenceMarket) -> bool:
        return market.feed in self._feeds

    def price(self, market: ReferenceMarket) -> ReferencePrice:
        return self._feed(market).price(market.symbol)

    def bars(self, market: ReferenceMarket, timeframe: str, start: int, end: int) -> list[ReferenceBar]:
        return self._feed(market).bars(market.symbol, timeframe, start, end)

    def _feed(self, market: ReferenceMarket) -> ReferenceFeed:
        try:
            return self._feeds[market.feed]
        except KeyError:
            raise FeedUnavailable(f"{market.source} prices are turned off in the settings") from None
