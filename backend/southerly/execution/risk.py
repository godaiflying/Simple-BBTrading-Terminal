"""Every order from every source passes `evaluate`, both at preview and again at submission.

Exposure is projected on the worst case: an order that is pending or working is assumed to add to
exposure unless it is reduce-only, so several orders can never slip past a limit together.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..clock import SYDNEY, now
from ..config import settings
from ..instruments import CATALOGUE, Instrument
from ..marketdata.base import FeedUnavailable, MarketData, Quote
from ..models import Order, RiskLimits
from ..portfolio import ZERO, Valuation, cents, pending_orders, value_account
from .orders import OrderTerms, signed

CheckFn = Callable[[str, bool, str, str], bool]  # code, ok, message if passed, message if failed


@dataclass(frozen=True)
class Check:
    code: str
    ok: bool
    message: str


@dataclass(frozen=True)
class Estimate:
    entry_price: Decimal
    spread_cost: Decimal
    commission: Decimal
    notional: Decimal
    margin: Decimal
    fx_rate: Decimal
    # Loss at the attached stop, before slippage.
    risk_at_stop: Decimal | None
    exposure_after: Decimal
    available_after: Decimal


@dataclass(frozen=True)
class Evaluation:
    checks: list[Check]
    estimate: Estimate | None
    quote: Quote | None

    @property
    def failures(self) -> list[Check]:
        return [c for c in self.checks if not c.ok]


def evaluate(
    session: Session, account_id: str, terms: OrderTerms, market: MarketData, order_id: str | None = None
) -> Evaluation:
    checks: list[Check] = []

    def check(code: str, ok: bool, passed: str, failed: str) -> bool:
        checks.append(Check(code, ok, passed if ok else failed))
        return ok

    instrument = CATALOGUE.get(terms.instrument_id)
    if instrument is None:
        check("instrument", False, "", f"{terms.instrument_id} is not in the catalogue")
        return Evaluation(checks, None, None)
    try:
        quote = market.quote(instrument.id)
        fx = market.fx_to_aud(instrument.currency)
        account = value_account(session, account_id, market)
    except FeedUnavailable as error:
        check("quote_available", False, "", str(error))
        return Evaluation(checks, None, None)

    age = quote.age(now())
    check(
        "quote_fresh",
        age <= settings.max_quote_age_s,
        f"Quote is {age:.0f}s old",
        f"Quote is {age:.0f}s old; the limit is {settings.max_quote_age_s:.0f}s",
    )
    check("market_open", quote.market_status == "open", "Market is open", f"Market is {quote.market_status}")
    _check_size(terms, instrument, check)
    entry = terms.price if terms.price is not None else quote.entry(terms.side)
    _check_prices(terms, instrument, quote, entry, check)

    units = terms.size * instrument.contract_size * fx
    notional = cents(units * entry)
    limits = session.get_one(RiskLimits, account_id)
    pending = pending_orders(session, account_id, exclude=order_id)

    held = next((p for p in account.positions if p.position.instrument_id == instrument.id), None)
    held_signed = signed(held.position.side, held.position.size) if held else ZERO
    if terms.reduce_only:
        already_closing = sum(
            (o.size for o in pending if o.reduce_only and o.instrument_id == instrument.id), ZERO
        )
        closable = abs(held_signed) - already_closing
        opposes = held_signed * signed(terms.side, terms.size) < 0
        check(
            "reduce_only",
            opposes and terms.size <= closable,
            "Only reduces the open position",
            f"Nothing to close at this size (closable now: {max(closable, ZERO).normalize():f})",
        )
        reducing = True
        instrument_after = abs(held_signed) - terms.size
    else:
        adding = [o for o in pending if not o.reduce_only and o.instrument_id == instrument.id]
        projected = abs(held_signed + signed(terms.side, terms.size))
        # A netting market order counts as a reduction only if nothing else is in flight here.
        reducing = terms.order_type == "market" and not adding and projected < abs(held_signed)
        if terms.order_type == "market":
            instrument_after = projected + sum((o.size for o in adding), ZERO)
        else:
            instrument_after = abs(held_signed) + terms.size + sum((o.size for o in adding), ZERO)

    value_per_unit = instrument.contract_size * fx * entry
    exposure_after = cents(max(instrument_after, ZERO) * value_per_unit)
    other = sum((p.notional for p in account.positions if p is not held), ZERO)
    other_margin = sum((p.margin for p in account.positions if p is not held), ZERO)
    for o in pending:
        if o.reduce_only or o.instrument_id == instrument.id:
            continue
        spec = CATALOGUE[o.instrument_id]
        reference = o.price or market.quote(o.instrument_id).mid
        value = cents(o.size * spec.contract_size * market.fx_to_aud(spec.currency) * reference)
        other += value
        other_margin += cents(value * spec.margin_rate)

    commission = cents(instrument.commission(terms.size * instrument.contract_size * entry) * fx)
    spread_cost = cents(units * (quote.ask - quote.bid) / 2)
    margin_after = other_margin + cents(exposure_after * instrument.margin_rate)
    available_after = account.equity - margin_after - commission - spread_cost
    if not reducing:
        _check_limits(
            session,
            account_id,
            instrument,
            limits,
            account,
            notional,
            exposure_after,
            other,
            available_after,
            check,
        )

    risk_at_stop = None
    if terms.attached_stop is not None:
        risk_at_stop = cents(abs(entry - terms.attached_stop) * units)
    return Evaluation(
        checks,
        Estimate(
            entry,
            spread_cost,
            commission,
            notional,
            cents(notional * instrument.margin_rate),
            fx,
            risk_at_stop,
            exposure_after,
            available_after,
        ),
        quote,
    )


def _check_size(terms: OrderTerms, instrument: Instrument, check: CheckFn) -> None:
    ok = terms.size >= instrument.min_size and terms.size % instrument.size_step == 0
    check(
        "size",
        ok,
        "Size fits the dealing rules",
        f"Size must be at least {instrument.min_size} in steps of {instrument.size_step}",
    )


def _check_prices(
    terms: OrderTerms, instrument: Instrument, quote: Quote, entry: Decimal, check: CheckFn
) -> None:
    prices = [p for p in (terms.price, terms.attached_stop, terms.attached_target) if p is not None]
    if prices:
        check(
            "tick",
            all(p % instrument.tick == 0 for p in prices),
            "Prices are on the tick",
            f"Prices must be in steps of {instrument.tick}",
        )
    buy = terms.side == "buy"
    if terms.order_type == "stop":
        ok = entry > quote.ask if buy else entry < quote.bid
        check(
            "stop_side",
            ok,
            "Stop entry is beyond the market",
            f"A stop to {terms.side} must be {'above the ask' if buy else 'below the bid'}",
        )
    # A market fill marks straight to the other side of the spread, so exits are measured from there.
    reference = entry if terms.order_type != "market" else (quote.bid if buy else quote.ask)
    if terms.attached_stop is not None:
        ok = terms.attached_stop < reference if buy else terms.attached_stop > reference
        check(
            "attached_stop",
            ok,
            "Stop is on the losing side",
            f"The stop must be {'below' if buy else 'above'} {reference}",
        )
    if terms.attached_target is not None:
        ok = terms.attached_target > reference if buy else terms.attached_target < reference
        check(
            "attached_target",
            ok,
            "Target is on the winning side",
            f"The target must be {'above' if buy else 'below'} {reference}",
        )


def _check_limits(
    session: Session,
    account_id: str,
    instrument: Instrument,
    limits: RiskLimits,
    account: Valuation,
    notional: Decimal,
    instrument_exposure: Decimal,
    other_exposure: Decimal,
    available_after: Decimal,
    check: CheckFn,
) -> None:
    permitted = limits.permitted_instruments
    check(
        "permitted",
        not permitted or instrument.id in permitted,
        "Instrument is permitted",
        f"{instrument.id} is not on this account's permitted list",
    )
    check(
        "max_order",
        notional <= limits.max_order_notional,
        "Within the maximum order value",
        f"Order value A${notional:,} is over the A${limits.max_order_notional:,.0f} limit",
    )
    check(
        "instrument_exposure",
        instrument_exposure <= limits.max_instrument_exposure,
        "Within the per-instrument exposure limit",
        f"Exposure here would be A${instrument_exposure:,}; the limit is "
        f"A${limits.max_instrument_exposure:,.0f}",
    )
    gross = instrument_exposure + other_exposure
    check(
        "gross_exposure",
        gross <= limits.max_gross_exposure,
        "Within the gross exposure limit",
        f"Gross exposure would be A${gross:,}; the limit is A${limits.max_gross_exposure:,.0f}",
    )
    check(
        "daily_loss",
        -account.day_pnl < limits.max_daily_loss,
        "Within the daily loss limit",
        f"Today's loss of A${-account.day_pnl:,} has reached the A${limits.max_daily_loss:,.0f} limit",
    )
    recent = session.execute(
        select(func.count())
        .select_from(Order)
        .where(
            Order.account_id == account_id,
            Order.status != "rejected",
            Order.status != "received",
            Order.reduce_only.is_(False),
            Order.created_at > now() - timedelta(minutes=1),
        )
    ).scalar_one()
    check(
        "order_rate",
        recent < limits.max_orders_per_minute,
        "Within the order rate limit",
        f"{recent} orders in the last minute; the limit is {limits.max_orders_per_minute}",
    )
    check(
        "margin",
        available_after >= 0,
        "Margin is covered",
        f"Not enough available funds: this would leave A${available_after:,}",
    )
    if limits.trading_start and limits.trading_end:
        local = now().astimezone(SYDNEY).strftime("%H:%M")
        start, end = limits.trading_start, limits.trading_end
        inside = start <= local < end if start <= end else local >= start or local < end
        check(
            "trading_hours",
            inside,
            "Within trading hours",
            f"Outside the allowed hours of {start}–{end} Sydney time",
        )
