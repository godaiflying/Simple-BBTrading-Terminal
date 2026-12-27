"""Account valuation in account currency (AUD). Longs mark at bid, shorts at ask."""

from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from .clock import now, sydney_midnight
from .instruments import CATALOGUE, Instrument
from .marketdata.base import MarketData, Quote
from .models import LedgerEntry, Order, Position

CENT = Decimal("0.01")
ZERO = Decimal(0)


def cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, ROUND_HALF_UP)


@dataclass(frozen=True)
class PositionValue:
    position: Position
    instrument: Instrument
    quote: Quote
    fx: Decimal
    mark: Decimal
    pnl: Decimal
    notional: Decimal
    margin: Decimal


@dataclass(frozen=True)
class Valuation:
    cash: Decimal
    unrealised: Decimal
    margin_used: Decimal
    realised_total: Decimal
    costs_total: Decimal
    day_pnl: Decimal
    positions: list[PositionValue]
    as_of: datetime

    @property
    def equity(self) -> Decimal:
        return self.cash + self.unrealised

    @property
    def available(self) -> Decimal:
        return self.equity - self.margin_used

    @property
    def gross_exposure(self) -> Decimal:
        return sum((p.notional for p in self.positions), ZERO)


def open_positions(session: Session, account_id: str) -> list[Position]:
    query = select(Position).where(Position.account_id == account_id, Position.closed_at.is_(None))
    return list(session.scalars(query.order_by(Position.opened_at)))


def value_position(position: Position, market: MarketData) -> PositionValue:
    instrument = CATALOGUE[position.instrument_id]
    quote = market.quote(position.instrument_id)
    fx = market.fx_to_aud(instrument.currency)
    mark = quote.bid if position.side == "buy" else quote.ask
    move = mark - position.average_price if position.side == "buy" else position.average_price - mark
    units = position.size * instrument.contract_size * fx
    notional = cents(units * mark)
    return PositionValue(
        position,
        instrument,
        quote,
        fx,
        mark,
        cents(move * units),
        notional,
        cents(notional * instrument.margin_rate),
    )


def _ledger_sum(session: Session, account_id: str, *conditions: ColumnElement[bool]) -> Decimal:
    query = select(func.coalesce(func.sum(LedgerEntry.amount), 0)).where(LedgerEntry.account_id == account_id)
    return Decimal(session.execute(query.where(*conditions)).scalar_one())


def value_account(session: Session, account_id: str, market: MarketData) -> Valuation:
    at = now()
    positions = [value_position(p, market) for p in open_positions(session, account_id)]
    unrealised = sum((p.pnl for p in positions), ZERO)
    realised = LedgerEntry.kind == "realised_pnl"
    costs = LedgerEntry.kind == "commission"
    booked_today = _ledger_sum(session, account_id, realised | costs, LedgerEntry.at >= sydney_midnight(at))
    return Valuation(
        cash=_ledger_sum(session, account_id),
        unrealised=unrealised,
        margin_used=sum((p.margin for p in positions), ZERO),
        realised_total=_ledger_sum(session, account_id, realised),
        costs_total=_ledger_sum(session, account_id, costs),
        # Booked since Sydney midnight plus everything still open. Conservative for the daily loss limit:
        # an open loss carried from yesterday still counts today.
        day_pnl=booked_today + unrealised,
        positions=positions,
        as_of=min((p.quote.as_of for p in positions), default=at),
    )


def pending_orders(session: Session, account_id: str, exclude: str | None = None) -> list[Order]:
    query = select(Order).where(Order.account_id == account_id, Order.status.in_(("submitted", "working")))
    if exclude:
        query = query.where(Order.id != exclude)
    return list(session.scalars(query))
