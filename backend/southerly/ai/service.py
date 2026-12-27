"""Turns a model's answer into a reviewable draft. A draft never reaches the broker by itself: the user
submits it through the normal ticket, where every check runs again."""

from datetime import timedelta

from pydantic import ValidationError
from sqlalchemy.orm import Session

from ..audit import record
from ..clock import now
from ..config import settings
from ..db import transaction
from ..execution.orders import OrderTerms
from ..execution.risk import evaluate
from ..marketdata.base import MarketData
from ..models import Draft
from .providers import DraftRequest, ModelProvider
from .schema import MAX_LIFETIME_S, PROMPT_VERSION, NoTrade, Propose, decision_adapter


def create_draft(
    provider: ModelProvider, account_id: str, instrument_id: str, message: str, market: MarketData
) -> Draft:
    quote = market.quote(instrument_id)
    end = int(quote.as_of.timestamp())
    hourly = market.bars(instrument_id, "1h", end - 60 * 3600, end)
    text = provider.draft(DraftRequest(instrument_id, message, quote, hourly))

    draft = Draft(
        account_id=account_id,
        instrument_id=instrument_id,
        provider=provider.id,
        model_id=provider.model_id,
        prompt_version=PROMPT_VERSION,
        request=message,
        status="blocked",
        verdict=[],
        decision=None,
        data_refs={
            "source": quote.source,
            "quote_as_of": quote.as_of.isoformat(),
            "bid": str(quote.bid),
            "ask": str(quote.ask),
            "hourly_bars": len(hourly),
        },
    )
    with transaction() as session:
        try:
            decision = decision_adapter.validate_json(text)
        except ValidationError as error:
            draft.verdict = [
                _verdict(
                    "schema",
                    f"The model's answer did not match the required format ({error.error_count()} problems)",
                )
            ]
        else:
            draft.decision = decision.model_dump(mode="json")
            draft.verdict = _review(decision, instrument_id)
            if isinstance(decision, NoTrade):
                draft.status = "no_trade" if not draft.verdict else "blocked"
            elif not draft.verdict:
                draft.expires_at = decision.expires_at
                draft.verdict, draft.status = _judge(session, account_id, decision, market)
        session.add(draft)
        session.flush()
        record(
            session,
            f"model:{provider.model_id}",
            f"draft.{draft.status}",
            draft_id=draft.id,
            prompt_version=PROMPT_VERSION,
            verdict=draft.verdict,
        )
    return draft


def _verdict(code: str, message: str) -> dict:
    return {"code": code, "ok": False, "message": message}


def _review(decision: NoTrade | Propose, instrument_id: str) -> list[dict]:
    problems = []
    at = now()
    if decision.instrument_id != instrument_id:
        problems.append(_verdict("instrument_mismatch", "The model answered about a different instrument"))
    age = (at - decision.data_as_of).total_seconds()
    if not -5 <= age <= settings.max_quote_age_s:
        problems.append(_verdict("stale_data", "The model's data time is not current"))
    if isinstance(decision, Propose) and not at < decision.expires_at <= at + timedelta(
        seconds=MAX_LIFETIME_S
    ):
        problems.append(_verdict("expiry", "The proposal's expiry must be within the next 15 minutes"))
    return problems


def _judge(
    session: Session, account_id: str, decision: Propose, market: MarketData
) -> tuple[list[dict], str]:
    try:
        terms = OrderTerms.model_validate(decision.model_dump(include=set(OrderTerms.model_fields)))
    except ValidationError as error:
        return [_verdict("terms", error.errors()[0]["msg"])], "blocked"
    result = evaluate(session, account_id, terms, market)
    checks = [{"code": c.code, "ok": c.ok, "message": c.message} for c in result.checks]
    return checks, "blocked" if result.failures else "proposed"
