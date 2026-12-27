"""View-only prices: what each feed returns, how it fails, and that none can reach an order."""

import json
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D

import fake_feeds
import httpx
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select

from southerly.api import reference as routes
from southerly.api.app import app
from southerly.clock import now
from southerly.config import Settings
from southerly.db import SessionLocal
from southerly.instruments import CATALOGUE
from southerly.marketdata import coinbase, fred
from southerly.marketdata.base import FeedUnavailable
from southerly.marketdata.coinbase import (
    Coinbase,
    CoinbaseCandles,
    CoinbaseStream,
    Minute,
    extend,
    group,
)
from southerly.marketdata.fred import FredCloses, parse
from southerly.marketdata.reference import REFERENCE, ReferenceBar, ReferenceData, ReferencePrice
from southerly.models import Watchlist

T = 1_790_000_000 // 86400 * 86400
BTC, NDX = REFERENCE["REF:BTCUSD"], REFERENCE["REF:NDX"]


def at(seconds):
    return datetime.fromtimestamp(seconds, UTC)


def bar(opens, low=90, high=110, close=100, volume=1, first=100):
    return ReferenceBar(opens, D(first), D(high), D(low), D(close), None if volume is None else D(volume))


def ticker(price="100", seconds=T, **change):
    return {"type": "ticker", "product_id": "BTC-USD", "price": price, "open_24h": "80",
            "best_bid": "99", "best_ask": "101", "time": at(seconds).isoformat(), **change}  # fmt: skip


def match(price, seconds, size="1", kind="match"):
    return {"type": kind, "product_id": "BTC-USD", "price": price, "size": size,
            "time": at(seconds).isoformat()}  # fmt: skip


@pytest.fixture
def stream():
    return CoinbaseStream("ws://unused", ["BTC-USD"])


# Reaching an order


@pytest.mark.parametrize("market_id", REFERENCE)
def test_no_order_is_priced_or_filled_from_an_outside_price(place, api, market_id):
    """The rule from the brief. Checked on the order service itself and on every route that deals."""
    order = place(instrument=market_id)
    assert (order.status, order.reason_code) == ("rejected", "instrument")
    terms = {"instrument_id": market_id, "side": "buy", "size": "1"}
    paper = "/api/accounts/paper"
    for path, body in [
        (f"{paper}/orders", {"client_order_id": "reference-1", "terms": terms}),
        (f"{paper}/orders/preview", terms),
        ("/api/alerts", {"instrument_id": market_id, "condition": "above", "level": "1"}),
        ("/api/drafts", {"account_id": "paper", "instrument_id": market_id}),
    ]:
        answer = api.post(path, json=body)
        assert (answer.status_code, "is view only" in answer.json()["detail"]) == (422, True), path
    for path in ("/api/quotes?ids=", "/api/bars?id="):
        assert api.get(f"{path}{market_id}").status_code == 422
    assert api.get(f"{paper}/fills").json() == []
    run = {"strategy_id": "ma_cross", "instrument_id": market_id, "timeframe": "1D",
           "start": "2025-01-01", "end": "2025-02-01", "size": "1"}  # fmt: skip
    refused = api.post("/api/backtests", json=run)
    assert (refused.status_code, refused.json()["detail"]) == (422, "Unknown instrument")


def test_no_view_only_market_is_in_the_dealing_catalogue():
    assert not set(REFERENCE) & set(CATALOGUE)


# Coinbase stream


def test_stream_keeps_the_latest_price(stream):
    with pytest.raises(FeedUnavailable, match="Waiting for the first price"):
        stream.price("BTC-USD")
    stream.receive(ticker("90"))
    stream.receive(ticker("100", T + 1))
    stream.receive({"type": "heartbeat"})
    latest = stream.price("BTC-USD")
    assert (latest.price, latest.bid, latest.ask, latest.as_of) == (D(100), D(99), D(101), at(T + 1))
    assert (latest.change_pct, latest.change_since) == (pytest.approx(25), "24 hours")
    assert (latest.age(at(T + 5)), latest.age(at(T))) == (4, 0)
    stream.receive(ticker(open_24h="0"))
    assert stream.price("BTC-USD").change_pct is None


