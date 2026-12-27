from datetime import datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select, text

from .. import state
from ..ai.providers import PROVIDERS, DraftRequest
from ..audit import record
from ..clock import SYDNEY, now
from ..config import settings
from ..db import SessionLocal, transaction
from ..instruments import CATALOGUE
from ..marketdata.reference import REFERENCE
from ..models import Account
from .reference import read_quote, reference

router = APIRouter(tags=["system"])


@router.get("/health")
def health() -> dict:
    with SessionLocal() as session:
        session.execute(text("select 1"))
    return {"ok": True}


@router.get("/status")
def status() -> dict:
    at = now()
    with SessionLocal() as session:
        beat = state.get(session, state.HEARTBEAT_KEY)
        accounts = [
            {"id": a.id, "name": a.name, "environment": a.environment, "currency": a.currency}
            for a in session.scalars(select(Account).order_by(Account.created_at))
        ]
    since = state.outage_since()
    beat_age = (at - datetime.fromisoformat(beat["at"])).total_seconds() if beat else None
    return {
        "server_time": at.isoformat(),
        "accounts": accounts,
        "worker": {"ok": beat_age is not None and beat_age < 10, "last_seen_s": beat_age},
        "feed": {
            "name": "Synthetic fixture",
            "ok": since is None,
            "outage_since": since and since.isoformat(),
            "max_age_s": settings.max_quote_age_s,
        },
    }


def _connections() -> list[dict]:
    s = settings
    ig = bool(s.ig_demo_api_key and s.ig_demo_identifier and s.ig_demo_password)

    def later(
        id_: str, name: str, group: str, powers: str, configured: bool, phase: int, variables: str
    ) -> dict:
        state_ = "waiting" if configured else "not_configured"
        note = f"Built in Phase {phase}." + (
            " The settings are filled in but nothing uses them yet." if configured else ""
        )
        return {
            "id": id_,
            "name": name,
            "group": group,
            "powers": powers,
            "state": state_,
            "note": note,
            "variables": variables,
            "testable": False,
        }

    def view_only(id_: str, name: str, powers: str, note: str, variables: str) -> dict:
        on = any(reference.enabled(m) for m in REFERENCE.values() if m.feed == id_)
        return {
            "id": id_,
            "name": name,
            "group": "Market data",
            "powers": powers,
            "state": "ready" if on else "not_configured",
            "note": note if on else "Turned off: its address is blank in the settings.",
            "variables": variables,
            "testable": on,
        }

    fixture = {"state": "ready", "variables": "", "testable": True}
    return [
        {
            "id": "synthetic",
            "name": "Synthetic market",
            "group": "Market data",
            "powers": "Charts, quotes, paper fills and backtests",
            "note": "Fictional prices. Always open.",
            **fixture,
        },
        view_only(
            "coinbase",
            "Coinbase",
            "Live Bitcoin prices. View only",
            "No key needed. Never prices an order.",
            "COINBASE_REST_URL, COINBASE_STREAM_URL",
        ),
        view_only(
            "fred",
            "FRED index closes",
            "Nasdaq and Dow Jones daily closes. View only",
            "No key needed. One close a day, never prices an order.",
            "FRED_CSV_URL",
        ),
        later(
            "openbb", "OpenBB research data", "Market data", "Historical bars and yield curves", False, 2, ""
        ),
        later(
            "fred_series",
            "FRED economic series",
            "Market data",
            "US economic series, through OpenBB",
            bool(s.fred_api_key),
            2,
            "FRED_API_KEY",
        ),
        {
            "id": "paper",
            "name": "Paper simulator",
            "group": "Broker",
            "powers": "Orders, positions and cash",
            "note": "Runs on this computer.",
            **fixture,
        },
        later(
            "ig_demo",
            "IG Australia demo",
            "Broker",
            "Demo quotes, orders and positions",
            ig,
            2,
            "IG_DEMO_API_KEY, IG_DEMO_IDENTIFIER, IG_DEMO_PASSWORD, IG_DEMO_ACCOUNT_ID",
        ),
        {
            **later("ig_live", "IG Australia live", "Broker", "Live dealing", False, 5, "IG_LIVE_*"),
            "note": "Off. This version has no code that can send a live order.",
        },
        {
            "id": "fixture",
            "name": "Fixture model",
            "group": "Models",
            "powers": "Example order drafts",
            "note": "Fixed rules, not a language model.",
            **fixture,
        },
        later(
            "anthropic",
            "Claude",
            "Models",
            "Research answers and order drafts",
            bool(s.anthropic_api_key),
            3,
            "ANTHROPIC_API_KEY, ANTHROPIC_MODEL",
        ),
        later(
            "openai",
            "OpenAI",
            "Models",
            "Research answers and order drafts",
            bool(s.openai_api_key),
            3,
            "OPENAI_API_KEY, OPENAI_MODEL",
        ),
        later(
            "gemini",
            "Gemini",
            "Models",
            "Research answers and order drafts",
            bool(s.gemini_api_key),
            3,
            "GEMINI_API_KEY, GEMINI_MODEL",
        ),
        later(
            "ollama",
            "Ollama",
            "Models",
            "Local models",
            bool(s.ollama_base_url),
            3,
            "OLLAMA_BASE_URL, OLLAMA_MODEL",
        ),
        later(
            "compatible",
            "Other compatible model",
            "Models",
            "Any OpenAI-compatible server",
            bool(s.compatible_base_url),
            3,
            "COMPATIBLE_BASE_URL, COMPATIBLE_API_KEY, COMPATIBLE_MODEL",
        ),
    ]


