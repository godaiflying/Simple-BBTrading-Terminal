import time
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select

from .. import state
from ..clock import now
from ..config import settings
from ..db import SessionLocal, transaction
from ..instruments import CATALOGUE, search
from ..marketdata.base import TIMEFRAMES
from ..marketdata.reference import REFERENCE
from ..models import Watchlist
from .schemas import InstrumentOut, QuoteOut, WatchlistOut

router = APIRouter(tags=["market"])
LAYOUT_KEY = "layout"


def known(instrument_id: str) -> str:
    """A market that can be dealt on. Orders, alerts and drafts all pass through here."""
    if instrument_id in REFERENCE:
        raise HTTPException(422, f"{REFERENCE[instrument_id].name} is view only and cannot be used here")
    if instrument_id not in CATALOGUE:
        raise HTTPException(404, f"Unknown instrument {instrument_id}")
    return instrument_id


def viewable(instrument_id: str) -> str:
    """A market that can be put on a chart or a watchlist."""
    return instrument_id if instrument_id in REFERENCE else known(instrument_id)


@router.get("/instruments")
def instruments(q: str = "") -> list[InstrumentOut]:
    return [InstrumentOut.model_validate(i) for i in search(q)]


@router.get("/quotes")
def quotes(ids: str = Query(max_length=2000)) -> list[QuoteOut]:
    at, out = now(), []
    for instrument_id in dict.fromkeys(filter(None, ids.split(","))):
        q = state.market.quote(known(instrument_id))
        age = q.age(at)
        out.append(
            QuoteOut(
                instrument_id=q.instrument_id,
                bid=q.bid,
                ask=q.ask,
                as_of=q.as_of,
                age_s=round(age, 1),
                stale=age > settings.max_quote_age_s,
                source=q.source,
                market_status=q.market_status,
                day_change_pct=q.day_change_pct,
            )
        )
    return out


@router.get("/bars")
def bars(id: str, tf: str = "1h", limit: int = Query(500, ge=1, le=2000), before: int | None = None) -> dict:
    if tf not in TIMEFRAMES:
        raise HTTPException(422, f"Timeframe must be one of {', '.join(TIMEFRAMES)}")
    step = TIMEFRAMES[tf]
    end = before if before is not None else int(time.time()) + 1
    rows = state.market.bars(known(id), tf, end - limit * step, end)
    return {
        "instrument_id": id,
        "timeframe": tf,
        "source": "Synthetic fixture",
        "prices": "mid",
        # Chart geometry only. Execution uses decimal quotes, never these floats.
        "bars": [
            [b.time, float(b.open), float(b.high), float(b.low), float(b.close), b.volume] for b in rows
        ],
    }


class WatchlistBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    instruments: list[str] = Field(max_length=100)


@router.get("/watchlists")
def watchlists() -> list[WatchlistOut]:
    with SessionLocal() as session:
        rows = session.scalars(select(Watchlist).order_by(Watchlist.rank))
        return [WatchlistOut.model_validate(w) for w in rows]


@router.post("/watchlists", status_code=201)
def create_watchlist(body: WatchlistBody) -> WatchlistOut:
    with transaction() as session:
        ranks = list(session.scalars(select(Watchlist.rank)))
        row = Watchlist(
            name=body.name,
            rank=max(ranks, default=0) + 1,
            instruments=[viewable(i) for i in dict.fromkeys(body.instruments)],
        )
        session.add(row)
        session.flush()
        return WatchlistOut.model_validate(row)


@router.put("/watchlists/{watchlist_id}")
def update_watchlist(watchlist_id: str, body: WatchlistBody) -> WatchlistOut:
    with transaction() as session:
        row = session.get(Watchlist, watchlist_id)
        if row is None:
            raise HTTPException(404, "That watchlist no longer exists")
        row.name = body.name
        row.instruments = [viewable(i) for i in dict.fromkeys(body.instruments)]
        session.flush()
        return WatchlistOut.model_validate(row)


@router.delete("/watchlists/{watchlist_id}", status_code=204)
def delete_watchlist(watchlist_id: str) -> None:
    with transaction() as session:
        row = session.get(Watchlist, watchlist_id)
        if row is not None:
            session.delete(row)


class Line(BaseModel):
    """A horizontal level, or a trendline between two points."""

    id: str = Field(max_length=40)
    kind: str = Field(pattern="^(level|trend)$")
    points: list[tuple[int, Decimal]] = Field(min_length=1, max_length=2)


class Layout(BaseModel):
    instrument_id: str = "SYN:AUX200"
    timeframe: str = "1h"
    indicators: list[str] = Field(default=["sma20", "volume"], max_length=20)
    watchlist_id: str | None = None
    drawings: dict[str, list[Line]] = {}


@router.get("/layout")
def get_layout() -> dict[str, Any]:
    with SessionLocal() as session:
        saved = state.get(session, LAYOUT_KEY)
    return Layout.model_validate(saved or {}).model_dump(mode="json")


@router.put("/layout")
def put_layout(body: Layout) -> dict[str, Any]:
    viewable(body.instrument_id)
    if body.timeframe not in TIMEFRAMES:
        raise HTTPException(422, "Unknown timeframe")
    value = body.model_dump(mode="json")
    with transaction() as session:
        state.put(session, LAYOUT_KEY, value)
    return value