def test_stream_builds_minutes_from_trades_and_keeps_only_recent_ones(stream):
    stream.receive(match("100", T + 5, "0.5", "last_match"))
    for price, second in (("120", 10), ("80", 20), ("90", 59)):
        stream.receive(match(price, T + second, "0.5"))
    stream.receive(match("95", T + 60))
    first, second = stream.minutes("BTC-USD")
    assert first == Minute(ReferenceBar(T, D(100), D(120), D(80), D(90), D(2)), at(T + 59))
    assert second.bar == ReferenceBar(T + 60, D(95), D(95), D(95), D(95), D(1))
    for n in range(2, 15):
        stream.receive(match("1", T + n * 60))
    assert [m.bar.time for m in stream.minutes("BTC-USD")] == [T + n * 60 for n in range(5, 15)]


def test_a_refused_stream_says_why(stream):
    with pytest.raises(ValueError, match="too many"):
        stream.receive({"type": "error", "message": "too many"})


class FakeSocket:
    def __init__(self, messages):
        self.sent, self._messages = [], iter(messages)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def send(self, text):
        self.sent.append(json.loads(text))

    def recv(self, timeout):
        assert timeout == coinbase.SILENCE_S
        item = next(self._messages)
        if isinstance(item, Exception):
            raise item
        return json.dumps(item)


class Stop:
    """Records each wait, and stops after the given number of them."""

    def __init__(self, waits):
        self.waits, self._left = [], waits

    def is_set(self):
        return self._left == 0

    def wait(self, seconds):
        self.waits.append(seconds)
        self._left -= 1


def test_stream_reconnects_waiting_longer_until_prices_return(stream, monkeypatch):
    silent = TimeoutError("silent")
    sockets = [FakeSocket([silent]), FakeSocket([{"type": "error"}]), FakeSocket([ticker(), silent])]
    sockets += [FakeSocket([silent]) for _ in range(6)]
    opened = iter(sockets)
    monkeypatch.setattr(coinbase, "connect", lambda url, **_: next(opened))
    stop = Stop(9)
    stream.run(stop)
    # The third connection delivered a price, so its wait starts again from one second.
    assert stop.waits == [1, 2, 1, 2, 4, 8, 16, 30, 30]
    channels = ["ticker", "matches", "heartbeat"]
    assert sockets[0].sent == [{"type": "subscribe", "product_ids": ["BTC-USD"], "channels": channels}]
    assert stream.price("BTC-USD").price == 100


# Coinbase candles


class Upstream:
    """Answers candle requests. `asked` records them."""

    def __init__(self, seconds):
        self.asked, self.seconds, self.reply, self.elapsed = [], seconds, None, 0.0

    def __call__(self, request):
        q = request.url.params
        self.asked.append((request.url.path, int(q["granularity"]), q["start"], q["end"]))
        if self.reply is not None:
            return self.reply
        first, last = (int(datetime.fromisoformat(q[k]).timestamp()) for k in ("start", "end"))
        step = int(q["granularity"])
        rows = [[t, 90.5, 110.25, 100, 101.1, 2.5] for t in range(first, last + 1, step) if t <= self.seconds]
        return httpx.Response(200, json=rows[::-1])

    def candles(self):
        return CoinbaseCandles(
            "http://coinbase", lambda: at(self.seconds), lambda: self.elapsed, httpx.MockTransport(self)
        )


def test_candles_are_exact_ordered_and_inside_the_range():
    up = Upstream(T)
    bars, asked_at = up.candles().bars("BTC-USD", 3600, T - 400 * 3600, T - 3600)
    assert [b.time for b in bars] == list(range(T - 400 * 3600, T - 3600, 3600))
    assert bars[0] == ReferenceBar(T - 400 * 3600, D(100), D("110.25"), D("90.5"), D("101.1"), D("2.5"))
    assert asked_at == at(T)
    path, step, first, last = up.asked[0]
    span = datetime.fromisoformat(last) - datetime.fromisoformat(first)
    # Coinbase includes both ends and refuses more than 300.
    assert (path, step, span / timedelta(hours=1) + 1) == ("/products/BTC-USD/candles", 3600, 300)


