"""The local paper broker. Nets to one position per instrument, like a net-off CFD account.

Fill policy (deterministic given the quote):
- market orders fill in full at the current ask (buy) or bid (sell), with no extra slippage;
- limits fill at the quoted price once it is at or better than the limit;
- stop entries and attached stops become market orders when the relevant side touches them;
- if a stop and a target are both touched on one quote, the stop wins;
- only quotes seen while the worker is running can trigger anything.

Lock order is always account row first, so fills on one account are serialised.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import record
from ..clock import now
from ..config import settings
from ..db import transaction
from ..instruments import CATALOGUE
from ..marketdata.base import FeedUnavailable, MarketData, Quote
from ..models import Account, Fill, LedgerEntry, Order, Position
from ..portfolio import ZERO, cents, open_positions
from .orders import transition

ACTOR = "simulator"


def lock_account(session: Session, account_id: str) -> Account:
    return session.scalars(select(Account).where(Account.id == account_id).with_for_update()).one()


class PaperBroker:
    def __init__(self, market: MarketData) -> None:
        self._market = market

    def _fresh_quote(self, instrument_id: str) -> Quote | None:
        try:
            quote = self._market.quote(instrument_id)
        except FeedUnavailable:
            return None
        return quote if quote.age(now()) <= settings.max_quote_age_s else None

    def submit(self, order_id: str, account_id: str) -> None:
        """Idempotent: acts only while the order is still `submitted`."""
        with transaction() as session:
            lock_account(session, account_id)
            order = session.get_one(Order, order_id, with_for_update=True)
            if order.status != "submitted":
                return
            quote = self._fresh_quote(order.instrument_id)
            if quote is None:
                transition(
                    session,
                    order,
                    "rejected",
                    ACTOR,
                    code="stale_quote",
                    reason="No fresh quote to fill against",
                )
            elif _is_triggered(order, quote):
                self._fill(session, order, quote)
            else:
                transition(session, order, "working", ACTOR)

    def match(self, account_id: str) -> None:
        """One pass over working orders and attached exits. Called by the worker every second."""
        with transaction() as session:
            lock_account(session, account_id)
            working = session.scalars(
                select(Order)
                .where(Order.account_id == account_id, Order.status == "working")
                .order_by(Order.created_at)
                .with_for_update()
            )
            for order in working:
                quote = self._fresh_quote(order.instrument_id)
                if quote and _is_triggered(order, quote):
                    self._fill(session, order, quote)
            for position in open_positions(session, account_id):
                quote = self._fresh_quote(position.instrument_id)
                exit_reason = _exit_reason(position, quote) if quote else None
                if quote and exit_reason:
                    self._exit(session, position, quote, exit_reason)

    def _exit(self, session: Session, position: Position, quote: Quote, reason: str) -> None:
        """Attached stops and targets close through an ordinary, traceable order."""
        order = Order(
            client_order_id=f"{reason}:{position.id}",
            account_id=position.account_id,
            instrument_id=position.instrument_id,
            side="sell" if position.side == "buy" else "buy",
            order_type="market",
            size=position.size,
            reduce_only=True,
            source=reason,
            intent_hash="",
            status="received",
        )
        session.add(order)
        session.flush()
        record(
            session,
            ACTOR,
            "order.received",
            order_id=order.id,
            source=reason,
            position_id=position.id,
            level=str(position.stop if reason == "attached_stop" else position.target),
        )
        transition(session, order, "submitted", ACTOR)
        self._fill(session, order, quote)

    def _fill(self, session: Session, order: Order, quote: Quote) -> None:
        instrument = CATALOGUE[order.instrument_id]
        price = quote.entry(order.side)
        fx = self._market.fx_to_aud(instrument.currency)
        position = session.scalars(
            select(Position).where(
                Position.account_id == order.account_id,
                Position.instrument_id == order.instrument_id,
                Position.closed_at.is_(None),
            )
        ).one_or_none()

        closing = position if position is not None and position.side != order.side else None
        if order.reduce_only and (closing is None or closing.size < order.size):
            transition(
                session,
                order,
                "rejected",
                ACTOR,
                code="nothing_to_close",
                reason="The position was already closed or reduced",
            )
            return

        closed = min(order.size, closing.size) if closing is not None else ZERO
        opened = order.size - closed
        realised = ZERO
        if closing is not None:
            move = price - closing.average_price if closing.side == "buy" else closing.average_price - price
            realised = cents(move * closed * instrument.contract_size * fx)
            closing.size -= closed
            closing.realised_pnl += realised
            if closing.size == 0:
                closing.closed_at = now()
                self._cancel_orphans(session, order)
                # Release the one-open-position-per-instrument slot before any flip.
                session.flush()
        if opened and position is not None and closing is None:
            total = position.size + opened
            position.average_price = (position.average_price * position.size + price * opened) / total
            position.size = total
            position.stop = order.attached_stop or position.stop
            position.target = order.attached_target or position.target
        elif opened:
            position = Position(
                account_id=order.account_id,
                instrument_id=order.instrument_id,
                side=order.side,
                size=opened,
                average_price=price,
                stop=order.attached_stop,
                target=order.attached_target,
            )
            session.add(position)
            session.flush()

        assert position is not None
        commission = cents(instrument.commission(order.size * instrument.contract_size * price) * fx)
        fill = Fill(
            account_id=order.account_id,
            order_id=order.id,
            position_id=position.id,
            instrument_id=order.instrument_id,
            side=order.side,
            size=order.size,
            price=price,
            closed_size=closed,
            fx_rate=fx,
            commission=commission,
            realised_pnl=realised,
            quote_as_of=quote.as_of,
        )
        session.add(fill)
        session.flush()
        for kind, amount in (("realised_pnl", realised), ("commission", -commission)):
            if amount:
                session.add(
                    LedgerEntry(account_id=order.account_id, kind=kind, amount=amount, fill_id=fill.id)
                )
        transition(
            session,
            order,
            "filled",
            ACTOR,
            price=str(price),
            size=str(order.size),
            closed_size=str(closed),
            commission=str(commission),
            realised_pnl=str(realised),
            quote_source=quote.source,
            quote_as_of=quote.as_of.isoformat(),
        )

    def _cancel_orphans(self, session: Session, filled: Order) -> None:
        """Closing orders left behind by a closed position have nothing to reduce."""
        orphans = session.scalars(
            select(Order).where(
                Order.account_id == filled.account_id,
                Order.instrument_id == filled.instrument_id,
                Order.status == "working",
                Order.reduce_only.is_(True),
                Order.id != filled.id,
            )
        )
        for order in orphans:
            transition(
                session, order, "cancelled", ACTOR, code="position_closed", reason="Its position closed"
            )


def _is_triggered(order: Order, quote: Quote) -> bool:
    if order.order_type == "market":
        return True
    assert order.price is not None
    touch, level = quote.entry(order.side), order.price
    return touch <= level if (order.side == "buy") == (order.order_type == "limit") else touch >= level


def _exit_reason(position: Position, quote: Quote) -> str | None:
    long = position.side == "buy"
    mark = quote.bid if long else quote.ask
    if position.stop is not None and (mark <= position.stop if long else mark >= position.stop):
        return "attached_stop"
    if position.target is not None and (mark >= position.target if long else mark <= position.target):
        return "attached_target"
    return None
