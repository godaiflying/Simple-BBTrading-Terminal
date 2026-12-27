import hashlib
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update

from ..clock import SYDNEY, now
from ..db import SessionLocal, transaction
from ..instruments import CATALOGUE
from ..marketdata.base import TIMEFRAMES, MarketData
from ..marketdata.synthetic import SOURCE
from ..models import Backtest
from .engine import ENGINE_VERSION, Cancelled, Costs, run
from .strategies import STRATEGIES, clean_params, revision

MAX_BARS = 20_000


class BacktestConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    strategy_id: str
    params: dict[str, Any] = {}
    instrument_id: str
    timeframe: str
    start: date
    end: date
    size: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    starting_cash: Decimal = Field(default=Decimal(100_000), gt=0, le=Decimal(10**9))
    slippage_bps: Decimal = Field(default=Decimal(1), ge=0, le=100)
    financing_rate_pct: Decimal = Field(default=Decimal(7), ge=0, le=100)

    def validated(self) -> "BacktestConfig":
        """Raises ValueError with a message fit for the form."""
        if self.strategy_id not in STRATEGIES:
            raise ValueError("Unknown strategy")
        instrument = CATALOGUE.get(self.instrument_id)
        if instrument is None:
            raise ValueError("Unknown instrument")
        if self.timeframe not in ("1h", "4h", "1D"):
            raise ValueError("Backtests run on 1h, 4h or 1D bars")
        if self.size < instrument.min_size or self.size % instrument.size_step:
            raise ValueError(
                f"Size must be at least {instrument.min_size} in steps of {instrument.size_step}"
            )
        if self.end <= self.start:
            raise ValueError("The end date must be after the start date")
        if self.end > now().astimezone(SYDNEY).date():
            raise ValueError("The end date is in the future")
        if (self.end - self.start).days * 86400 / TIMEFRAMES[self.timeframe] > MAX_BARS:
            raise ValueError(f"That range is over {MAX_BARS:,} bars. Use fewer dates or a longer bar")
        return self.model_copy(update={"params": clean_params(STRATEGIES[self.strategy_id], self.params)})


def enqueue(config: BacktestConfig) -> Backtest:
    config = config.validated()
    strategy = STRATEGIES[config.strategy_id]
    row = Backtest(
        strategy_id=strategy.id,
        strategy_revision=revision(strategy),
        engine_version=ENGINE_VERSION,
        config=config.model_dump(mode="json"),
        status="queued",
    )
    with transaction() as session:
        session.add(row)
    return row


def requeue_interrupted() -> None:
    """There is one worker, so anything still `running` when it starts was cut off mid-run."""
    with transaction() as session:
        session.execute(update(Backtest).where(Backtest.status == "running").values(status="queued"))


def run_next(market: MarketData) -> bool:
    """Claim and run one queued backtest. Returns False when the queue is empty."""
    with transaction() as session:
        row = session.scalars(
            select(Backtest)
            .where(Backtest.status == "queued")
            .order_by(Backtest.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        ).first()
        if row is None:
            return False
        row.status = "running"
        backtest_id, config, queued_revision = row.id, BacktestConfig(**row.config), row.strategy_revision

    outcome: dict[str, Any]
    try:
        if revision(STRATEGIES[config.strategy_id]) != queued_revision:
            raise ValueError("The strategy changed after this run was queued. Run it again")
        outcome = {"status": "succeeded", **_execute(config, market, backtest_id)}
    except Cancelled:
        outcome = {"status": "cancelled"}
    except Exception as error:  # noqa: BLE001 - a failed run must be recorded, not kill the worker
        outcome = {"status": "failed", "error": f"{type(error).__name__}: {error}"[:500]}
    with transaction() as session:
        session.execute(
            update(Backtest)
            .where(Backtest.id == backtest_id, Backtest.status == "running")
            .values(finished_at=now(), **outcome)
        )
    return True


def _midnight(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp())


def _execute(config: BacktestConfig, market: MarketData, backtest_id: str) -> dict[str, Any]:
    instrument, step = CATALOGUE[config.instrument_id], TIMEFRAMES[config.timeframe]
    end = min(_midnight(config.end + timedelta(days=1)), int(now().timestamp()) // step * step)
    bars = market.bars(config.instrument_id, config.timeframe, _midnight(config.start), end)

    def is_cancelled() -> bool:
        with SessionLocal() as session:
            return session.get_one(Backtest, backtest_id).status != "running"

    # Every moment the engine can ask about: each bar's open and close.
    times = sorted({b.time for b in bars} | {b.time + step for b in bars})
    fx = market.fx_history(instrument.currency, times)

    result = run(
        STRATEGIES[config.strategy_id],
        config.params,
        bars,
        step,
        instrument,
        config.size,
        config.starting_cash,
        Costs(config.slippage_bps, config.financing_rate_pct / 100),
        fx.__getitem__,
        is_cancelled,
    )
    digest = hashlib.sha256()
    for bar in bars:
        digest.update(f"{bar.time},{bar.open},{bar.high},{bar.low},{bar.close};".encode())
    return {
        "dataset": {
            "source": SOURCE,
            "bars": len(bars),
            "first": bars[0].time,
            "last": bars[-1].time,
            "sha256": digest.hexdigest(),
            "prices": "mid",
            "missing_bars": _missing(bars, step),
        },
        "metrics": result.metrics,
        "equity": [list(point) for point in result.equity],
        "trades": [
            {
                "side": t.side,
                "size": t.size,
                "entry_time": t.entry_time,
                "exit_time": t.exit_time,
                "entry_price": f"{t.entry_price:.6f}",
                "exit_price": f"{t.exit_price:.6f}",
                "exit_reason": t.exit_reason,
                "gross": f"{t.gross:.2f}",
                "costs": f"{t.costs:.2f}",
                "net": f"{t.net:.2f}",
            }
            for t in result.trades
        ],
    }


def _missing(bars: list, step: int) -> int:
    return (bars[-1].time - bars[0].time) // step + 1 - len(bars)