def test_finished_pages_are_asked_for_once_and_the_newest_at_most_every_20_seconds():
    up = Upstream(T)
    candles = up.candles()

    def read():
        candles.bars("BTC-USD", 3600, T - 500 * 3600, T + 1)
        return len(up.asked)

    pages = read()
    assert read() == pages
    up.elapsed = coinbase.REFRESH_S - 1
    assert read() == pages
    up.elapsed = coinbase.REFRESH_S
    assert read() == pages + 1


def test_a_page_that_just_finished_is_not_final_yet():
    width = 60 * coinbase.PER_PAGE
    ends = T // width * width
    for since, again in ((coinbase.SETTLE_S - 1, 2), (coinbase.SETTLE_S, 1)):
        up = Upstream(ends + since)
        candles = up.candles()
        for elapsed in (0, 1000):
            up.elapsed = elapsed
            candles.bars("BTC-USD", 60, ends - 60, ends)
        assert len(up.asked) == again


def test_the_newest_page_is_asked_for_up_to_now():
    """Coinbase stores answers for five minutes, so an unchanging question would get an old one."""
    up = Upstream(T + 61)
    candles = up.candles()
    candles.bars("BTC-USD", 60, T, T + 62)
    up.seconds, up.elapsed = T + 90, coinbase.REFRESH_S
    candles.bars("BTC-USD", 60, T, T + 91)
    assert [datetime.fromisoformat(end) for _, _, _, end in up.asked] == [at(T + 61), at(T + 90)]


def test_a_stored_answer_counts_from_when_it_was_true(stream):
    up = Upstream(T + 250)
    up.reply = httpx.Response(200, json=[[T, 90, 110, 100, 101, 2]], headers={"Age": "240"})
    feed = Coinbase(stream, up.candles())
    for price, second in (("5", 5), ("300", 70), ("120", 130)):
        stream.receive(match(price, T + second))
    bars = feed.bars("BTC-USD", "1m", T, T + 251)
    # The stored answer already has the first trade in it. The other two came after it was made.
    assert [(b.time, b.low, b.close) for b in bars] == [
        (T, D(90), D(101)), (T + 60, D(300), D(300)), (T + 120, D(120), D(120)),
    ]  # fmt: skip


def test_a_stored_answer_from_before_a_page_settled_is_not_final():
    width = 60 * coinbase.PER_PAGE
    ends = T // width * width
    up = Upstream(ends + coinbase.SETTLE_S)
    up.reply = httpx.Response(200, json=[], headers={"Age": "1"})
    candles = up.candles()
    for up.elapsed in (0, 1000):
        candles.bars("BTC-USD", 60, ends - 60, ends)
    assert len(up.asked) == 2


def test_nothing_is_asked_before_the_first_trade_or_after_now():
    up = Upstream(T)
    assert up.candles().bars("BTC-USD", 86400, 0, coinbase.FIRST_TRADE - 400 * 86400) == ([], at(T))
    assert up.candles().bars("BTC-USD", 60, T + 3600, T + 7200)[0] == []
    assert up.asked == []


def test_old_pages_are_dropped(monkeypatch):
    monkeypatch.setattr(coinbase, "KEEP_PAGES", 1)
    up = Upstream(T)
    candles = up.candles()
    for _ in range(2):
        candles.bars("BTC-USD", 60, T - 90_000, T - 89_000)
        candles.bars("BTC-USD", 60, T - 190_000, T - 189_000)
    assert len(up.asked) == 4


