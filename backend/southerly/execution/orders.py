"""Order terms and the order state machine. Status only ever changes through `transition`."""

import hashlib
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from ..audit import record
from ..models import Order

Side = Literal["buy", "sell"]
OrderType = Literal["market", "limit", "stop"]
OPEN = ("received", "submitted", "working")

# received  : intent persisted, nothing sent
# submitted : sent to the broker, outcome not yet known
# working   : broker accepted and is holding the order
_ALLOWED: dict[str, set[str]] = {
    "received": {"submitted", "rejected"},
    "submitted": {"working", "filled", "rejected"},
    "working": {"filled", "cancelled", "rejected"},
}

Amount = Field(gt=0, max_digits=20, decimal_places=8)


class OrderTerms(BaseModel):
    """What the user, a draft or a rule is asking for."""

    model_config = ConfigDict(extra="forbid")

    instrument_id: str
    side: Side
    order_type: OrderType = "market"
    size: Decimal = Amount
    price: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    attached_stop: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    attached_target: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    reduce_only: bool = False

    @model_validator(mode="after")
    def _price_matches_type(self) -> "OrderTerms":
        if (self.order_type == "market") != (self.price is None):
            raise ValueError("Limit and stop orders need a price; market orders must not have one")
        if self.reduce_only and (self.attached_stop or self.attached_target):
            raise ValueError("A closing order cannot carry its own stop or target")
        return self

    def fingerprint(self) -> str:
        def norm(value: object) -> str:
            return format(value.normalize(), "f") if isinstance(value, Decimal) else str(value)

        return hashlib.sha256("|".join(norm(v) for _, v in self).encode()).hexdigest()


def terms_of(order: Order) -> OrderTerms:
    return OrderTerms.model_validate({name: getattr(order, name) for name in OrderTerms.model_fields})


def signed(side: str, size: Decimal) -> Decimal:
    return size if side == "buy" else -size


def transition(
    session: Session,
    order: Order,
    status: str,
    actor: str,
    *,
    code: str | None = None,
    reason: str | None = None,
    **detail: object,
) -> None:
    if status not in _ALLOWED.get(order.status, set()):
        raise RuntimeError(f"Illegal order transition {order.status} -> {status} for {order.id}")
    previous, order.status = order.status, status
    if code or reason:
        order.reason_code, order.reason = code, reason
    record(
        session,
        actor,
        f"order.{status}",
        order_id=order.id,
        draft_id=order.draft_id,
        previous=previous,
        **({"code": code, "reason": reason} if code else {}),
        **detail,
    )
