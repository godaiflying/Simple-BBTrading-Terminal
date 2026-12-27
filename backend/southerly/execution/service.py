"""The one server-side order workflow for tickets, accepted drafts and (later) automation.

1. Persist the intent and app order id in its own transaction. A repeat of the same client id returns
   the original order; the same id with different terms is refused.
2. Under the account lock, run every check, then mark the order submitted or rejected.
3. Hand it to the broker. If this process dies between 2 and 3, `reconcile` resolves the order from
   broker state. It is never blindly resent.
"""

from datetime import timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..audit import record
from ..clock import now
from ..config import settings
from ..db import SessionLocal, transaction
from ..instruments import CATALOGUE
from ..marketdata.base import MarketData
from ..models import Draft, Order, Position, new_id
from .orders import OrderTerms, terms_of, transition
from .risk import evaluate
from .simulator import PaperBroker, lock_account


class OrderConflict(Exception):
    """The request contradicts current state. Nothing was changed."""


class OrderService:
    def __init__(self, market: MarketData) -> None:
        self._market = market
        self.broker = PaperBroker(market)

    def submit(
        self,
        account_id: str,
        client_order_id: str,
        terms: OrderTerms,
        *,
        source: str = "manual",
        draft_id: str | None = None,
    ) -> Order:
        order_id, created = self._persist(account_id, client_order_id, terms, source, draft_id)
        if created and self._check(account_id, order_id):
            self.broker.submit(order_id, account_id)
        with SessionLocal() as session:
            return session.get_one(Order, order_id)

    def _persist(
        self, account_id: str, client_order_id: str, terms: OrderTerms, source: str, draft_id: str | None
    ) -> tuple[str, bool]:
        with transaction() as session:
            fingerprint = terms.fingerprint()
            order_id = session.scalar(
                insert(Order)
                .values(
                    id=new_id(),
                    client_order_id=client_order_id,
                    account_id=account_id,
                    source=source,
                    draft_id=draft_id,
                    intent_hash=fingerprint,
                    status="received",
                    created_at=now(),
                    updated_at=now(),
                    **terms.model_dump(),
                )
                .on_conflict_do_nothing(constraint="uq_orders_client_id")
                .returning(Order.id)
            )
            if order_id is None:
                existing = session.scalars(
                    select(Order).where(
                        Order.account_id == account_id, Order.client_order_id == client_order_id
                    )
                ).one()
                if existing.intent_hash != fingerprint or existing.draft_id != draft_id:
                    raise OrderConflict("This order id was already used with different terms")
                return existing.id, False
            if draft_id is not None:
                self._accept_draft(session, draft_id, account_id, order_id, terms)
            record(
                session,
                "user",
                "order.received",
                order_id=order_id,
                draft_id=draft_id,
                source=source,
                terms=terms.model_dump(mode="json"),
            )
            return order_id, True

    def _accept_draft(
        self, session: Session, draft_id: str, account_id: str, order_id: str, terms: OrderTerms
    ) -> None:
        draft = session.get(Draft, draft_id, with_for_update=True)
        if draft is None or draft.account_id != account_id:
            raise OrderConflict("That draft does not exist on this account")
        if draft.status != "proposed":
            raise OrderConflict(f"That draft is already {draft.status.replace('_', ' ')}")
        if draft.expires_at is None or draft.expires_at <= now():
            raise OrderConflict("That draft has expired. Ask for a new one")
        side = draft.decision["side"] if draft.decision else None
        if (terms.instrument_id, terms.side) != (draft.instrument_id, side):
            raise OrderConflict("The order no longer matches the draft's instrument and side")
        draft.status, draft.order_id = "accepted", order_id

    def _check(self, account_id: str, order_id: str) -> bool:
        with transaction() as session:
            lock_account(session, account_id)
            order = session.get_one(Order, order_id, with_for_update=True)
            if order.status != "received":
                return False
            result = evaluate(session, account_id, terms_of(order), self._market, order_id)
            if result.failures:
                first = result.failures[0]
                transition(
                    session,
                    order,
                    "rejected",
                    "risk",
                    code=first.code,
                    reason=first.message,
                    failed=[c.code for c in result.failures],
                )
                return False
            transition(session, order, "submitted", "risk", checks=[c.code for c in result.checks])
            return True

    def cancel(self, account_id: str, order_id: str) -> Order:
        with transaction() as session:
            lock_account(session, account_id)
            order = self._own_order(session, account_id, order_id)
            if order.status == "cancelled":
                return order
            if order.status != "working":
                raise OrderConflict(f"Only working orders can be cancelled; this one is {order.status}")
            transition(session, order, "cancelled", "user")
            return order

    def amend(
        self,
        account_id: str,
        order_id: str,
        size: Decimal,
        price: Decimal,
        stop: Decimal | None,
        target: Decimal | None,
    ) -> Order:
        with transaction() as session:
            lock_account(session, account_id)
            order = self._own_order(session, account_id, order_id)
            if order.status != "working":
                raise OrderConflict(f"Only working orders can be changed; this one is {order.status}")
            before = terms_of(order)
            changes = {"size": size, "price": price, "attached_stop": stop, "attached_target": target}
            terms = OrderTerms.model_validate({**before.model_dump(), **changes})
            result = evaluate(session, account_id, terms, self._market, order_id)
            if result.failures:
                raise OrderConflict(result.failures[0].message)
            for name, value in changes.items():
                setattr(order, name, value)
            record(
                session,
                "user",
                "order.amended",
                order_id=order.id,
                before=before.model_dump(mode="json"),
                after=terms.model_dump(mode="json"),
            )
            return order

    def set_exits(
        self, account_id: str, position_id: str, stop: Decimal | None, target: Decimal | None
    ) -> Position:
        with transaction() as session:
            lock_account(session, account_id)
            position = self._own_position(session, account_id, position_id)
            instrument = CATALOGUE[position.instrument_id]
            quote = self._market.quote(position.instrument_id)
            if quote.age(now()) > settings.max_quote_age_s:
                raise OrderConflict("The quote is stale, so a new stop or target cannot be checked")
            long = position.side == "buy"
            mark = quote.bid if long else quote.ask
            for level, name, below in ((stop, "stop", long), (target, "target", not long)):
                if level is None:
                    continue
                if level % instrument.tick:
                    raise OrderConflict(f"The {name} must be in steps of {instrument.tick}")
                if not (level < mark if below else level > mark):
                    raise OrderConflict(f"The {name} must be {'below' if below else 'above'} {mark}")
            record(
                session,
                "user",
                "position.exits_changed",
                position_id=position.id,
                before={"stop": _text(position.stop), "target": _text(position.target)},
                after={"stop": _text(stop), "target": _text(target)},
            )
            position.stop, position.target = stop, target
            return position

    def close(self, account_id: str, position_id: str, client_order_id: str, size: Decimal) -> Order:
        with SessionLocal() as session:
            position = session.get(Position, position_id)
            if position is None or position.account_id != account_id:
                raise OrderConflict("That position does not exist on this account")
            terms = OrderTerms(
                instrument_id=position.instrument_id,
                side="sell" if position.side == "buy" else "buy",
                size=size,
                reduce_only=True,
            )
        return self.submit(account_id, client_order_id, terms, source="close")

    def reconcile(self, older_than_s: float | None = None) -> int:
        """Resolve orders a crashed process left mid-flight.

        The simulator commits a fill and its status together, so an order still `submitted` after the
        grace period is proof that nothing was executed. A remote broker needs a lookup by reference here.
        """
        cutoff = now() - timedelta(
            seconds=settings.reconcile_after_s if older_than_s is None else older_than_s
        )
        with SessionLocal() as session:
            stuck = session.execute(
                select(Order.id, Order.account_id).where(
                    Order.status.in_(("received", "submitted")), Order.updated_at < cutoff
                )
            ).all()
        for order_id, account_id in stuck:
            with transaction() as session:
                lock_account(session, account_id)
                order = session.get_one(Order, order_id, with_for_update=True)
                if order.status in ("received", "submitted"):
                    transition(
                        session,
                        order,
                        "rejected",
                        "reconciler",
                        code="not_executed",
                        reason="Interrupted before execution. Nothing was dealt",
                    )
        return len(stuck)

    def _own_order(self, session: Session, account_id: str, order_id: str) -> Order:
        order = session.get(Order, order_id, with_for_update=True)
        if order is None or order.account_id != account_id:
            raise OrderConflict("That order does not exist on this account")
        return order

    def _own_position(self, session: Session, account_id: str, position_id: str) -> Position:
        position = session.get(Position, position_id, with_for_update=True)
        if position is None or position.account_id != account_id or position.closed_at is not None:
            raise OrderConflict("That position is not open on this account")
        return position


def _text(value: Decimal | None) -> str | None:
    return None if value is None else str(value)