@pytest.mark.parametrize(
    "reply",
    [httpx.Response(429), httpx.Response(200, text="<html>"), httpx.Response(200, json={"message": "no"}),
     httpx.Response(200, json=[[1, 2]]), httpx.Response(200, json=[5])],
)  # fmt: skip
def test_a_bad_answer_is_reported_and_not_retried_at_once(reply):
    up = Upstream(T)
    candles = up.candles()
    up.reply = reply
    with pytest.raises(FeedUnavailable, match="did not return its price history"):
        candles.bars("BTC-USD", 60, T - 60, T)
    up.reply = None
    with pytest.raises(FeedUnavailable, match="Trying again shortly"):
        candles.bars("BTC-USD", 60, T - 60, T)
    assert len(up.asked) == 1
    up.elapsed = coinbase.RETRY_S
    assert len(candles.bars("BTC-USD", 60, T - 60, T)[0]) == 1


# A slow Coinbase. Dealing shares the server's threads, so a chart must never hold one for long.


@pytest.fixture
def half_a_second(monkeypatch):
    monkeypatch.setattr(coinbase, "LIMIT_S", 0.5)


def timed_refusal(candles, start=T - 60, match="too long"):
    began = time.monotonic()
    with pytest.raises(FeedUnavailable, match=match):
        candles.bars("BTC-USD", 60, start, T)
    return time.monotonic() - began


@pytest.mark.parametrize("sent", [b"", b"HTTP/1.1 200 OK\r\nContent-Length: 9999\r\n\r\n"])
def test_a_dripping_answer_is_given_up_on(half_a_second, sent):
    """Each byte comes well inside any per-read timeout, in the headers or in the body."""
    with socket.create_server(("127.0.0.1", 0)) as server:
        gone = threading.Event()

        def drip():
            connection, _ = server.accept()
            with connection:
                try:
                    connection.sendall(sent or b"HTTP/1.1 200 OK\r\nX-Slow: ")
                    for _ in range(40):
                        connection.sendall(b"1")
                        time.sleep(0.05)
                except OSError:
                    gone.set()

        thread = threading.Thread(target=drip)
        thread.start()
        candles = CoinbaseCandles(f"http://127.0.0.1:{server.getsockname()[1]}", lambda: at(T))
        assert 0.4 < timed_refusal(candles) < 1
        # Not asked again straight away.
        assert timed_refusal(candles, match="Trying again shortly") < 0.2
        thread.join()
        if sent:  # The connection is dropped at the limit too, not only the wait for it.
            assert gone.is_set()


def test_the_limit_covers_every_page_and_the_next_try_goes_further(half_a_second, monkeypatch):
    monkeypatch.setattr(coinbase, "RETRY_S", 0)
    up = Upstream(T)

    def slow(request):
        time.sleep(0.2)
        return up(request)

    candles = CoinbaseCandles("http://coinbase", lambda: at(T), transport=httpx.MockTransport(slow))
    start = T - 4 * 60 * coinbase.PER_PAGE
    assert timed_refusal(candles, start) < 0.9
    for _ in range(6):
        try:
            bars, _ = candles.bars("BTC-USD", 60, start, T)
            break
        except FeedUnavailable:
            continue
    assert len(bars) == 4 * coinbase.PER_PAGE


def test_time_spent_waiting_for_another_request_counts(half_a_second):
    up = Upstream(T)
    candles = up.candles()
    with candles._lock:
        assert 0.4 < timed_refusal(candles) < 1
    # Coinbase did nothing wrong, so it can be asked at once.
    assert len(candles.bars("BTC-USD", 60, T - 60, T)[0]) == 1


def test_several_tabs_asking_at_once_cause_one_request():
    up = Upstream(T)

    def slow(request):
        time.sleep(0.1)
        return up(request)

    candles = CoinbaseCandles("http://coinbase", lambda: at(T), transport=httpx.MockTransport(slow))
    with ThreadPoolExecutor(5) as tabs:
        answers = list(tabs.map(lambda _: candles.bars("BTC-USD", 60, T - 60, T), range(5)))
    assert len(up.asked) == 1 and all(a == answers[0] for a in answers)


