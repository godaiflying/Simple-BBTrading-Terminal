"""Wire format. Quantities and money travel as decimal strings; times are ISO 8601 UTC."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer

Num = Annotated[Decimal, PlainSerializer(lambda v: format(v.normalize(), "f"), return_type=str)]
PositiveNum = Annotated[Decimal, Field(gt=0, max_digits=20, decimal_places=8)]


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class InstrumentOut(Out):
    id: str
    name: str
    asset_class: str
    product_type: str
    currency: str
    decimals: int
    tick: Num
    contract_size: Num
    min_size: Num
    size_step: Num
    margin_rate: Num
    has_volume: bool


class QuoteOut(Out):
    instrument_id: str
    bid: Num
    ask: Num
    as_of: datetime
    age_s: float
    stale: bool
    source: str
    market_status: str
    day_change_pct: float


class OrderOut(Out):
    id: str
    instrument_id: str
    side: str
    order_type: str
    size: Num
    price: Num | None
    attached_stop: Num | None
    attached_target: Num | None
    reduce_only: bool
    source: str
    draft_id: str | None
    status: str
    reason_code: str | None
    reason: str | None
    created_at: datetime
    updated_at: datetime


class FillOut(Out):
    id: str
    order_id: str
    position_id: str
    instrument_id: str
    side: str
    size: Num
    closed_size: Num
    price: Num
    fx_rate: Num
    commission: Num
    realised_pnl: Num
    at: datetime


class PositionOut(Out):
    id: str
    instrument_id: str
    side: str
    size: Num
    average_price: Num
    mark: Num
    stop: Num | None
    target: Num | None
    pnl: Num
    realised_pnl: Num
    notional: Num
    margin: Num
    opened_at: datetime


class AccountOut(Out):
    id: str
    environment: str
    name: str
    currency: str
    cash: Num
    equity: Num
    unrealised: Num
    margin_used: Num
    available: Num
    realised_total: Num
    costs_total: Num
    day_pnl: Num
    gross_exposure: Num
    as_of: datetime
    positions: list[PositionOut]


class CheckOut(Out):
    code: str
    ok: bool
    message: str


class EstimateOut(Out):
    entry_price: Num
    spread_cost: Num
    commission: Num
    notional: Num
    margin: Num
    fx_rate: Num
    risk_at_stop: Num | None
    exposure_after: Num
    available_after: Num


class PreviewOut(Out):
    ok: bool
    checks: list[CheckOut]
    estimate: EstimateOut | None
    quote_as_of: datetime | None


class RiskLimitsBody(Out):
    max_order_notional: Annotated[Num, Field(gt=0, le=10**12)]
    max_instrument_exposure: Annotated[Num, Field(gt=0, le=10**12)]
    max_gross_exposure: Annotated[Num, Field(gt=0, le=10**12)]
    max_daily_loss: Annotated[Num, Field(gt=0, le=10**12)]
    max_orders_per_minute: int = Field(ge=1, le=600)
    permitted_instruments: list[str] = []
    trading_start: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    trading_end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class AlertOut(Out):
    id: str
    instrument_id: str
    condition: str
    level: Num
    created_at: datetime
    triggered_at: datetime | None
    triggered_price: Num | None
    acknowledged: bool


class DraftOut(Out):
    id: str
    instrument_id: str
    provider: str
    model_id: str
    prompt_version: str
    request: str
    data_refs: dict[str, Any]
    decision: dict[str, Any] | None
    status: str
    verdict: list[Any]
    expires_at: datetime | None
    order_id: str | None
    created_at: datetime


class WatchlistOut(Out):
    id: str
    name: str
    instruments: list[str]


class AuditOut(Out):
    id: int
    at: datetime
    actor: str
    kind: str
    order_id: str | None
    draft_id: str | None
    detail: dict[str, Any]


class BacktestSummary(Out):
    id: str
    strategy_id: str
    strategy_revision: str
    engine_version: str
    config: dict[str, Any]
    status: str
    dataset: dict[str, Any] | None
    metrics: dict[str, Any] | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None


class BacktestOut(BacktestSummary):
    equity: list[Any] | None
    trades: list[Any] | None