@router.get("/connections")
def connections() -> list[dict]:
    return _connections()


@router.post("/connections/{connection_id}/test")
def test_connection(connection_id: str) -> dict:
    """Read-only checks. None of these can place an order."""
    if connection_id == "synthetic":
        quotes = [state.market.quote(i) for i in CATALOGUE]
        age = max(q.age(now()) for q in quotes)
        ok = age <= settings.max_quote_age_s
        return {"ok": ok, "message": f"{len(quotes)} instruments, oldest quote {age:.0f}s"}
    if connection_id == "paper":
        with SessionLocal() as session:
            count = len(list(session.scalars(select(Account.id).where(Account.environment == "paper"))))
            beat = state.get(session, state.HEARTBEAT_KEY)
        alive = beat is not None and (now() - datetime.fromisoformat(beat["at"])).total_seconds() < 10
        return {
            "ok": count > 0 and alive,
            "message": f"{count} paper account, order matching is {'running' if alive else 'not running'}",
        }
    views = [m for m in REFERENCE.values() if m.feed == connection_id]
    if views:
        answers = [read_quote(reference, m) for m in views]
        good = [a for a in answers if a.state in ("live", "end_of_day")]
        problem = next((a.message or "The last price is old" for a in answers if a not in good), None)
        if problem:
            return {"ok": False, "message": problem}
        oldest = min(a.as_of for a in good if a.as_of)
        if views[0].freshness == "live":
            message = f"Last price at {oldest.astimezone(SYDNEY):%-d %b %Y %H:%M} Sydney time"
        else:
            message = f"{len(good)} up to date, oldest close {oldest:%-d %b %Y}"
        return {"ok": True, "message": message}
    if connection_id in PROVIDERS:
        first = next(iter(CATALOGUE))
        quote = state.market.quote(first)
        end = int(quote.as_of.timestamp())
        bars = state.market.bars(first, "1h", end - 60 * 3600, end)
        answer = PROVIDERS[connection_id].draft(DraftRequest(first, "", quote, bars))
        return {"ok": bool(answer), "message": "Answered a test question"}
    raise HTTPException(422, "This connection cannot be tested yet")


class OutageBody(BaseModel):
    active: bool


@router.put("/simulated-outage")
def simulated_outage(body: OutageBody) -> dict:
    """Freezes the fixture feed so stale-price behaviour can be seen on demand."""
    with transaction() as session:
        current = state.get(session, state.OUTAGE_KEY)
        since = (current or {}).get("since")
        value = (since or now().isoformat()) if body.active else None
        state.put(session, state.OUTAGE_KEY, {"since": value})
        record(session, "user", "feed.outage_started" if body.active else "feed.outage_ended")
    state.outage_since.clear()
    return {"active": body.active}