def test_group_joins_hours_into_four():
    hours = [bar(T, first=1, volume=1), bar(T + 3600, low=50, volume=2), bar(T + 10800, high=200, close=7),
             bar(T + 14400, volume=None), bar(T + 18000, volume=None)]  # fmt: skip
    assert group(hours, 14400) == [
        ReferenceBar(T, D(1), D(200), D(50), D(7), D(4)),
        ReferenceBar(T + 14400, D(100), D(110), D(90), D(100), D(0)),
    ]


def test_extend_adds_only_trades_made_since():
    old = Minute(bar(T, low=1, high=999, close=5), at(T + 30))
    new = Minute(bar(T + 60, low=80, high=120, close=119, volume=9), at(T + 70))
    hour = [bar(T - 3600), bar(T, volume=3)]
    same = extend(hour, 3600, [old, new], at(T + 30))
    assert same == [hour[0], bar(T, low=80, high=120, close=119, volume=3)]
    assert extend(hour, 60, [new], at(T + 30))[-1] == new.bar
    assert extend([], 60, [new], at(T)) == [new.bar]
    # A trade from before the newest bar changes nothing.
    assert extend([bar(T + 120)], 60, [new], at(T)) == [bar(T + 120)]


def test_coinbase_bars_join_history_to_the_stream(stream):
    up = Upstream(T + 30)
    feed = Coinbase(stream, up.candles())
    stream.receive(match("500", T + 45))
    bars = feed.bars("BTC-USD", "1h", T - 7200, T + 60)
    assert [(b.time, b.high, b.close) for b in bars] == [
        (T - 7200, D("110.25"), D("101.1")), (T - 3600, D("110.25"), D("101.1")), (T, D(500), D(500)),
    ]  # fmt: skip
    # Asked from part way through a bar: that bar is left out, not made from part of its hours.
    four = feed.bars("BTC-USD", "4h", T - 5 * 3600, T)
    assert [(b.time, b.volume) for b in four] == [(T - 4 * 3600, D(10))]
    assert {step for _, step, _, _ in up.asked} == {3600}
    # New trades never appear in a window that ended before them.
    assert feed.bars("BTC-USD", "1h", T - 7200, T)[-1].time == T - 3600


# FRED


CSV = "observation_date,NASDAQ100\n2026-12-23,200.5\n2026-12-24,250.625\n2026-12-25,\n2026-12-28,.\n"


def fred_feed(reply, **kw):
    return FredCloses("http://fred/x", ["NASDAQ100", "DJIA"], httpx.MockTransport(reply), **kw)


def test_parse_skips_holidays_and_keeps_every_decimal():
    bars = parse(CSV)
    assert [(at(b.time).date().isoformat(), b.close, b.volume) for b in bars] == [
        ("2026-12-23", D("200.5"), None), ("2026-12-24", D("250.625"), None),
    ]  # fmt: skip
    assert bars[0].open == bars[0].high == bars[0].low == bars[0].close


@pytest.mark.parametrize("text", ["", "<html>", "observation_date,X\n", "observation_date,X\nsoon,1\n"])
def test_parse_refuses_anything_else(text):
    with pytest.raises(ValueError):
        parse(text)


def test_fred_prices_and_bars():
    asked = []

    def reply(request):
        asked.append(request.url.params["id"])
        return httpx.Response(200, text=CSV)

    feed = fred_feed(reply)
    with pytest.raises(FeedUnavailable, match="still loading"):
        feed.price("DJIA")
    stop = threading.Event()
    waits = []
    feed._wait = lambda event, seconds: (waits.append(seconds), event.set())
    feed.run(stop)
    assert (asked, waits) == (["NASDAQ100", "DJIA"], [fred.REFRESH_S])
    last = feed.price("NASDAQ100")
    assert (last.price, last.bid, last.ask, last.as_of) == (
        D("250.625"), None, None, datetime(2026, 12, 24, tzinfo=UTC),
    )  # fmt: skip
    assert (last.change_pct, last.change_since) == (pytest.approx(25), "previous close")
    day = int(last.as_of.timestamp())
    assert [b.close for b in feed.bars("NASDAQ100", "1D", day, day + 1)] == [D("250.625")]
    assert feed.bars("NASDAQ100", "1D", 0, day - 86400) == []


