import csv
import io
from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Query, Response
from sqlalchemy import select, update

from ..backtest.engine import iso
from ..backtest.service import BacktestConfig, enqueue
from ..backtest.strategies import STRATEGIES, revision, source
from ..clock import now
from ..db import SessionLocal, transaction
from ..models import Backtest
from .schemas import BacktestOut, BacktestSummary

router = APIRouter(tags=["strategy lab"])
MAX_POINTS = 1500


@router.get("/strategies")
def strategies() -> list[dict]:
    return [
        {
            "id": s.id,
            "name": s.name,
            "summary": s.summary,
            "revision": revision(s),
            "source": source(s),
            "params": [asdict(p) for p in s.params],
        }
        for s in STRATEGIES.values()
    ]


@router.post("/backtests", status_code=202)
def create(config: BacktestConfig) -> BacktestSummary:
    return BacktestSummary.model_validate(enqueue(config))


@router.get("/backtests")
def index(limit: int = Query(50, ge=1, le=200)) -> list[BacktestSummary]:
    columns = [getattr(Backtest, name) for name in BacktestSummary.model_fields]
    with SessionLocal() as session:
        rows = session.execute(select(*columns).order_by(Backtest.created_at.desc()).limit(limit))
        return [BacktestSummary.model_validate(r) for r in rows]


def _get(backtest_id: str) -> Backtest:
    with SessionLocal() as session:
        row = session.get(Backtest, backtest_id)
    if row is None:
        raise HTTPException(404, "That backtest does not exist")
    return row


def thin(points: list, limit: int) -> list:
    """Even sampling that always keeps the last point. Metrics are computed on the full curve."""
    if len(points) <= limit:
        return points
    stride = -(-len(points) // limit)
    return points[(len(points) - 1) % stride :: stride]


@router.get("/backtests/{backtest_id}")
def detail(backtest_id: str) -> BacktestOut:
    out = BacktestOut.model_validate(_get(backtest_id))
    out.equity = thin(out.equity, MAX_POINTS) if out.equity else out.equity
    return out


@router.post("/backtests/{backtest_id}/cancel", status_code=204)
def cancel(backtest_id: str) -> None:
    with transaction() as session:
        session.execute(
            update(Backtest)
            .where(Backtest.id == backtest_id, Backtest.status.in_(("queued", "running")))
            .values(status="cancelled", finished_at=now())
        )


@router.get("/backtests/{backtest_id}/{table}.csv")
def export(backtest_id: str, table: str) -> Response:
    row = _get(backtest_id)
    rows = {"equity": row.equity, "trades": row.trades}.get(table)
    if row.status != "succeeded" or rows is None:
        raise HTTPException(404, "Nothing to export")
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    if table == "equity":
        writer.writerow(["time_utc", "strategy_equity_aud", "benchmark_equity_aud"])
        writer.writerows([iso(at), f"{a:.2f}", f"{b:.2f}"] for at, a, b in rows)
    else:
        columns = [
            "side",
            "size",
            "entry_time",
            "entry_price",
            "exit_time",
            "exit_price",
            "exit_reason",
            "gross",
            "costs",
            "net",
        ]
        writer.writerow(columns)
        for t in rows:
            writer.writerow([iso(t[c]) if c.endswith("_time") else t[c] for c in columns])
    name = f"backtest-{backtest_id[:8]}-{table}.csv"
    return Response(
        buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )
