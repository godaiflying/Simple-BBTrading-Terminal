from datetime import timedelta
from decimal import Decimal as D

import pytest
from sqlalchemy import select

from southerly import state
from southerly.backtest import service as lab
from southerly.backtest.engine import Costs, max_drawdown, run
from southerly.backtest.strategies import STRATEGIES, History, Signal, clean_params
from southerly.clock import now
from southerly.db import SessionLocal
from southerly.instruments import CATALOGUE
from southerly.marketdata.base import Bar
from southerly.models import Backtest

AUX = CATALOGUE["SYN:AUX200"]  # spread 1.0, A$1 a point, no commission
DAY = 86400
FREE = Costs(D(0), D(0))


def bars(*ohlc):
    return [Bar(i * DAY, *(D(str(v)) for v in row), None) for i, row in enumerate(ohlc)]


def flat(*prices):
    return bars(*((p, p, p, p) for p in prices))


class Script:
    """Signals by bar index."""

    def __init__(self, **signals):
        self.signals = {int(k[1:]): v for k, v in signals.items()}
        self.seen = []

    def on_bar(self, history, position, params):
        self.seen.append((len(history), history.last(1)[0].time))
        return self.signals.get(len(history) - 1)


def go(strategy, data, costs=FREE, instrument=AUX, fx=lambda _: D(1), size=D(1)):
    return run(strategy, {}, data, DAY, instrument, size, D(10000), costs, fx)


def test_signal_fills_at_the_next_open_with_the_spread():
    data = bars((100, 100, 100, 100), (110, 130, 105, 120), (120, 120, 120, 120), (140, 150, 140, 150))
    result = go(Script(b0=Signal(1), b2=Signal(0)), data)
    trade = result.trades[0]
    assert (trade.entry_time, trade.entry_price) == (DAY, D("110.5"))
    assert (trade.exit_time, trade.exit_price) == (3 * DAY, D("139.5"))
    assert trade.net == D(29)
    assert result.metrics["final_equity"] == 10029


def test_strategy_only_ever_sees_completed_bars():
    script = Script()
    data = flat(1000, 1001, 1002, 1003)
    go(script, data)
    assert script.seen == [(i + 1, b.time) for i, b in enumerate(data)]
    window = History(data)
    window._advance(2)
    assert [b.close for b in window.last(99)] == [1000, 1001]


def test_changing_the_future_cannot_change_the_past():
    strategy = STRATEGIES["ma_cross"]
    params = clean_params(strategy, {"fast": 3, "slow": 8, "allow_short": True})
    end = 1_700_000_000 // DAY * DAY
    data = state.market.bars("SYN:AUX200", "1D", end - 300 * DAY, end)
    altered = data[:200] + [
        Bar(b.time, b.open * 2, b.high * 2, b.low * 2, b.close * 2, b.volume) for b in data[200:]
    ]
    a, b = (
        run(strategy, params, d, DAY, AUX, D(1), D(100000), FREE, lambda _: D(1)) for d in (data, altered)
    )
    assert len(a.trades) > 5
    assert a.equity[:200] == b.equity[:200]


@pytest.mark.parametrize(
    ("bar", "price", "reason"),
    [
        ((100, 125, 85, 100), "89.5", "stop"),  # both levels inside one bar: stop first
        ((80, 85, 75, 80), "79.5", "stop"),  # gap through the stop fills at the open
        ((100, 125, 95, 120), "119.5", "target"),
        ((130, 135, 125, 130), "129.5", "target"),
    ],
)
def test_intrabar_exits(bar, price, reason):
    signal = Signal(1, stop=D(90), target=D(120))
    trade = go(Script(b0=signal), bars((100, 100, 100, 100), (100, 101, 99, 100), bar)).trades[0]
    assert (trade.exit_price, trade.exit_reason) == (D(price), reason)


