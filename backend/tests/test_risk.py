from datetime import timedelta
from decimal import Decimal as D

import pytest

from southerly.clock import SYDNEY, now
from southerly.db import SessionLocal
from southerly.models import Fill, new_id
from tests.test_orders import count, fills, position


def rejected(order, code):
    assert (order.status, order.reason_code) == ("rejected", code), order.reason
    return True


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"size": "0.05"}, "size"),
        ({"size": "1.05"}, "size"),
        ({"order_type": "limit", "price": "8100.05"}, "tick"),
        ({"order_type": "stop", "price": "8100"}, "stop_side"),
        ({"side": "sell", "order_type": "stop", "price": "8300"}, "stop_side"),
        ({"attached_stop": "8300"}, "attached_stop"),
        ({"attached_stop": "8200"}, "attached_stop"),  # between bid and ask: would trigger at once
        ({"attached_target": "8100"}, "attached_target"),
        ({"size": "10"}, "max_order"),
    ],
)
def test_bad_orders_are_rejected_with_a_reason(place, changes, code):
    assert rejected(place(**changes), code)
    assert count(Fill) == 0


def test_unknown_instrument(place):
    assert rejected(place(instrument="BHP.AX"), "instrument")


def test_stale_quote_blocks_new_orders_and_triggers(place, service, market):
    waiting = place(order_type="limit", price="8190")
    market.mids["SYN:AUX200"] = D(8000)
    market.age_s = 11
    assert rejected(place(), "quote_fresh")
    service.broker.match("paper")
    assert count(Fill) == 0
    market.age_s = 0
    service.broker.match("paper")
    assert fills()[0].order_id == waiting.id


def test_quote_going_stale_after_the_checks_still_blocks(place, service, market, monkeypatch):
    send = service.broker.submit

    def slow(*args):
        market.age_s = 60
        send(*args)

    monkeypatch.setattr(service.broker, "submit", slow)
    assert rejected(place(), "stale_quote")


def test_feed_down_blocks(place, market):
    market.down = True
    assert rejected(place(), "quote_available")


def test_exposure_limits_count_working_orders(place, limits):
    limits(max_instrument_exposure=D(17000), max_gross_exposure=D(25000))
    assert place(order_type="limit", price="8000").status == "working"
    assert place().status == "filled"
    assert rejected(place(), "instrument_exposure")
    assert rejected(place(instrument="SYN:WTL", size="90"), "gross_exposure")


def test_opposite_working_order_still_counts_as_exposure(place, limits):
    """It could fill after the position is gone, so it must not bypass the limits."""
    limits(max_instrument_exposure=D(9000))
    place()
    assert rejected(place(side="sell", order_type="limit", price="8300"), "instrument_exposure")


def test_daily_loss_blocks_new_risk_but_never_the_exit(place, service, market, limits):
    limits(max_daily_loss=D(100))
    place(size="2")
    market.mids["SYN:AUX200"] = D(8100)
    assert rejected(place(), "daily_loss")
    assert service.close("paper", position().id, new_id(), D(2)).status == "filled"
    assert rejected(place(), "daily_loss")  # the loss is now realised and still counts


def test_netting_sell_is_allowed_after_a_breach_but_a_flip_is_not(place, market, limits):
    limits(max_daily_loss=D(100))
    place(size="2")
    market.mids["SYN:AUX200"] = D(8100)
    assert rejected(place(side="sell", size="5"), "daily_loss")
    assert place(side="sell", size="1").status == "filled"


def test_margin(place, limits):
    big = D(10**9)
    limits(max_order_notional=big, max_instrument_exposure=big, max_gross_exposure=big)
    assert rejected(place(size="300"), "margin")  # 2.46m at 5% needs about 123k
    assert place(size="200").status == "filled"


def test_order_rate(place, limits):
    limits(max_orders_per_minute=2)
    place(size="0.1")
    place(size="0.1")
    assert rejected(place(size="0.1"), "order_rate")


def test_permitted_instruments(place, limits):
    limits(permitted_instruments=["SYN:GOLD"])
    assert rejected(place(), "permitted")
    assert place(instrument="SYN:GOLD").status == "filled"


def test_trading_hours(place, limits):
    local = now().astimezone(SYDNEY)
    fmt = lambda hours: (local + timedelta(hours=hours)).strftime("%H:%M")  # noqa: E731
    limits(trading_start=fmt(2), trading_end=fmt(3))
    assert rejected(place(), "trading_hours")
    limits(trading_start=fmt(-1), trading_end=fmt(1))
    assert place().status == "filled"


def test_cannot_close_more_than_is_open(place, service):
    place(size="1")
    assert rejected(service.close("paper", position().id, new_id(), D(2)), "reduce_only")
    with SessionLocal():
        assert position().size == D(1)
