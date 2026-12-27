"""Model providers return text. They receive market facts only: no broker client, no account data."""

import json
import re
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal
from typing import Protocol

from ..clock import now
from ..instruments import CATALOGUE
from ..marketdata.base import Bar, Quote


@dataclass(frozen=True)
class DraftRequest:
    instrument_id: str
    message: str
    quote: Quote
    hourly: list[Bar]


class ModelProvider(Protocol):
    id: str
    name: str
    model_id: str

    def draft(self, request: DraftRequest) -> str: ...


class FixtureModel:
    """Not a language model. Reads buy/sell and a size from the message, or follows a simple trend rule,
    so the draft-and-review flow can be used and tested without a paid key."""

    id = "fixture"
    name = "Fixture model"
    model_id = "fixture-rules-1"

    def draft(self, request: DraftRequest) -> str:
        instrument, quote = CATALOGUE[request.instrument_id], request.quote
        words = request.message.lower()
        closes = [float(b.close) for b in request.hourly]
        fast, slow = sum(closes[-10:]) / 10, sum(closes[-50:]) / 50
        trend = (fast / slow - 1) * 100
        asked = re.search(r"\b(buy|long|sell|short)\b", words)
        if asked:
            side = "buy" if asked[1] in ("buy", "long") else "sell"
            why = f"You asked to {side}."
        elif abs(trend) >= 0.1:
            side = "buy" if trend > 0 else "sell"
            why = "No direction was given, so this follows the hourly trend."
        else:
            return json.dumps(
                {
                    "action": "no_trade",
                    "instrument_id": instrument.id,
                    "data_as_of": quote.as_of.isoformat(),
                    "rationale": f"The 10-hour average is {trend:+.2f}% from the 50-hour average. "
                    "That is inside the 0.1% band this rule treats as no trend.",
                }
            )
        size_match = re.search(r"\b(\d+(?:\.\d+)?)\b", words)
        size = Decimal(size_match[1]) if size_match else instrument.min_size
        span = max(b.high for b in request.hourly[-24:]) - min(b.low for b in request.hourly[-24:])
        distance, sign = span / 2 + instrument.spread, 1 if side == "buy" else -1
        entry = quote.entry(side)
        return json.dumps(
            {
                "action": "propose",
                "instrument_id": instrument.id,
                "side": side,
                "order_type": "market",
                "size": str(size),
                "attached_stop": str(instrument.round_price(entry - sign * distance)),
                "attached_target": str(instrument.round_price(entry + sign * distance * 2)),
                "rationale": f"{why} The 10-hour average is {trend:+.2f}% from the 50-hour average. "
                "The stop is half of the last 24 hours' range away and the target is twice that distance.",
                "data_as_of": quote.as_of.isoformat(),
                "expires_at": (now() + timedelta(minutes=5)).isoformat(),
            }
        )


PROVIDERS: dict[str, ModelProvider] = {p.id: p for p in (FixtureModel(),)}
