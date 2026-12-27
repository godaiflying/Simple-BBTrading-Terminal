"""The order workflow: fills, netting, money, idempotency, concurrency and crash recovery."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D

import pytest
from sqlalchemy import func, select

from southerly.db import SessionLocal, transaction
from southerly.execution.orders import OrderTerms, transition
from southerly.execution.service import OrderConflict
from southerly.models import AuditEvent, Fill, LedgerEntry, Order, Position, new_id
from southerly.portfolio import value_account


def count(model):
    with SessionLocal() as s:
        return s.scalar(select(func.count()).select_from(model))


def position():
    with SessionLocal() as s:
        return s.scalars(select(Position).where(Position.closed_at.is_(None))).one_or_none()


def fills():
    with SessionLocal() as s:
        return list(s.scalars(select(Fill).order_by(Fill.at)))


def cash():
    with SessionLocal() as s:
        return s.scalar(select(func.sum(LedgerEntry.amount)))


def get(order_id):
    with SessionLocal() as s:
        return s.get_one(Order, order_id)


def test_market_round_trip_pays_the_spread(place, service, market):
    order = place(size="2")
    assert order.status == "filled"
    opened = position()
    assert (opened.side, opened.size, opened.average_price) == ("buy", D(2), D("8200.5"))

    market.mids["SYN:AUX200"] = D(8210)
    closed = service.close("paper", opened.id, new_id(), D(2))
    assert closed.status == "filled"
    assert position() is None
    # Bought 8200.5, sold 8209.5, 2 contracts at A$1 a point.
    assert fills()[-1].realised_pnl == D(18)
    assert cash() == D(100018)


def test_usd_share_converts_pnl_and_charges_commission(place, service, market):
    place(instrument="SYN:NOVA", size="100")  # ask 180.02
    market.mids["SYN:NOVA"] = D(181)
    service.close("paper", position().id, new_id(), D(100))  # bid 180.98
    entry, exit_ = fills()
    # max(18002 * 0.0008, 7) * 1.5 and max(18098 * 0.0008, 7) * 1.5
    assert (entry.commission, exit_.commission) == (D("21.60"), D("21.72"))
    assert exit_.realised_pnl == D("144.00")
    assert cash() == D(100000) + D("144.00") - D("21.60") - D("21.72")


def test_adding_averages_and_opposite_orders_net_then_flip(place, market):
    place(size="1")
    market.mids["SYN:AUX200"] = D(8210)
    place(size="1")
    assert position().average_price == D("8205.5")
    place(side="sell", size="3")
    flipped = position()
    assert (flipped.side, flipped.size, flipped.average_price) == ("sell", D(1), D("8209.5"))
    assert fills()[-1].closed_size == D(2)
    assert fills()[-1].realised_pnl == D(8)


def test_partial_close_keeps_the_rest_open(place, service):
    place(size="2")
    service.close("paper", position().id, new_id(), D("0.5"))
    assert position().size == D("1.5")


@pytest.mark.parametrize(
    ("side", "kind", "price", "moves_to"),
    [("buy", "limit", "8190", 8189), ("sell", "limit", "8210", 8211),
     ("buy", "stop", "8210", 8210), ("sell", "stop", "8190", 8190)],
)  # fmt: skip
def test_working_orders_wait_then_fill(place, service, market, side, kind, price, moves_to):
    order = place(side=side, order_type=kind, price=price)
    assert order.status == "working"
    service.broker.match("paper")
    assert get(order.id).status == "working"
    market.mids["SYN:AUX200"] = D(moves_to)
    service.broker.match("paper")
    assert get(order.id).status == "filled"


def test_marketable_limit_never_fills_worse_than_its_price(place):
    order = place(order_type="limit", price="8300")
    assert order.status == "filled"
    assert fills()[0].price == D("8200.5")


def test_attached_stop_closes_once_with_a_traceable_order(place, service, market):
    place(size="1", attached_stop="8180", attached_target="8240")
    market.mids["SYN:AUX200"] = D(8170)
    service.broker.match("paper")
    service.broker.match("paper")
    assert position() is None
    assert len(fills()) == 2
    # The market was already through the stop, so the fill is at the worse price, not the level.
    assert fills()[-1].price == D("8169.5")
    assert get(fills()[-1].order_id).source == "attached_stop"


def test_attached_target(place, service, market):
    place(side="sell", attached_stop="8240", attached_target="8150")
    market.mids["SYN:AUX200"] = D(8140)
    service.broker.match("paper")
    assert position() is None
    assert get(fills()[-1].order_id).source == "attached_target"


def test_repeat_submission_returns_the_same_order(place):
    first = place(client_id="ticket-0001")
    again = place(client_id="ticket-0001")
    assert first.id == again.id
    assert count(Fill) == 1


def test_reused_id_with_different_terms_is_refused(place):
    place(client_id="ticket-0001")
    with pytest.raises(OrderConflict):
        place(client_id="ticket-0001", size="2")
    assert count(Order) == 1


def test_concurrent_double_click_fills_once(place):
    with ThreadPoolExecutor(8) as pool:
        orders = list(pool.map(lambda _: place(client_id="ticket-0001"), range(8)))
    assert len({o.id for o in orders}) == 1
    assert count(Fill) == 1
    assert position().size == D(1)


def test_concurrent_closes_cannot_flip_the_position(place, service):
    place(size="2")
    target = position().id
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda _: service.close("paper", target, new_id(), D(2)), range(6)))
    assert sorted(r.status for r in results) == ["filled"] + ["rejected"] * 5
    assert position() is None


def test_concurrent_orders_cannot_pass_a_limit_together(place, limits):
    limits(max_instrument_exposure=D(17000))  # room for two contracts at about 8,200
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda _: place(), range(6)))
    assert sum(r.status == "filled" for r in results) <= 2
    assert position().size <= D(2)


def test_crash_before_execution_is_resolved_without_dealing(service, market, monkeypatch):
    def die(*_):
        raise KeyboardInterrupt

    monkeypatch.setattr(service.broker, "submit", die)
    terms = OrderTerms(instrument_id="SYN:AUX200", side="buy", size=D(1))
    with pytest.raises(KeyboardInterrupt):
        service.submit("paper", "ticket-0001", terms)
    with SessionLocal() as s:
        assert s.scalars(select(Order)).one().status == "submitted"
    assert service.reconcile() == 0  # still inside the grace period
    assert service.reconcile(older_than_s=0) == 1

    monkeypatch.undo()
    # A late retry of the same ticket reports the resolved order. It does not deal.
    order = service.submit("paper", "ticket-0001", terms)
    assert (order.status, order.reason_code) == ("rejected", "not_executed")
    assert count(Fill) == 0


def test_late_broker_call_after_reconciliation_does_nothing(place, service, monkeypatch):
    late = []
    monkeypatch.setattr(service.broker, "submit", lambda *args: late.append(args))
    place()
    service.reconcile(older_than_s=0)
    monkeypatch.undo()
    service.broker.submit(*late[0])
    assert count(Fill) == 0


def test_cancel_and_amend(place, service, market):
    order = place(order_type="limit", price="8100")
    service.amend("paper", order.id, D(2), D("8150"), None, None)
    assert (get(order.id).size, get(order.id).price) == (D(2), D(8150))
    with pytest.raises(OrderConflict, match="maximum order|over the"):
        service.amend("paper", order.id, D(50), D("8150"), None, None)
    assert get(order.id).size == D(2)
    service.cancel("paper", order.id)
    service.cancel("paper", order.id)  # repeat is harmless
    market.mids["SYN:AUX200"] = D(8000)
    service.broker.match("paper")
    assert count(Fill) == 0
    with pytest.raises(OrderConflict):
        service.amend("paper", order.id, D(1), D("8150"), None, None)


def test_a_stop_that_fires_first_leaves_a_late_close_nothing_to_do(place, service, market, monkeypatch):
    place(attached_stop="8180")
    late = []
    monkeypatch.setattr(service.broker, "submit", lambda *args: late.append(args))
    close = service.close("paper", position().id, new_id(), D(1))
    monkeypatch.undo()
    market.mids["SYN:AUX200"] = D(8170)
    service.broker.match("paper")
    assert position() is None
    service.broker.submit(*late[0])
    assert (get(close.id).status, get(close.id).reason_code) == ("rejected", "nothing_to_close")
    assert position() is None  # it did not open a short
    assert count(Fill) == 2


def test_a_stop_cancels_the_exit_order_still_waiting(place, service, market):
    place(attached_stop="8180")
    exit_order = place(side="sell", order_type="limit", price="8300", reduce_only=True)
    other = place(order_type="limit", price="8000")
    # The waiting exit already covers the whole position, so a second close is refused.
    close = service.close("paper", position().id, new_id(), D(1))
    assert (get(close.id).status, get(close.id).reason_code) == ("rejected", "reduce_only")
    market.mids["SYN:AUX200"] = D(8170)
    service.broker.match("paper")
    assert position() is None
    assert (get(exit_order.id).status, get(exit_order.id).reason_code) == ("cancelled", "position_closed")
    assert get(other.id).status == "working"


def test_nothing_fills_while_the_feed_is_down(place, service, market):
    order = place(order_type="limit", price="8190")
    market.mids["SYN:AUX200"] = D(8100)
    market.down = True
    service.broker.match("paper")
    assert get(order.id).status == "working"
    market.down = False
    service.broker.match("paper")
    assert get(order.id).status == "filled"


def test_filled_order_cannot_be_cancelled(place, service):
    with pytest.raises(OrderConflict):
        service.cancel("paper", place().id)


def test_illegal_transition_is_refused(place):
    order = place()
    with pytest.raises(RuntimeError), transaction() as s:
        transition(s, s.get_one(Order, order.id), "working", "test")


def test_moving_exits_is_validated(place, service):
    place()
    service.set_exits("paper", position().id, D(8100), D(8300))
    assert (position().stop, position().target) == (D(8100), D(8300))
    with pytest.raises(OrderConflict):
        service.set_exits("paper", position().id, D(8250), None)
    assert position().stop == D(8100)


def test_every_order_has_a_complete_audit_trail(place):
    order = place()
    with SessionLocal() as s:
        kinds = list(
            s.scalars(select(AuditEvent.kind).where(AuditEvent.order_id == order.id).order_by(AuditEvent.id))
        )
    assert kinds == ["order.received", "order.submitted", "order.filled"]


def test_equity_equals_cash_plus_open_pnl(place, market):
    place(size="2")
    market.mids["SYN:AUX200"] = D(8190)
    with SessionLocal() as s:
        v = value_account(s, "paper", market)
    assert v.unrealised == D(-22)  # bought 8200.5, bid 8189.5
    assert v.equity == D(99978)
    assert v.margin_used == D("818.95")
