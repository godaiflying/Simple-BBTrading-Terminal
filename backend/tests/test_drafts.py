import json
from datetime import timedelta

import pytest
from sqlalchemy import func, select, update

from southerly import state
from southerly.ai.providers import FixtureModel
from southerly.ai.service import create_draft
from southerly.clock import now
from southerly.db import SessionLocal, transaction
from southerly.execution.service import OrderConflict
from southerly.models import Draft, Order


class Canned:
    id = model_id = "canned"
    name = "Canned"

    def __init__(self, **changes):
        self.changes = changes

    def draft(self, request):
        good = {
            "action": "propose", "instrument_id": request.instrument_id, "side": "buy",
            "order_type": "market",
            "size": "1", "rationale": "Because.", "data_as_of": now().isoformat(),
            "expires_at": (now() + timedelta(minutes=5)).isoformat(),
        }  # fmt: skip
        return json.dumps({k: v for k, v in {**good, **self.changes}.items() if v is not None})


class Raw(Canned):
    def __init__(self, text):
        self.text = text

    def draft(self, request):
        return self.text


def ask(provider, message="buy 1"):
    return create_draft(provider, "paper", "SYN:AUX200", message, state.market)


def orders():
    with SessionLocal() as s:
        return s.scalar(select(func.count()).select_from(Order))


def test_a_draft_never_places_an_order():
    draft = ask(FixtureModel(), "buy 1")
    assert (draft.status, draft.decision["side"], draft.decision["size"]) == ("proposed", "buy", "1")
    assert orders() == 0


@pytest.mark.parametrize(
    ("provider", "code"),
    [
        (Raw("Sure! I would buy here."), "schema"),
        (Canned(execute_now=True), "schema"),
        (Canned(size="-1"), "schema"),
        (Canned(expires_at=None), "schema"),
        (Canned(action="cancel_all"), "schema"),
        (Canned(instrument_id="SYN:GOLD"), "instrument_mismatch"),
        (Canned(data_as_of=(now() - timedelta(hours=1)).isoformat()), "stale_data"),
        (Canned(expires_at=(now() + timedelta(days=1)).isoformat()), "expiry"),
        (Canned(order_type="limit"), "terms"),
        (Canned(size="500"), "max_order"),
    ],
)
def test_bad_answers_are_blocked_and_recorded(provider, code):
    draft = ask(provider)
    assert draft.status == "blocked"
    assert code in [v["code"] for v in draft.verdict if not v["ok"]]
    with SessionLocal() as s:
        assert s.get(Draft, draft.id) is not None


def test_no_trade_is_a_normal_answer():
    answer = {"action": "no_trade", "instrument_id": "SYN:AUX200", "rationale": "Quiet.",
              "data_as_of": now().isoformat()}  # fmt: skip
    assert ask(Raw(json.dumps(answer))).status == "no_trade"


def test_accepting_is_single_use_and_rechecked(service, place):
    draft = ask(Canned())
    order = place(draft_id=draft.id)
    assert (order.status, order.draft_id) == ("filled", draft.id)
    with pytest.raises(OrderConflict, match="already accepted"):
        place(draft_id=draft.id)
    assert orders() == 1


def test_expired_or_mismatched_drafts_are_refused(place):
    draft = ask(Canned())
    with pytest.raises(OrderConflict, match="no longer matches"):
        place(side="sell", draft_id=draft.id)
    with transaction() as s:
        s.execute(update(Draft).values(expires_at=now() - timedelta(seconds=1)))
    with pytest.raises(OrderConflict, match="expired"):
        place(draft_id=draft.id)
    assert orders() == 0
