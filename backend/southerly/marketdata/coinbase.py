"""Live prices from Coinbase Exchange. Public data, no key.

One WebSocket carries prices and trades. Candles come from REST, which Coinbase asks clients not to
poll often, so finished ones are kept in memory and the newest page is asked for at most every
`REFRESH_S`. Trades from the stream bring the forming bar up to date in between.
"""

import json
import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
from websockets.sync.client import connect

from ..clock import now
from .base import TIMEFRAMES, FeedUnavailable
from .reference import ReferenceBar, ReferencePrice

log = logging.getLogger("southerly.coinbase")

REFRESH_S = 20
PER_PAGE = 300
# The longest one chart request may take. Dealing shares the server's threads, and this holds one.
LIMIT_S = 8.0
KEEP_PAGES = 200
# A finished candle can still change for a moment, so its page is not final straight away.
SETTLE_S = 300
RETRY_S = 5
TOO_LONG = "Coinbase is taking too long to answer"
FIRST_TRADE = int(datetime(2015, 7, 20, tzinfo=UTC).timestamp())
# A heartbeat arrives every second. Silence for this long means the connection is dead.
SILENCE_S = 10
LONGEST_WAIT_S = 30
MINUTES_KEPT = 10


@dataclass(frozen=True)
class Minute:
    """The trades seen on the stream in one minute. It may have been joined part way through."""

    bar: ReferenceBar
    last_at: datetime