def test_fred_keeps_what_it_has_when_a_refresh_fails():
    answers = {"NASDAQ100": httpx.Response(200, text="observation_date,X\n2026-12-24,5\n")}
    feed = fred_feed(lambda r: answers.get(r.url.params["id"], httpx.Response(500)))
    waits = []
    feed._wait = lambda event, seconds: (waits.append(seconds), event.set())
    feed.run(threading.Event())
    assert waits == [fred.RETRY_S]
    with pytest.raises(FeedUnavailable, match="did not return its closes"):
        feed.price("DJIA")
    answers["NASDAQ100"] = httpx.Response(200, text="observation_date,X\n2026-12-24,bad\n")
    feed.refresh("NASDAQ100")
    assert (feed.price("NASDAQ100").price, feed.price("NASDAQ100").change_pct) == (D(5), None)


def test_fred_outlives_any_odd_reply():
    replies = [
        httpx.Response(200, text="observation_date,X\n2026-12-24,5\n"),
        httpx.Response(200, text="observation_date,X\n2026-12-24," + "9" * 200_000),  # A csv.Error
        RuntimeError("something new"),
        httpx.Response(200, text="observation_date,X\n2026-12-24,6\n"),
    ]
    seen, waits = [], []

    def reply(_):
        answer = replies.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def wait(stop, seconds):
        seen.append(feed.price("DJIA").price)
        waits.append(seconds)
        if not replies:
            stop.set()

    feed = FredCloses("http://fred/x", ["DJIA"], httpx.MockTransport(reply), wait)
    feed.run(threading.Event())
    assert seen == [5, 5, 5, 6]
    assert waits == [fred.REFRESH_S, fred.RETRY_S, fred.RETRY_S, fred.REFRESH_S]


def test_fred_stops_between_series():
    stop = threading.Event()
    asked = []

    def reply(request):
        asked.append(request)
        stop.set()
        return httpx.Response(200, text=CSV)

    fred_feed(reply).run(stop)
    assert len(asked) == 1


# Routes


class Fixed:
    """A feed whose price is set by the test."""

    def __init__(self, age_s=0.0, down=False, as_of=None):
        self.age_s, self.down, self.as_of, self.ran = age_s, down, as_of, threading.Event()

    def run(self, stop):
        self.ran.set()
        stop.wait()

    def price(self, symbol):
        if self.down:
            raise FeedUnavailable("Feed is down")
        as_of = self.as_of or now() - timedelta(seconds=self.age_s)
        return ReferencePrice(D("100.50"), D("100"), D("101"), as_of, 1.5, "x")

    def bars(self, symbol, timeframe, start, end):
        if self.down:
            raise FeedUnavailable("Feed is down")
        return [bar(end - 1, volume=None), bar(end, volume="0.25")]


@pytest.fixture
def feeds(monkeypatch):
    def _set(**feeds):
        monkeypatch.setattr(routes.reference, "_feeds", feeds)

    return _set


def test_feeds_run_until_stopped():
    feed = Fixed()
    data = ReferenceData({"coinbase": feed})
    data.start()
    assert feed.ran.wait(2)
    threads = data._threads
    data.stop()
    assert not any(t.is_alive() for t in threads)


def test_a_blank_address_turns_a_feed_off():
    on = routes.build(
        Settings(coinbase_rest_url="http://a", coinbase_stream_url="ws://a", fred_csv_url="http://a")
    )
    assert on.enabled(BTC) and on.enabled(NDX)
    off = routes.build(Settings(coinbase_rest_url="http://a", coinbase_stream_url="", fred_csv_url=""))
    assert not off.enabled(BTC) and not off.enabled(NDX)
    with pytest.raises(FeedUnavailable, match="Coinbase prices are turned off"):
        off.price(BTC)


