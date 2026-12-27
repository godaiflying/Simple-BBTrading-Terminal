"""The only shape a model may answer in. Anything else is blocked and recorded."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, TypeAdapter

PROMPT_VERSION = "draft-1"
MAX_LIFETIME_S = 15 * 60


class _Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instrument_id: str
    rationale: str = Field(min_length=1, max_length=2000)
    data_as_of: AwareDatetime


class NoTrade(_Decision):
    action: Literal["no_trade"]


class Propose(_Decision):
    action: Literal["propose"]
    side: Literal["buy", "sell"]
    order_type: Literal["market", "limit", "stop"]
    size: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    price: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    attached_stop: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    attached_target: Decimal | None = Field(default=None, gt=0, max_digits=20, decimal_places=8)
    expires_at: AwareDatetime


Decision = Annotated[NoTrade | Propose, Field(discriminator="action")]
decision_adapter: TypeAdapter[NoTrade | Propose] = TypeAdapter(Decision)
