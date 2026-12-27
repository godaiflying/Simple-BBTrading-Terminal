from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from .. import state
from ..ai.providers import PROVIDERS
from ..ai.service import create_draft
from ..audit import record
from ..clock import now
from ..db import SessionLocal, transaction
from ..instruments import CATALOGUE
from ..models import Account, Draft, PriceAlert
from .market import known
from .schemas import AlertOut, DraftOut, PositiveNum

router = APIRouter(tags=["research"])


class AlertBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instrument_id: str
    condition: Literal["above", "below"]
    level: PositiveNum


@router.get("/alerts")
def alerts() -> list[AlertOut]:
    query = select(PriceAlert).order_by(PriceAlert.created_at.desc()).limit(200)
    with SessionLocal() as session:
        return [AlertOut.model_validate(a) for a in session.scalars(query)]


@router.post("/alerts", status_code=201)
def create_alert(body: AlertBody) -> AlertOut:
    instrument = CATALOGUE[known(body.instrument_id)]
    if body.level % instrument.tick:
        raise HTTPException(422, f"The level must be in steps of {instrument.tick}")
    mid = state.market.quote(instrument.id).mid
    if (mid >= body.level) if body.condition == "above" else (mid <= body.level):
        raise HTTPException(422, f"The price is already {body.condition} {body.level}")
    with transaction() as session:
        row = PriceAlert(**body.model_dump())
        session.add(row)
        session.flush()
        return AlertOut.model_validate(row)


@router.post("/alerts/{alert_id}/acknowledge", status_code=204)
def acknowledge(alert_id: str) -> None:
    with transaction() as session:
        row = session.get(PriceAlert, alert_id)
        if row is not None:
            row.acknowledged = True


@router.delete("/alerts/{alert_id}", status_code=204)
def delete_alert(alert_id: str) -> None:
    with transaction() as session:
        row = session.get(PriceAlert, alert_id)
        if row is not None:
            session.delete(row)


class DraftBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: str
    instrument_id: str
    provider: str = "fixture"
    message: str = Field(default="", max_length=2000)


def _draft_out(row: Draft) -> DraftOut:
    out = DraftOut.model_validate(row)
    if out.status == "proposed" and out.expires_at and out.expires_at <= now():
        out.status = "expired"
    return out


@router.get("/drafts")
def drafts(limit: int = Query(50, ge=1, le=200)) -> list[DraftOut]:
    with SessionLocal() as session:
        rows = session.scalars(select(Draft).order_by(Draft.created_at.desc()).limit(limit))
        return [_draft_out(d) for d in rows]


@router.post("/drafts", status_code=201)
def draft(body: DraftBody) -> DraftOut:
    provider = PROVIDERS.get(body.provider)
    if provider is None:
        raise HTTPException(422, "That model is not connected")
    with SessionLocal() as session:
        if session.get(Account, body.account_id) is None:
            raise HTTPException(404, "Unknown account")
    return _draft_out(
        create_draft(provider, body.account_id, known(body.instrument_id), body.message, state.market)
    )


@router.post("/drafts/{draft_id}/dismiss", status_code=204)
def dismiss(draft_id: str) -> None:
    with transaction() as session:
        row = session.get(Draft, draft_id, with_for_update=True)
        if row is not None and row.status == "proposed":
            row.status = "dismissed"
            record(session, "user", "draft.dismissed", draft_id=draft_id)
