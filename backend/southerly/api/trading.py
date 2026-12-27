import csv
import io
import json
from decimal import Decimal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import state
from ..audit import record
from ..db import SessionLocal, transaction
from ..execution.orders import OPEN, OrderTerms
from ..execution.risk import evaluate
from ..execution.service import OrderService
from ..models import Account, AuditEvent, Fill, Order, RiskLimits
from ..portfolio import value_account
from .market import known
from .schemas import (
    AccountOut,
    AuditOut,
    CheckOut,
    EstimateOut,
    FillOut,
    OrderOut,
    PositionOut,
    PositiveNum,
    PreviewOut,
    RiskLimitsBody,
)

router = APIRouter(prefix="/accounts/{account_id}", tags=["trading"])
service = OrderService(state.market)
ClientId = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9-]+$")


def _paper_account(session: Session, account_id: str) -> Account:
    account = session.get(Account, account_id)
    if account is None:
        raise HTTPException(404, "Unknown account")
    if account.environment != "paper":
        raise HTTPException(403, "Only the paper account can trade in this version")
    return account


@router.get("")
def account(account_id: str) -> AccountOut:
    with SessionLocal() as session:
        row = _paper_account(session, account_id)
        v = value_account(session, account_id, state.market)
    positions = [
        PositionOut(
            id=p.position.id,
            instrument_id=p.position.instrument_id,
            side=p.position.side,
            size=p.position.size,
            average_price=p.position.average_price,
            mark=p.mark,
            stop=p.position.stop,
            target=p.position.target,
            pnl=p.pnl,
            realised_pnl=p.position.realised_pnl,
            notional=p.notional,
            margin=p.margin,
            opened_at=p.position.opened_at,
        )
        for p in v.positions
    ]
    return AccountOut(
        id=row.id,
        environment=row.environment,
        name=row.name,
        currency=row.currency,
        cash=v.cash,
        equity=v.equity,
        unrealised=v.unrealised,
        margin_used=v.margin_used,
        available=v.available,
        realised_total=v.realised_total,
        costs_total=v.costs_total,
        day_pnl=v.day_pnl,
        gross_exposure=v.gross_exposure,
        as_of=v.as_of,
        positions=positions,
    )


@router.get("/orders")
def orders(account_id: str, open_only: bool = False, limit: int = Query(100, ge=1, le=500)) -> list[OrderOut]:
    query = select(Order).where(Order.account_id == account_id).order_by(Order.created_at.desc()).limit(limit)
    if open_only:
        query = query.where(Order.status.in_(OPEN))
    with SessionLocal() as session:
        return [OrderOut.model_validate(o) for o in session.scalars(query)]


@router.get("/fills")
def fills(
    account_id: str, instrument_id: str | None = None, limit: int = Query(200, ge=1, le=1000)
) -> list[FillOut]:
    query = select(Fill).where(Fill.account_id == account_id).order_by(Fill.at.desc()).limit(limit)
    if instrument_id:
        query = query.where(Fill.instrument_id == instrument_id)
    with SessionLocal() as session:
        return [FillOut.model_validate(f) for f in session.scalars(query)]


@router.post("/orders/preview")
def preview(account_id: str, terms: OrderTerms) -> PreviewOut:
    known(terms.instrument_id)
    with SessionLocal() as session:
        _paper_account(session, account_id)
        result = evaluate(session, account_id, terms, state.market)
    return PreviewOut(
        ok=not result.failures,
        checks=[CheckOut.model_validate(c) for c in result.checks],
        estimate=EstimateOut.model_validate(result.estimate) if result.estimate else None,
        quote_as_of=result.quote.as_of if result.quote else None,
    )


class SubmitBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client_order_id: str = ClientId
    terms: OrderTerms
    draft_id: str | None = None