class CoinbaseStream:
    def __init__(self, url: str, symbols: list[str]) -> None:
        self._url = url
        self._symbols = symbols
        self._lock = threading.Lock()
        self._prices: dict[str, ReferencePrice] = {}
        self._minutes: dict[str, OrderedDict[int, Minute]] = {s: OrderedDict() for s in symbols}
        self._wait_s = 1.0

    def run(self, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                self._listen(stop)
            except Exception as error:  # Whatever went wrong, the price ages and shows as stale.
                log.warning("Coinbase stream lost (%r); trying again in %.0fs", error, self._wait_s)
                stop.wait(self._wait_s)
                self._wait_s = min(self._wait_s * 2, LONGEST_WAIT_S)

    def _listen(self, stop: threading.Event) -> None:
        channels = ["ticker", "matches", "heartbeat"]
        with connect(self._url, open_timeout=SILENCE_S, close_timeout=1) as socket:
            socket.send(json.dumps({"type": "subscribe", "product_ids": self._symbols, "channels": channels}))
            while not stop.is_set():
                self.receive(json.loads(socket.recv(timeout=SILENCE_S)))

    def receive(self, message: dict[str, Any]) -> None:
        kind = message["type"]
        if kind == "error":
            raise ValueError(f"Coinbase refused the stream: {message.get('message')}")
        if kind == "ticker":
            self._on_price(message)
        elif kind in ("match", "last_match"):
            self._on_trade(message)

    def _on_price(self, message: dict[str, Any]) -> None:
        price, day_ago = Decimal(message["price"]), Decimal(message["open_24h"])
        latest = ReferencePrice(
            price,
            Decimal(message["best_bid"]),
            Decimal(message["best_ask"]),
            datetime.fromisoformat(message["time"]),
            float(price / day_ago - 1) * 100 if day_ago else None,
            "24 hours",
        )
        with self._lock:
            self._prices[message["product_id"]] = latest
        self._wait_s = 1.0

    def _on_trade(self, message: dict[str, Any]) -> None:
        price, size = Decimal(message["price"]), Decimal(message["size"])
        at = datetime.fromisoformat(message["time"])
        opens = int(at.timestamp()) // 60 * 60
        with self._lock:
            minutes = self._minutes[message["product_id"]]
            seen = minutes.get(opens)
            if seen is None:
                bar = ReferenceBar(opens, price, price, price, price, size)
            else:
                bar = replace(
                    seen.bar,
                    high=max(seen.bar.high, price),
                    low=min(seen.bar.low, price),
                    close=price,
                    volume=(seen.bar.volume or 0) + size,
                )
            minutes[opens] = Minute(bar, at)
            while len(minutes) > MINUTES_KEPT:
                minutes.popitem(last=False)

    def price(self, symbol: str) -> ReferencePrice:
        with self._lock:
            latest = self._prices.get(symbol)
        if latest is None:
            raise FeedUnavailable("Waiting for the first price from Coinbase")
        return latest

    def minutes(self, symbol: str) -> list[Minute]:
        with self._lock:
            return list(self._minutes[symbol].values())


@dataclass(frozen=True)
class Page:
    bars: list[ReferenceBar]
    # Trades up to this moment are in the bars.
    asked_at: datetime
    # None once every bar in it is final.
    expires: float | None


class CoinbaseCandles:
    def __init__(
        self,
        url: str,
        clock: Callable[[], datetime] = now,
        elapsed: Callable[[], float] = time.monotonic,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._http = httpx.Client(base_url=url, timeout=LIMIT_S, transport=transport)
        # httpx limits each read, not the whole answer. So requests are made here, and a caller waits
        # only as long as it has left.
        self._worker = ThreadPoolExecutor(1, "coinbase-candles")
        self._clock = clock
        self._elapsed = elapsed
        # Held while a page is fetched, so several tabs asking at once cause one request.
        self._lock = threading.Lock()
        self._pages: OrderedDict[tuple[str, int, int], Page] = OrderedDict()
        self._failed_until = float("-inf")

    def bars(self, symbol: str, step: int, start: int, end: int) -> tuple[list[ReferenceBar], datetime]:
        """Bars opening in [start, end), and the moment the newest of them are true for.

        Gives up after `LIMIT_S`. The pages it did get are kept, so the next try goes further.
        """
        deadline = self._elapsed() + LIMIT_S
        asked_at = self._clock()
        width = step * PER_PAGE
        end = min(end, int(asked_at.timestamp()) + 1)
        start = max(start, FIRST_TRADE)
        out: list[ReferenceBar] = []
        if start >= end:
            return out, asked_at
        for first in range(start // width * width, end, width):
            page = self._page(symbol, step, first, deadline)
            out.extend(b for b in page.bars if start <= b.time < end)
            asked_at = page.asked_at
        return out, asked_at

    def _page(self, symbol: str, step: int, first: int, deadline: float) -> Page:
        key = (symbol, step, first)
        if not self._lock.acquire(timeout=max(0.0, deadline - self._elapsed())):
            raise FeedUnavailable(TOO_LONG)
        try:
            page = self._pages.get(key)
            if page is None or (page.expires is not None and self._elapsed() >= page.expires):
                page = self._pages[key] = self._fetch(symbol, step, first, deadline)
            self._pages.move_to_end(key)
            while len(self._pages) > KEEP_PAGES:
                self._pages.popitem(last=False)
            return page
        finally:
            self._lock.release()

    def _fetch(self, symbol: str, step: int, first: int, deadline: float) -> Page:
        if self._elapsed() < self._failed_until:
            raise FeedUnavailable("Coinbase is not answering. Trying again shortly")
        asked_at = self._clock()
        last = first + (PER_PAGE - 1) * step
        # Coinbase's servers hand out the same answer to the same question for five minutes. Asking for
        # the newest page only up to this second gets a current one.
        until = min(last, int(asked_at.timestamp()))
        params = {"granularity": str(step), "start": _iso(first), "end": _iso(until)}
        asking = self._worker.submit(self._ask, f"/products/{symbol}/candles", params, deadline)
        try:
            text, stored_s = asking.result(timeout=deadline - self._elapsed())
            # If a stored answer comes back anyway, this is when it was true.
            asked_at -= timedelta(seconds=stored_s)
            rows = json.loads(text, parse_float=Decimal, parse_int=Decimal)
            bars = sorted((_bar(row) for row in rows), key=lambda b: b.time)
        except TimeoutError:
            asking.cancel()
            self._failed_until = self._elapsed() + RETRY_S
            log.warning("Coinbase candles took too long")
            raise FeedUnavailable(TOO_LONG) from None
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, TypeError) as error:
            self._failed_until = self._elapsed() + RETRY_S
            log.warning("Coinbase candles failed: %r", error)
            raise FeedUnavailable("Coinbase did not return its price history") from None
        final = asked_at.timestamp() >= last + step + SETTLE_S
        return Page(bars, asked_at, None if final else self._elapsed() + REFRESH_S)

    def _ask(self, path: str, params: dict[str, str], deadline: float) -> tuple[bytes, int]:
        """The answer, and for how many seconds it had been stored."""
        with self._http.stream("GET", path, params=params) as answer:
            answer.raise_for_status()
            text = b""
            for part in answer.iter_bytes():
                text += part
                if self._elapsed() >= deadline:  # Nobody is waiting now, so let the connection go.
                    raise TimeoutError
            return text, int(answer.headers.get("Age", 0))


def _iso(seconds: int) -> str:
    return datetime.fromtimestamp(seconds, UTC).isoformat()


def _bar(row: list[Decimal]) -> ReferenceBar:
    """Coinbase sends time, low, high, open, close, volume."""
    opens, low, high, first, last, volume = row
    return ReferenceBar(int(opens), first, high, low, last, volume)


def group(bars: list[ReferenceBar], step: int) -> list[ReferenceBar]:
    """Joins bars into longer ones, for the bar sizes Coinbase does not have."""
    out: list[ReferenceBar] = []
    for bar in bars:
        opens = bar.time // step * step
        if out and out[-1].time == opens:
            whole = out[-1]
            out[-1] = replace(
                whole,
                high=max(whole.high, bar.high),
                low=min(whole.low, bar.low),
                close=bar.close,
                volume=(whole.volume or Decimal(0)) + (bar.volume or 0),
            )
        else:
            out.append(replace(bar, time=opens))
    return out


def extend(
    bars: list[ReferenceBar], step: int, minutes: list[Minute], asked_at: datetime
) -> list[ReferenceBar]:
    """Brings bars up to date with trades made since they were asked for.

    Volume is left as Coinbase last gave it: some of those trades may already be counted in it.
    """
    out = list(bars)
    for minute in minutes:
        if minute.last_at <= asked_at:
            continue
        opens = minute.bar.time // step * step
        if out and out[-1].time == opens:
            forming = out[-1]
            out[-1] = replace(
                forming,
                high=max(forming.high, minute.bar.high),
                low=min(forming.low, minute.bar.low),
                close=minute.bar.close,
            )
        elif not out or out[-1].time < opens:
            out.append(replace(minute.bar, time=opens))
    return out


class Coinbase:
    """The `ReferenceFeed` made from the two."""

    def __init__(self, stream: CoinbaseStream, candles: CoinbaseCandles) -> None:
        self._stream = stream
        self._candles = candles

    def run(self, stop: threading.Event) -> None:
        self._stream.run(stop)

    def price(self, symbol: str) -> ReferencePrice:
        return self._stream.price(symbol)

    def bars(self, symbol: str, timeframe: str, start: int, end: int) -> list[ReferenceBar]:
        step = TIMEFRAMES[timeframe]
        base = 3600 if timeframe == "4h" else step
        bars, asked_at = self._candles.bars(symbol, base, start, end)
        joined = extend(group(bars, step), step, self._stream.minutes(symbol), asked_at)
        # Also drops a first bar that would be made from only part of its hours.
        return [b for b in joined if start <= b.time < end]
