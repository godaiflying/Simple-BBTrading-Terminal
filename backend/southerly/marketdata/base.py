"""The market-data boundary. Charts, tickets, the simulator and backtests all read through this,
so a provider (OpenBB for research, IG for execution quotes) can be swapped in behind it."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Protocol

TIMEFRAMES: dict[str, int] = {"1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1D": 86400}


class FeedUnavailable(Exception):
    """The feed cannot give a usable price. Callers must not fall back to an old one silently."""


@dataclass(frozen=True)
class Quote:
    instrument_id: str
    bid: Decimal
    ask: Decimal
    as_of: datetime
    source: str
    market_status: str
    day_change_pct: float

    @property
    def mid(self) -> Decimal:
        return (self.bid + self.ask) / 2

    def entry(self, side: str) -> Decimal:
        """Price paid to trade in this direction now."""
        return self.ask if side == "buy" else self.bid

    def age(self, at: datetime) -> float:
        return max(0.0, (at - self.as_of).total_seconds())


@dataclass(frozen=True)
class Bar:
    """Mid prices. `time` is the bar's opening second (Unix, UTC)."""

    time: int
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int | None


class MarketData(Protocol):
    def quote(self, instrument_id: str) -> Quote: ...

    def bars(self, instrument_id: str, timeframe: str, start: int, end: int) -> list[Bar]:
        """Bars opening in [start, end). The last one may still be forming."""
        ...

    def fx_to_aud(self, currency: str) -> Decimal:
        """AUD per unit of `currency`, now."""
        ...

    def fx_history(self, currency: str, times: list[int]) -> dict[int, Decimal]:
        """AUD per unit of `currency` at each of the given ascending times."""
        ...
