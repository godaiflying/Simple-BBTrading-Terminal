"""Real markets, for looking at only. Nothing on these routes can deal."""

import time
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from ..clock import now
from ..config import Settings, settings
from ..marketdata.base import TIMEFRAMES, FeedUnavailable
from ..marketdata.coinbase import Coinbase, CoinbaseCandles, CoinbaseStream
from ..marketdata.fred import FredCloses
from ..marketdata.reference import MAX_CLOSE_AGE_S, REFERENCE, ReferenceData, ReferenceFeed, ReferenceMarket
from .schemas import Num, Out

router = APIRouter(prefix="/reference", tags=["reference"])


def _symbols(feed: str) -> list[str]:
    return [m.symbol for m in REFERENCE.values() if m.feed == feed]


def build(s: Settings) -> ReferenceData:
    """A blank address turns that feed off."""
    feeds: dict[str, ReferenceFeed] = {}
    if s.coinbase_rest_url and s.coinbase_stream_url:
        feeds["coinbase"] = Coinbase(
            CoinbaseStream(s.coinbase_stream_url, _symbols("coinbase")), CoinbaseCandles(s.coinbase_rest_url)
        )
    if s.fred_csv_url:
        feeds["fred"] = FredCloses(s.fred_csv_url, _symbols("fred"))
    return ReferenceData(feeds)


reference = build(settings)


class ReferenceMarketOut(Out):
    id: str
    name: str
    asset_class: str
    currency: str
    source: str
    freshness: Literal["live", "end_of_day"]
    timeframes: list[str]
    has_volume: bool
    decimals: int
    tick: Num
    keywords: str


class ReferenceQuoteOut(Out):
    instrument_id: str
    state: Literal["live", "end_of_day", "stale", "unavailable"]
    # Why there is no price. Everything below is empty when it is set.
    message: str | None = None
    price: Num | None = None
    bid: Num | None = None
    ask: Num | None = None
    as_of: datetime | None = None
    age_s: float | None = None
    change_pct: float | None = None
    change_since: str | None = None


def _known(instrument_id: str) -> ReferenceMarket:
    try:
        return REFERENCE[instrument_id]
    except KeyError:
        raise HTTPException(404, f"Unknown view-only market {instrument_id}") from None


def read_quote(data: ReferenceData, market: ReferenceMarket) -> ReferenceQuoteOut:
    """One feed being down must not hide the others, so a failure is an answer here, not an error."""
    try:
        latest = data.price(market)
    except FeedUnavailable as error:
        return ReferenceQuoteOut(instrument_id=market.id, state="unavailable", message=str(error))
    age = latest.age(now())
    limit = settings.max_quote_age_s if market.freshness == "live" else MAX_CLOSE_AGE_S
    return ReferenceQuoteOut(
        instrument_id=market.id,
        state="stale" if age > limit else market.freshness,
        price=latest.price,
        bid=latest.bid,
        ask=latest.ask,
        as_of=latest.as_of,
        age_s=round(age, 1),
        change_pct=latest.change_pct,
        change_since=latest.change_since,
    )


@router.get("/markets")
def markets() -> list[ReferenceMarketOut]:
    return [ReferenceMarketOut.model_validate(m) for m in REFERENCE.values()]


@router.get("/quotes")
def quotes(ids: str = Query(max_length=2000)) -> list[ReferenceQuoteOut]:
    wanted = [_known(i) for i in dict.fromkeys(filter(None, ids.split(",")))]
    return [read_quote(reference, m) for m in wanted]


@router.get("/bars")
def bars(
    id: str,
    tf: str = "1D",
    limit: int = Query(500, ge=1, le=2000),
    before: int | None = Query(None, ge=0, le=4_102_444_800),
) -> dict:
    """The bars in the last `limit` periods. Fewer come back when the market was closed in some."""
    market = _known(id)
    if tf not in market.timeframes:
        raise HTTPException(422, f"{market.name} has these bar sizes: {', '.join(market.timeframes)}")
    end = before if before is not None else int(time.time()) + 1
    rows = reference.bars(market, tf, end - limit * TIMEFRAMES[tf], end)
    return {
        "instrument_id": id,
        "timeframe": tf,
        "source": market.source,
        "prices": "trades" if market.freshness == "live" else "daily closes",
        # Chart geometry only.
        "bars": [
            [
                b.time,
                float(b.open),
                float(b.high),
                float(b.low),
                float(b.close),
                None if b.volume is None else float(b.volume),
            ]
            for b in rows
        ],
    }