def test_short_stop():
    trade = go(Script(b0=Signal(-1, stop=D(110))), bars((100,) * 4, (100, 115, 99, 100), (100,) * 4)).trades[
        0
    ]
    assert (trade.exit_price, trade.exit_reason, trade.net) == (D("110.5"), "stop", D(-11))


def test_costs_add_up():
    nova = CATALOGUE["SYN:NOVA"]
    costs = Costs(D(10), D("0.0365"))
    result = go(
        Script(b0=Signal(1), b2=Signal(0)), flat(100, 100, 100, 100), costs, nova, lambda _: D(2), D(10)
    )
    paid = result.metrics["costs"]
    assert paid["spread"] == pytest.approx(2 * 0.02 * 10 * 2)
    assert paid["slippage"] == pytest.approx(2 * 0.1 * 10 * 2)
    assert paid["commission"] == pytest.approx(2 * 7 * 2)  # the minimum applies
    assert paid["financing"] == pytest.approx(2 * 100 * 10 * 2 * 0.0001)  # two midnights held
    assert result.metrics["final_equity"] == pytest.approx(10000 - sum(paid.values()))
    assert float(result.trades[0].net) == pytest.approx(-sum(paid.values()))


def test_open_position_is_closed_and_labelled_at_the_end():
    result = go(Script(b0=Signal(1)), flat(100, 100, 110))
    assert result.trades[0].exit_reason == "end of data"
    assert result.equity[-1][1] == result.metrics["final_equity"]


def test_wipeout_stops_the_run():
    result = go(Script(b0=Signal(1)), flat(8000, 8000, 100, 9000), size=D(5))
    assert result.metrics["stopped_out"]
    assert len(result.equity) == 3


def test_drawdown():
    assert max_drawdown([100, 120, 90, 130, 117]) == pytest.approx(0.25)


@pytest.mark.parametrize(
    "bad",
    [
        {"fast": 60, "slow": 20},
        {"fast": 2.5},
        {"fast": "20"},
        {"nope": 1},
        {"stop_pct": 99},
        {"allow_short": 1},
    ],
)
def test_bad_params(bad):
    with pytest.raises(ValueError):
        clean_params(STRATEGIES["ma_cross"], bad)


def config(**changes):
    today = now().date()
    base = {"strategy_id": "ma_cross", "instrument_id": "SYN:NOVA", "timeframe": "1D", "size": "10",
            "start": today - timedelta(days=700), "end": today - timedelta(days=2)}  # fmt: skip
    return lab.BacktestConfig(**{**base, **changes})


def test_queue_runs_and_is_reproducible():
    ids = [lab.enqueue(config()).id for _ in range(2)]
    while lab.run_next(state.market):
        pass
    with SessionLocal() as s:
        a, b = (s.get_one(Backtest, i) for i in ids)
    assert a.status == "succeeded", a.error
    assert a.dataset["sha256"] == b.dataset["sha256"]
    assert (a.equity, a.trades, a.metrics) == (b.equity, b.trades, b.metrics)
    assert a.dataset["bars"] == 699
    assert a.dataset["missing_bars"] == 0


def test_cancelled_and_interrupted_runs():
    from sqlalchemy import update

    from southerly.db import transaction

    run_id = lab.enqueue(config()).id
    with transaction() as s:
        s.execute(update(Backtest).values(status="running"))
    assert not lab.run_next(state.market)
    lab.requeue_interrupted()
    assert lab.run_next(state.market)
    with SessionLocal() as s:
        assert s.get_one(Backtest, run_id).status == "succeeded"
        assert s.scalars(select(Backtest).where(Backtest.status == "queued")).first() is None


@pytest.mark.parametrize(
    "bad",
    [
        {"size": "0.5"},
        {"timeframe": "1m"},
        {"instrument_id": "BHP.AX"},
        {"end": now().date() + timedelta(days=5)},
    ],
)
def test_bad_configs(bad):
    with pytest.raises(ValueError):
        lab.enqueue(config(**bad))