def test_reference_markets(api):
    rows = {m["id"]: m for m in api.get("/api/reference/markets").json()}
    assert list(rows) == ["REF:BTCUSD", "REF:NDX", "REF:COMP", "REF:DJIA"]
    assert (rows["REF:BTCUSD"]["freshness"], rows["REF:BTCUSD"]["source"]) == ("live", "Coinbase")
    assert (rows["REF:DJIA"]["freshness"], rows["REF:DJIA"]["timeframes"]) == ("end_of_day", ["1D"])
    # Nothing a ticket could deal with.
    assert "margin_rate" not in rows["REF:BTCUSD"] and "min_size" not in rows["REF:BTCUSD"]


@pytest.mark.parametrize(
    ("text", "found"),
    [("nas100", "REF:NDX"), ("nasdaq100", "REF:NDX"), ("us30", "REF:DJIA"), ("btc", "REF:BTCUSD")],
)
def test_nicknames_name_one_market(api, text, found):
    rows = api.get("/api/reference/markets").json()
    assert [m["id"] for m in rows if text in m["keywords"].split()] == [found]


def test_reference_quotes(api, feeds):
    url = "/api/reference/quotes?ids=REF:BTCUSD,,REF:NDX,REF:BTCUSD"
    # A Friday close, on the Wednesday after a Monday holiday.
    feeds(coinbase=Fixed(), fred=Fixed(age_s=5.6 * 86400))
    btc, ndx = api.get(url).json()
    assert (btc["state"], btc["price"], btc["bid"], btc["ask"]) == ("live", "100.5", "100", "101")
    assert (ndx["state"], ndx["change_pct"], ndx["change_since"]) == ("end_of_day", 1.5, "x")
    feeds(coinbase=Fixed(age_s=11), fred=Fixed(age_s=7 * 86400))
    assert [q["state"] for q in api.get(url).json()] == ["stale", "stale"]
    # One being down does not hide the other.
    feeds(coinbase=Fixed(down=True), fred=Fixed())
    btc, ndx = api.get(url).json()
    assert (btc["state"], btc["message"], btc["price"]) == ("unavailable", "Feed is down", None)
    assert ndx["state"] == "end_of_day"
    missing = api.get("/api/reference/quotes?ids=SYN:GOLD")
    assert (missing.status_code, missing.json()["detail"]) == (404, "Unknown view-only market SYN:GOLD")
    assert api.get("/api/reference/quotes").status_code == 422


def test_reference_bars(api, feeds):
    feeds(coinbase=Fixed(), fred=Fixed())
    url = "/api/reference/bars?id=REF:BTCUSD&tf=1h"
    body = api.get(f"{url}&before={T}").json()
    assert body == {"instrument_id": "REF:BTCUSD", "timeframe": "1h", "source": "Coinbase",
                    "prices": "trades",
                    "bars": [[T - 1, 100, 110, 90, 100, None], [T, 100, 110, 90, 100, 0.25]]}  # fmt: skip
    assert abs(api.get(url).json()["bars"][1][0] - time.time()) < 5
    assert api.get("/api/reference/bars?id=REF:NDX").json()["prices"] == "daily closes"
    wrong = api.get("/api/reference/bars?id=REF:NDX&tf=1h")
    assert (wrong.status_code, wrong.json()["detail"]) == (422, "Nasdaq 100 has these bar sizes: 1D")
    assert api.get("/api/reference/bars?id=SYN:GOLD").status_code == 404
    for bad in ("limit=0", "limit=2001", "before=-1", "before=99999999999999"):
        assert api.get(f"{url}&{bad}").status_code == 422, bad
    feeds(coinbase=Fixed(down=True))
    down = api.get(url)
    assert (down.status_code, down.json()["detail"]) == (503, "Feed is down")


