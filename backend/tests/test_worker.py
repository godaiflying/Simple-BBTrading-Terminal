"""The background process: what one tick does, how the loop survives errors, and how it stops."""

import signal
import threading
from decimal import Decimal as D

import pytest

from southerly import state, worker
from southerly.db import SessionLocal, transaction
from southerly.models import Order, PriceAlert


@pytest.fixture
def alert():
    def _alert(condition="above", level=8300):
        with transaction() as s:
            row = PriceAlert(instrument_id="SYN:AUX200", condition=condition, level=D(level))
            s.add(row)
        return row.id

    return _alert


def fired(alert_id):
    with SessionLocal() as s:
        return s.get_one(PriceAlert, alert_id).triggered_price


def test_alerts_fire_on_the_right_side_only(alert, market):
    above, below = alert("above", 8300), alert("below", 8100)
    worker.check_alerts(market)
    assert (fired(above), fired(below)) == (None, None)
    market.mids["SYN:AUX200"] = D(8100)
    worker.check_alerts(market)
    assert (fired(above), fired(below)) == (None, D(8100))


def test_alerts_wait_when_prices_are_missing_or_old(alert, market):
    waiting = alert("above", 8000)
    market.down = True
    worker.check_alerts(market)
    market.down, market.age_s = False, 60
    worker.check_alerts(market)
    assert fired(waiting) is None
    market.age_s = 0
    worker.check_alerts(market)
    assert fired(waiting) == D(8200)


def test_one_tick_fills_orders_and_leaves_a_heartbeat(place, service, market):
    order = place(order_type="limit", price="8190")
    market.mids["SYN:AUX200"] = D(8180)
    worker.tick(service, market)
    with SessionLocal() as s:
        assert s.get_one(Order, order.id).status == "filled"
        assert state.get(s, state.HEARTBEAT_KEY)["at"]


class Stop(threading.Event):
    """Records each wait instead of sleeping."""

    def __init__(self):
        super().__init__()
        self.waits = []

    def wait(self, timeout=None):
        self.waits.append(timeout)
        return self.is_set()


def test_the_loop_survives_a_failure_and_rests_only_when_idle(caplog):
    stop, results = Stop(), [True, RuntimeError("lost the database"), False]

    def step():
        result = results.pop(0)
        if not results:
            stop.set()
        if isinstance(result, Exception):
            raise result
        return result

    worker._loop(stop, "tick", step, 0.5)
    # Busy: no rest. Failed: two seconds, then the usual rest. Idle: the usual rest.
    assert stop.waits == [2, 0.5, 0.5]
    assert "tick failed; retrying" in caplog.text


def test_main_runs_both_loops_until_told_to_stop(monkeypatch):
    handlers, ran = {}, []
    monkeypatch.setattr(worker.signal, "signal", lambda sig, handler: handlers.__setitem__(sig, handler))
    monkeypatch.setattr(worker, "requeue_interrupted", lambda: ran.append("requeue"))
    backtest_ran = threading.Event()
    monkeypatch.setattr(worker, "run_next", lambda market: backtest_ran.set())

    def tick(service, market):
        assert backtest_ran.wait(5)
        ran.append("tick")
        handlers[signal.SIGTERM]()

    monkeypatch.setattr(worker, "tick", tick)
    worker.main()
    assert ran == ["requeue", "tick"]
    assert set(handlers) == {signal.SIGTERM, signal.SIGINT}
    assert not [
        t for t in threading.enumerate() if t.name.startswith("Thread") and t.is_alive() and not t.daemon
    ]