@router.post("/orders", status_code=201)
def submit(account_id: str, body: SubmitBody) -> OrderOut:
    known(body.terms.instrument_id)
    with SessionLocal() as session:
        _paper_account(session, account_id)
    order = service.submit(
        account_id,
        body.client_order_id,
        body.terms,
        source="ai_draft" if body.draft_id else "manual",
        draft_id=body.draft_id,
    )
    return OrderOut.model_validate(order)


class AmendBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    size: PositiveNum
    price: PositiveNum
    attached_stop: PositiveNum | None = None
    attached_target: PositiveNum | None = None


@router.put("/orders/{order_id}")
def amend(account_id: str, order_id: str, body: AmendBody) -> OrderOut:
    order = service.amend(
        account_id, order_id, body.size, body.price, body.attached_stop, body.attached_target
    )
    return OrderOut.model_validate(order)


@router.post("/orders/{order_id}/cancel")
def cancel(account_id: str, order_id: str) -> OrderOut:
    return OrderOut.model_validate(service.cancel(account_id, order_id))


class ExitsBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stop: PositiveNum | None = None
    target: PositiveNum | None = None


@router.put("/positions/{position_id}/exits", status_code=204)
def set_exits(account_id: str, position_id: str, body: ExitsBody) -> None:
    service.set_exits(account_id, position_id, body.stop, body.target)


class CloseBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client_order_id: str = ClientId
    size: PositiveNum


@router.post("/positions/{position_id}/close", status_code=201)
def close(account_id: str, position_id: str, body: CloseBody) -> OrderOut:
    return OrderOut.model_validate(service.close(account_id, position_id, body.client_order_id, body.size))


@router.get("/risk-limits")
def get_limits(account_id: str) -> RiskLimitsBody:
    with SessionLocal() as session:
        _paper_account(session, account_id)
        return RiskLimitsBody.model_validate(session.get_one(RiskLimits, account_id))


@router.put("/risk-limits")
def put_limits(account_id: str, body: RiskLimitsBody) -> RiskLimitsBody:
    for instrument_id in body.permitted_instruments:
        known(instrument_id)
    if (body.trading_start is None) != (body.trading_end is None) or (
        body.trading_start is not None and body.trading_start == body.trading_end
    ):
        raise HTTPException(422, "Set both a start and a different end time, or neither")
    with transaction() as session:
        _paper_account(session, account_id)
        row = session.get_one(RiskLimits, account_id, with_for_update=True)
        before = RiskLimitsBody.model_validate(row).model_dump(mode="json")
        for name, value in body:
            setattr(row, name, Decimal(value) if isinstance(value, Decimal) else value)
        record(
            session,
            "user",
            "risk_limits.changed",
            account_id=account_id,
            before=before,
            after=body.model_dump(mode="json"),
        )
    return body


def _audit_rows(session: Session, order_id: str | None, limit: int) -> list[AuditEvent]:
    query = select(AuditEvent).order_by(AuditEvent.id.desc()).limit(limit)
    return list(session.scalars(query.where(AuditEvent.order_id == order_id) if order_id else query))


@router.get("/activity")
def activity(
    account_id: str, order_id: str | None = None, limit: int = Query(200, ge=1, le=1000)
) -> list[AuditOut]:
    with SessionLocal() as session:
        _paper_account(session, account_id)
        return [AuditOut.model_validate(a) for a in _audit_rows(session, order_id, limit)]


@router.get("/activity.csv")
def activity_csv(account_id: str) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["id", "at_utc", "actor", "event", "order_id", "draft_id", "detail"])
    with SessionLocal() as session:
        _paper_account(session, account_id)
        for a in _audit_rows(session, None, 100_000):
            writer.writerow(
                [
                    a.id,
                    a.at.isoformat(),
                    a.actor,
                    a.kind,
                    a.order_id or "",
                    a.draft_id or "",
                    json.dumps(a.detail, sort_keys=True),
                ]
            )
    return Response(
        buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="southerly-activity.csv"'},
    )
