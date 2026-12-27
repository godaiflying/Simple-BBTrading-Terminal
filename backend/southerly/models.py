"""Application state. Quantities, prices and money are NUMERIC, timestamps are UTC."""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .clock import now

Dec = Numeric(24, 8)


class Base(DeclarativeBase):
    type_annotation_map = {
        Decimal: Dec,
        datetime: DateTime(timezone=True),
        dict[str, Any]: JSONB,
        list[Any]: JSONB,
    }


def new_id() -> str:
    return str(uuid.uuid4())


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (CheckConstraint("environment in ('paper','ig_demo','ig_live')", name="environment"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    environment: Mapped[str]
    name: Mapped[str]
    currency: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(default=now)


class RiskLimits(Base):
    __tablename__ = "risk_limits"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    max_order_notional: Mapped[Decimal]
    max_instrument_exposure: Mapped[Decimal]
    max_gross_exposure: Mapped[Decimal]
    max_daily_loss: Mapped[Decimal]
    max_orders_per_minute: Mapped[int]
    # Empty list means every instrument is permitted.
    permitted_instruments: Mapped[list[Any]] = mapped_column(default=list)
    # Sydney local "HH:MM"; both null means any time.
    trading_start: Mapped[str | None]
    trading_end: Mapped[str | None]


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("account_id", "client_order_id", name="uq_orders_client_id"),
        CheckConstraint("side in ('buy','sell')", name="side"),
        CheckConstraint("order_type in ('market','limit','stop')", name="order_type"),
        CheckConstraint("size > 0", name="size_positive"),
        CheckConstraint(
            "status in ('received','submitted','working','filled','cancelled','rejected')", name="status"
        ),
        Index(
            "ix_orders_open",
            "account_id",
            postgresql_where=text("status in ('received','submitted','working')"),
        ),
    )
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    client_order_id: Mapped[str]
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    instrument_id: Mapped[str]
    side: Mapped[str]
    order_type: Mapped[str]
    size: Mapped[Decimal]
    price: Mapped[Decimal | None]
    attached_stop: Mapped[Decimal | None]
    attached_target: Mapped[Decimal | None]
    reduce_only: Mapped[bool] = mapped_column(default=False)
    source: Mapped[str]
    draft_id: Mapped[str | None]
    # Hash of the submitted intent, so a reused client id with different terms is caught.
    intent_hash: Mapped[str]
    status: Mapped[str]
    reason_code: Mapped[str | None]
    reason: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class Position(Base):
    __tablename__ = "positions"
    __table_args__ = (
        CheckConstraint("side in ('buy','sell')", name="side"),
        CheckConstraint("size >= 0", name="size_nonnegative"),
        Index(
            "uq_positions_open",
            "account_id",
            "instrument_id",
            unique=True,
            postgresql_where=text("closed_at is null"),
        ),
    )
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    instrument_id: Mapped[str]
    side: Mapped[str]
    size: Mapped[Decimal]
    average_price: Mapped[Decimal]
    stop: Mapped[Decimal | None]
    target: Mapped[Decimal | None]
    realised_pnl: Mapped[Decimal] = mapped_column(default=Decimal(0))
    opened_at: Mapped[datetime] = mapped_column(default=now)
    closed_at: Mapped[datetime | None]


class Fill(Base):
    __tablename__ = "fills"
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"))
    position_id: Mapped[str] = mapped_column(ForeignKey("positions.id"))
    instrument_id: Mapped[str]
    side: Mapped[str]
    size: Mapped[Decimal]
    price: Mapped[Decimal]
    closed_size: Mapped[Decimal]
    # Account currency per unit of instrument currency at the fill.
    fx_rate: Mapped[Decimal]
    commission: Mapped[Decimal]
    realised_pnl: Mapped[Decimal]
    quote_as_of: Mapped[datetime]
    at: Mapped[datetime] = mapped_column(default=now, index=True)


class LedgerEntry(Base):
    """Cash movements in account currency. Balance is always the sum of this table."""

    __tablename__ = "ledger"
    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    kind: Mapped[str]
    amount: Mapped[Decimal]
    fill_id: Mapped[str | None] = mapped_column(ForeignKey("fills.id"))
    at: Mapped[datetime] = mapped_column(default=now)


class AuditEvent(Base):
    """Append-only. Every order can be traced back to its ticket, draft or rule from here."""

    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(default=now)
    actor: Mapped[str]
    kind: Mapped[str]
    order_id: Mapped[str | None] = mapped_column(index=True)
    draft_id: Mapped[str | None]
    detail: Mapped[dict[str, Any]] = mapped_column(default=dict)


class Watchlist(Base):
    __tablename__ = "watchlists"
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str]
    rank: Mapped[int]
    instruments: Mapped[list[Any]] = mapped_column(default=list)


class PriceAlert(Base):
    __tablename__ = "price_alerts"
    __table_args__ = (CheckConstraint("condition in ('above','below')", name="condition"),)
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    instrument_id: Mapped[str]
    condition: Mapped[str]
    level: Mapped[Decimal]
    created_at: Mapped[datetime] = mapped_column(default=now)
    triggered_at: Mapped[datetime | None]
    triggered_price: Mapped[Decimal | None]
    acknowledged: Mapped[bool] = mapped_column(default=False)


class Draft(Base):
    __tablename__ = "drafts"
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    instrument_id: Mapped[str]
    provider: Mapped[str]
    model_id: Mapped[str]
    prompt_version: Mapped[str]
    request: Mapped[str]
    data_refs: Mapped[dict[str, Any]]
    # Null when the model's output failed schema validation.
    decision: Mapped[dict[str, Any] | None]
    # proposed | no_trade | blocked | accepted | dismissed
    status: Mapped[str]
    verdict: Mapped[list[Any]]
    expires_at: Mapped[datetime | None]
    order_id: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(default=now)


class Backtest(Base):
    __tablename__ = "backtests"
    __table_args__ = (
        CheckConstraint("status in ('queued','running','succeeded','failed','cancelled')", name="status"),
    )
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    strategy_id: Mapped[str]
    strategy_revision: Mapped[str]
    engine_version: Mapped[str]
    config: Mapped[dict[str, Any]]
    status: Mapped[str] = mapped_column(default="queued")
    dataset: Mapped[dict[str, Any] | None]
    metrics: Mapped[dict[str, Any] | None]
    equity: Mapped[list[Any] | None]
    trades: Mapped[list[Any] | None]
    error: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(default=now)
    finished_at: Mapped[datetime | None]


class AppState(Base):
    """Small key/value store: saved layout, drawings, worker heartbeat, simulated outage."""

    __tablename__ = "app_state"
    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[dict[str, Any]]
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)
