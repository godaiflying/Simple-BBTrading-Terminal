"""Bar-by-bar backtest with a fixed, deterministic fill policy.

- A signal is computed on a completed bar and filled at the next bar's open. Never on the same bar.
- Bars are mid prices. Every fill pays half the spread plus slippage, against the trader.
- Attached stops and targets are checked inside each bar from the fill bar onward. If the bar opens
  beyond the level, the fill is at the open. If both levels sit inside one bar, the stop is assumed first.
- Financing is charged on notional for each UTC midnight a position is held through.
- P&L converts to AUD at the rate when it is realised, or at the bar's close for open positions.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal

from ..instruments import Instrument
from ..marketdata.base import Bar
from .strategies import History, Signal, Strategy

ENGINE_VERSION = "1"
ZERO = Decimal(0)
_YEAR_S = 365.25 * 86400


@dataclass(frozen=True)
class Costs:
    slippage_bps: Decimal = Decimal(1)
    # Annual rate charged on the notional of an open position, long or short.
    financing_rate: Decimal = Decimal("0.07")


@dataclass
class Trade:
    side: str
    size: str
    entry_time: int
    entry_price: Decimal
    entry_costs: Decimal
    exit_time: int = 0
    exit_price: Decimal = ZERO
    exit_reason: str = ""
    gross: Decimal = ZERO
    costs: Decimal = ZERO
    net: Decimal = ZERO


@dataclass
class Result:
    equity: list[tuple[int, float, float]] = field(default_factory=list)  # time, strategy, benchmark
    trades: list[Trade] = field(default_factory=list)
    metrics: dict = field(default_factory=dict)


class Cancelled(Exception):
    pass


class _Book:
    """One instrument, one position, AUD cash."""

    def __init__(self, instrument: Instrument, size: Decimal, cash: Decimal, costs: Costs, fx: Callable):
        self.instrument, self.size, self.cash, self.costs, self.fx = instrument, size, cash, costs, fx
        self.direction = 0
        self.stop: Decimal | None = None
        self.target: Decimal | None = None
        self.trade: Trade | None = None
        self.trades: list[Trade] = []
        self.paid = {"spread": ZERO, "slippage": ZERO, "commission": ZERO, "financing": ZERO}
        self.turnover = ZERO

    def _execute(self, mid: Decimal, side: int, at: int) -> tuple[Decimal, Decimal]:
        """Returns (fill price, commission in AUD) and records the cost breakdown."""
        half, slip = self.instrument.spread / 2, mid * self.costs.slippage_bps / 10000
        price = mid + side * (half + slip)
        units, fx = self.size * self.instrument.contract_size, self.fx(at)
        commission = self.instrument.commission(units * price) * fx
        self.paid["spread"] += half * units * fx
        self.paid["slippage"] += slip * units * fx
        self.paid["commission"] += commission
        self.turnover += units * price * fx
        self.cash -= commission
        return price, commission

    def open(self, mid: Decimal, signal: Signal, at: int) -> None:
        price, commission = self._execute(mid, signal.direction, at)
        self.direction, self.stop, self.target = signal.direction, signal.stop, signal.target
        self.trade = Trade("buy" if signal.direction > 0 else "sell", str(self.size), at, price, commission)

    def close(self, mid: Decimal, at: int, reason: str) -> None:
        trade = self.trade
        assert trade is not None
        price, commission = self._execute(mid, -self.direction, at)
        units = self.size * self.instrument.contract_size
        gross = (price - trade.entry_price) * self.direction * units * self.fx(at)
        self.cash += gross
        trade.exit_time, trade.exit_price, trade.exit_reason = at, price, reason
        trade.costs = trade.entry_costs + commission
        trade.gross, trade.net = gross, gross - trade.costs
        self.trades.append(trade)
        self.direction, self.stop, self.target, self.trade = 0, None, None, None

    def finance(self, mid: Decimal, days: int, at: int) -> None:
        assert self.trade is not None
        units = self.size * self.instrument.contract_size
        charge = units * mid * self.fx(at) * self.costs.financing_rate / 365 * days
        self.cash -= charge
        self.trade.entry_costs += charge
        self.paid["financing"] += charge

    def equity(self, mid: Decimal, at: int) -> Decimal:
        if not self.direction:
            return self.cash
        assert self.trade is not None
        exit_price = mid - self.direction * self.instrument.spread / 2
        units = self.size * self.instrument.contract_size
        return self.cash + (exit_price - self.trade.entry_price) * self.direction * units * self.fx(at)

    def check_exits(self, bar: Bar) -> None:
        for level, reason, adverse in ((self.stop, "stop", True), (self.target, "target", False)):
            if level is None or not self.direction:
                continue
            below = (self.direction > 0) == adverse
            if (bar.low <= level) if below else (bar.high >= level):
                gapped = bar.open <= level if below else bar.open >= level
                self.close(bar.open if gapped else level, bar.time, reason)


def run(
    strategy: Strategy,
    params: dict,
    bars: list[Bar],
    step: int,
    instrument: Instrument,
    size: Decimal,
    starting_cash: Decimal,
    costs: Costs,
    fx: Callable[[int], Decimal],
    cancelled: Callable[[], bool] = lambda: False,
) -> Result:
    if len(bars) < 3:
        raise ValueError("Not enough bars in this date range")
    book = _Book(instrument, size, starting_cash, costs, fx)
    # Benchmark: buy the same size at the first tradable open and hold, paying the same costs.
    hold = _Book(instrument, size, starting_cash, costs, fx)
    history = History(bars)
    result = Result()
    pending: Signal | None = None
    held_bars = 0
    stopped_out = False

    for i, bar in enumerate(bars):
        if i % 500 == 0 and cancelled():
            raise Cancelled
        if i:
            midnights = bar.time // 86400 - bars[i - 1].time // 86400
            for b in (book, hold):
                if b.direction and midnights:
                    b.finance(bar.open, midnights, bar.time)
        if i == 1:
            hold.open(bar.open, Signal(1), bar.time)
        if pending is not None:
            if pending.direction != book.direction:
                if book.direction:
                    book.close(bar.open, bar.time, "signal")
                if pending.direction:
                    book.open(bar.open, pending, bar.time)
            pending = None
        book.check_exits(bar)
        held_bars += bool(book.direction)

        end = bar.time + step
        equity = book.equity(bar.close, end)
        result.equity.append((end, float(equity), float(hold.equity(bar.close, end))))
        if equity <= 0:
            stopped_out = True
            break
        history._advance(i + 1)
        pending = strategy.on_bar(history, book.direction, params)

    if book.direction:
        last = bars[len(result.equity) - 1]
        book.close(last.close, last.time + step, "end of data")
        result.equity[-1] = (last.time + step, float(book.cash), result.equity[-1][2])
    result.trades = book.trades
    result.metrics = _metrics(result, book, float(starting_cash), held_bars, stopped_out)
    return result


def max_drawdown(values: list[float]) -> float:
    """Largest peak-to-trough fall as a positive fraction."""
    peak, worst = -math.inf, 0.0
    for v in values:
        peak = max(peak, v)
        worst = max(worst, (peak - v) / peak if peak > 0 else 0.0)
    return worst


def _metrics(result: Result, book: _Book, start: float, held: int, stopped_out: bool) -> dict:
    curve = [start] + [e for _, e, _ in result.equity]
    bench = [start] + [b for _, _, b in result.equity]
    span_years = (result.equity[-1][0] - result.equity[0][0]) / _YEAR_S
    total = curve[-1] / start - 1

    # One value per UTC day, so bar size does not change the risk statistics.
    daily: dict[int, float] = {}
    for at, equity, _ in result.equity:
        daily[(at - 1) // 86400] = equity
    series = [start, *daily.values()]
    returns = [b / a - 1 for a, b in zip(series, series[1:], strict=False) if a > 0]
    sharpe = None
    if len(returns) >= 60:
        mean = sum(returns) / len(returns)
        sd = math.sqrt(sum((r - mean) ** 2 for r in returns) / (len(returns) - 1))
        sharpe = mean / sd * math.sqrt(len(returns) / span_years) if sd > 0 else None

    wins = [float(t.net) for t in book.trades if t.net > 0]
    losses = [-float(t.net) for t in book.trades if t.net <= 0]
    return {
        "final_equity": curve[-1],
        "total_return": total,
        # Annualising a few weeks is noise, so it is withheld under 90 days.
        "annualised_return": (1 + total) ** (1 / span_years) - 1
        if span_years >= 0.246 and total > -1
        else None,
        "benchmark_return": bench[-1] / start - 1,
        "max_drawdown": max_drawdown(curve),
        "benchmark_max_drawdown": max_drawdown(bench),
        "sharpe": sharpe,
        "trade_count": len(book.trades),
        "win_rate": len(wins) / len(book.trades) if book.trades else None,
        "profit_factor": sum(wins) / sum(losses) if sum(losses) > 0 else None,
        "exposure_time": held / len(result.equity),
        "turnover": float(book.turnover) / start,
        "costs": {k: float(v) for k, v in book.paid.items()},
        "stopped_out": stopped_out,
    }


def iso(at: int) -> str:
    return datetime.fromtimestamp(at, UTC).isoformat()