def test_reference_connections(api, feeds, monkeypatch):
    def row(id_):
        return next(c for c in api.get("/api/connections").json() if c["id"] == id_)

    def check(id_):
        return api.post(f"/api/connections/{id_}/test").json()

    assert (row("coinbase")["state"], row("coinbase")["testable"]) == ("not_configured", False)
    assert "Turned off" in row("fred")["note"]
    feeds(coinbase=Fixed(age_s=60), fred=Fixed())
    assert (row("fred")["state"], row("fred")["testable"]) == ("ready", True)
    assert check("coinbase") == {"ok": False, "message": "The last price is old"}
    # Half past two in the afternoon UTC is already the next day in Sydney.
    traded, closed = datetime(2026, 12, 26, 14, 30, tzinfo=UTC), datetime(2026, 12, 24, tzinfo=UTC)
    monkeypatch.setattr(routes, "now", lambda: traded + timedelta(seconds=5))
    feeds(coinbase=Fixed(as_of=traded), fred=Fixed(as_of=closed))
    assert check("coinbase") == {"ok": True, "message": "Last price at 27 Dec 2026 01:30 Sydney time"}
    assert check("fred") == {"ok": True, "message": "3 up to date, oldest close 24 Dec 2026"}
    feeds(fred=Fixed(down=True))
    assert check("fred") == {"ok": False, "message": "Feed is down"}


def test_layout_and_watchlists_accept_view_only_markets(api):
    layout = {**api.get("/api/layout").json(), "instrument_id": "REF:BTCUSD"}
    assert api.put("/api/layout", json=layout).json()["instrument_id"] == "REF:BTCUSD"
    body = {"name": "Mix", "instruments": ["REF:NDX", "SYN:GOLD"]}
    made = api.post("/api/watchlists", json=body).json()
    url = f"/api/watchlists/{made['id']}"
    changed = api.put(url, json={**body, "instruments": ["REF:DJIA"]}).json()
    api.delete(url)
    assert (made["instruments"], changed["instruments"]) == (body["instruments"], ["REF:DJIA"])


def test_the_real_markets_watchlist_comes_and_goes_with_its_migration():
    def lists():
        with SessionLocal() as s:
            return {w.name: (w.rank, w.instruments) for w in s.scalars(select(Watchlist))}

    before = lists()
    assert before["Real markets"] == (3, list(REFERENCE))
    config = Config("alembic.ini")
    command.downgrade(config, "0001")
    try:
        assert sorted(lists()) == ["Markets", "Shares"]
    finally:
        command.upgrade(config, "head")
    assert lists() == before


# The whole path, over real sockets, to the stand-in servers


def test_prices_flow_from_the_servers_to_the_routes(feeds):
    pages, prices = fake_feeds.start()
    site = f"http://127.0.0.1:{pages.server_port}"
    built = routes.build(
        Settings(
            coinbase_rest_url=site,
            coinbase_stream_url=f"ws://127.0.0.1:{prices.socket.getsockname()[1]}",
            fred_csv_url=f"{site}/fred.csv",
        )
    )
    feeds(**built._feeds)
    ids = ",".join(REFERENCE)
    try:
        with TestClient(app) as client:
            deadline = time.monotonic() + 10
            states = []
            while time.monotonic() < deadline and states != ["live"] + ["end_of_day"] * 3:
                quotes = client.get(f"/api/reference/quotes?ids={ids}").json()
                states = [q["state"] for q in quotes]
                time.sleep(0.05)
            assert states == ["live"] + ["end_of_day"] * 3
            rows = client.get("/api/reference/bars?id=REF:BTCUSD&tf=4h").json()["bars"]
            assert len(rows) == 500 and all(
                b[0] - a[0] == 14400 for a, b in zip(rows, rows[1:], strict=False)
            )
            assert rows[-1][4] == pytest.approx(float(quotes[0]["price"]), abs=5)
            assert len(client.get("/api/reference/bars?id=REF:DJIA").json()["bars"]) > 300
    finally:
        pages.shutdown()
        prices.shutdown()
