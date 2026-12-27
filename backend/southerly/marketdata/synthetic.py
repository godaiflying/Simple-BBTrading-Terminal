"""Deterministic synthetic market.

The log price is a sum of value-noise octaves (periods of 2^1..2^25 seconds, amplitude growing with
sqrt(period), which gives random-walk-like scaling). Any instant can be evaluated directly, so quotes,
every bar timeframe and backtests agree with each other and are identical on every machine.

Limits worth knowing: the market never closes, bars never gap, and nothing here says anything about
how a strategy would do on real prices.
"""

import hashlib
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from functools import lru_cache

import numpy as np

from ..clock import now
from ..instruments import CATALOGUE, Instrument
from .base import TIMEFRAMES, Bar, FeedUnavailable, Quote

SOURCE = "Synthetic fixture"
_OCTAVES = range(1, 26)
_YEAR_S = 365.25 * 86400


def _hash01(seed: int, cells: np.ndarray) -> np.ndarray:
    """splitmix64 finaliser mapped to [-1, 1)."""
    with np.errstate(over="ignore"):
        z = cells.astype(np.uint64) + np.uint64(seed)
        z = (z ^ (z >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
        z = (z ^ (z >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
        z = z ^ (z >> np.uint64(31))
    return z.astype(np.float64) / 2**63 - 1.0


def _seed(instrument_id: str, octave: int) -> int:
    return int.from_bytes(hashlib.sha256(f"{instrument_id}/{octave}".encode()).digest()[:8], "big")


def _mid(instrument: Instrument, seconds: np.ndarray) -> np.ndarray:
    per_second = instrument.annual_vol / np.sqrt(_YEAR_S)
    log_price = np.zeros(len(seconds))
    for k in _OCTAVES:
        period = 1 << k
        cells, offset = np.divmod(seconds, period)
        first, last = int(cells[0]), int(cells[-1])
        seed = _seed(instrument.id, k)
        # Few distinct cells at long periods: hash each once, then index.
        knots = _hash01(seed, np.arange(first, last + 2, dtype=np.int64))
        i = cells - first
        t = offset / period
        t = t * t * (3 - 2 * t)
        log_price += per_second * np.sqrt(period) * (knots[i] * (1 - t) + knots[i + 1] * t)
    return float(instrument.base_price) * np.exp(log_price)


def _price(instrument: Instrument, value: float) -> Decimal:
    return instrument.round_price(Decimal(repr(float(value))))


def _build_bars(instrument: Instrument, step: int, first: int, count: int, until: int) -> list[Bar]:
    """`count` bars from `first`; samples after `until` are not looked at."""
    grid = 10 if step == 60 else 60
    per_bar = step // grid
    # Each bar includes the next bar's first sample as its close.
    seconds = np.minimum(first + np.arange(count * per_bar + 1, dtype=np.int64) * grid, until)
    mids = _mid(instrument, seconds)
    index = np.arange(count)[:, None] * per_bar + np.arange(per_bar + 1)[None, :]
    table = mids[index]
    volumes = _volumes(instrument, step, first, count, until)
    highs, lows = table.max(axis=1), table.min(axis=1)
    return [
        Bar(
            first + n * step,
            _price(instrument, table[n, 0]),
            _price(instrument, highs[n]),
            _price(instrument, lows[n]),
            _price(instrument, table[n, -1]),
            int(volumes[n]) if instrument.has_volume else None,
        )
        for n in range(count)
    ]


def _volumes(instrument: Instrument, step: int, first: int, count: int, until: int) -> np.ndarray:
    opens = first + np.arange(count) * step
    noise = np.exp(0.5 * _hash01(_seed(instrument.id, 0) ^ step, opens // step))
    elapsed = np.clip((until - opens) / step, 0, 1)
    return 40.0 * step / 60 * noise * elapsed


@lru_cache(maxsize=64)
def _closed_block(instrument_id: str, step: int, block: int) -> tuple[Bar, ...]:
    """256 completed bars. History never changes, so it is cached."""
    first = block * 256 * step
    return tuple(_build_bars(CATALOGUE[instrument_id], step, first, 256, first + 256 * step))


class SyntheticMarket:
    def __init__(
        self, clock: Callable[[], datetime] = now, frozen_at: Callable[[], datetime | None] = lambda: None
    ) -> None:
        self._clock = clock
        self._frozen_at = frozen_at

    def _instrument(self, instrument_id: str) -> Instrument:
        try:
            return CATALOGUE[instrument_id]
        except KeyError:
            raise FeedUnavailable(f"No fixture data for {instrument_id}") from None

    def _feed_time(self) -> datetime:
        """A simulated outage stops the feed's clock, exactly as a dead upstream would look."""
        return self._frozen_at() or self._clock()

    def quote(self, instrument_id: str) -> Quote:
        instrument = self._instrument(instrument_id)
        at = self._feed_time()
        second = int(at.timestamp())
        day_open, current = _mid(instrument, np.array([second - second % 86400, second], dtype=np.int64))
        half = instrument.spread / 2
        mid = _price(instrument, current)
        return Quote(
            instrument_id,
            instrument.round_price(mid - half),
            instrument.round_price(mid + half),
            datetime.fromtimestamp(second, UTC),
            SOURCE,
            "open",
            float(current / day_open - 1) * 100,
        )

    def bars(self, instrument_id: str, timeframe: str, start: int, end: int) -> list[Bar]:
        instrument = self._instrument(instrument_id)
        step = TIMEFRAMES[timeframe]
        feed_now = int(self._feed_time().timestamp())
        first = -(-start // step)
        stop = min(-(-end // step), feed_now // step + 1)
        out: list[Bar] = []
        index = first
        while index < stop:
            block = index // 256
            block_end = (block + 1) * 256
            if block_end * step <= feed_now:
                chunk = _closed_block(instrument_id, step, block)
            else:
                count = min(block_end, feed_now // step + 1) - block * 256
                chunk = tuple(_build_bars(instrument, step, block * 256 * step, count, feed_now))
            upto = min(block_end, stop)
            out.extend(chunk[index - block * 256 : upto - block * 256])
            index = upto
        return out

    def fx_to_aud(self, currency: str) -> Decimal:
        second = int(self._feed_time().timestamp())
        return self.fx_history(currency, [second])[second]

    def fx_history(self, currency: str, times: list[int]) -> dict[int, Decimal]:
        if currency == "AUD":
            return dict.fromkeys(times, Decimal(1))
        if currency != "USD":
            raise FeedUnavailable(f"No AUD rate for {currency}")
        aud_usd = _mid(CATALOGUE["SYN:AUDUSD"], np.array(times, dtype=np.int64))
        return {t: Decimal(f"{1 / rate:.6f}") for t, rate in zip(times, aud_usd, strict=True)}
