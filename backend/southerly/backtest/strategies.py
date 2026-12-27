"""Built-in strategies and the interface every strategy uses.

`on_bar` runs once per completed bar and sees only bars up to and including that one. It returns the
direction it wants to hold; the engine fills any change at the next bar's open.
"""

import hashlib
import inspect
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

from ..marketdata.base import Bar


@dataclass(frozen=True)
class Param:
    name: str
    label: str
    kind: str  # "int" | "float" | "bool"
    default: float | int | bool
    minimum: float | None = None
    maximum: float | None = None
    help: str = ""


class History:
    """A read-only window that ends at the current bar. Later bars are not reachable through it."""

    def __init__(self, bars: list[Bar]) -> None:
        self.__bars = bars
        self.__end = 0

    def _advance(self, end: int) -> None:
        self.__end = end

    def __len__(self) -> int:
        return self.__end

    def last(self, count: int) -> list[Bar]:
        return self.__bars[max(0, self.__end - count) : self.__end]

    def closes(self, count: int) -> list[float]:
        return [float(b.close) for b in self.last(count)]


@dataclass(frozen=True)
class Signal:
    direction: int  # -1 short, 0 flat, 1 long
    stop: Decimal | None = None
    target: Decimal | None = None


class Strategy(Protocol):
    id: str
    name: str
    summary: str

    @property
    def params(self) -> tuple[Param, ...]: ...

    def on_bar(self, history: History, position: int, params: dict) -> Signal | None:
        """Return None to keep the current position."""
        ...


def _exits(close: Decimal, direction: int, stop_pct: float) -> Decimal | None:
    if not direction or not stop_pct:
        return None
    return close * (1 - direction * Decimal(str(stop_pct)) / 100)


class MovingAverageCross:
    id = "ma_cross"
    name = "Moving average cross"
    summary = "Long while the fast average is above the slow one, otherwise flat or short."
    params = (
        Param("fast", "Fast average (bars)", "int", 20, 2, 200),
        Param("slow", "Slow average (bars)", "int", 60, 3, 400, "Must be longer than the fast average"),
        Param("stop_pct", "Stop distance (%)", "float", 0.0, 0, 50, "0 turns the stop off"),
        Param("allow_short", "Allow short positions", "bool", False),
    )

    def on_bar(self, history: History, position: int, params: dict) -> Signal | None:
        fast, slow = params["fast"], params["slow"]
        closes = history.closes(slow + 1)
        if len(closes) < slow + 1:
            return None
        gap = sum(closes[-fast:]) / fast - sum(closes[-slow:]) / slow
        before = sum(closes[-fast - 1 : -1]) / fast - sum(closes[:-1]) / slow
        if (gap > 0) == (before > 0):
            return None
        direction = 1 if gap > 0 else (-1 if params["allow_short"] else 0)
        close = history.last(1)[0].close
        return Signal(direction, _exits(close, direction, params["stop_pct"]))


class ChannelBreakout:
    id = "channel_breakout"
    name = "Channel breakout"
    summary = "Buys a close above the recent high and exits on a close below a shorter-term low."
    params = (
        Param("entry", "Entry channel (bars)", "int", 40, 2, 400),
        Param("exit", "Exit channel (bars)", "int", 15, 2, 400),
        Param("stop_pct", "Stop distance (%)", "float", 3.0, 0, 50, "0 turns the stop off"),
    )

    def on_bar(self, history: History, position: int, params: dict) -> Signal | None:
        window = history.last(max(params["entry"], params["exit"]) + 1)
        if len(window) <= params["entry"]:
            return None
        close = window[-1].close
        if position == 0 and close > max(b.high for b in window[-params["entry"] - 1 : -1]):
            return Signal(1, _exits(close, 1, params["stop_pct"]))
        if position == 1 and close < min(b.low for b in window[-params["exit"] - 1 : -1]):
            return Signal(0)
        return None


STRATEGIES: dict[str, Strategy] = {s.id: s for s in (MovingAverageCross(), ChannelBreakout())}


def source(strategy: Strategy) -> str:
    return inspect.getsource(type(strategy))


def revision(strategy: Strategy) -> str:
    return hashlib.sha256(source(strategy).encode()).hexdigest()[:12]


def clean_params(strategy: Strategy, given: dict) -> dict:
    """Validated parameters with defaults filled in. Raises ValueError with a user-facing message."""
    unknown = set(given) - {p.name for p in strategy.params}
    if unknown:
        raise ValueError(f"Unknown parameter: {', '.join(sorted(unknown))}")
    out: dict = {}
    for p in strategy.params:
        value = given.get(p.name, p.default)
        if p.kind == "bool":
            if not isinstance(value, bool):
                raise ValueError(f"{p.label} must be on or off")
        else:
            if isinstance(value, bool) or not isinstance(value, int | float) or value != value:
                raise ValueError(f"{p.label} must be a number")
            if p.kind == "int" and value != int(value):
                raise ValueError(f"{p.label} must be a whole number")
            if (p.minimum is not None and value < p.minimum) or (p.maximum is not None and value > p.maximum):
                raise ValueError(f"{p.label} must be between {p.minimum:g} and {p.maximum:g}")
            value = int(value) if p.kind == "int" else float(value)
        out[p.name] = value
    if strategy.id == MovingAverageCross.id and out["fast"] >= out["slow"]:
        raise ValueError("The fast average must be shorter than the slow average")
    return out
