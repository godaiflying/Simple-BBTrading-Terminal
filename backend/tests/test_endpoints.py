"""Every endpoint: what it answers when it works, and how it refuses."""

import csv
import io

import pytest

from southerly import state
from southerly.backtest.service import run_next
from southerly.db import SessionLocal, transaction
from southerly.models import Account, Backtest, new_id
from southerly.worker import tick

PAPER = "/api/accounts/paper"
AUX = {"instrument_id": "SYN:AUX200", "side": "buy", "size": "1"}
RUN = {"strategy_id": "channel_breakout", "instrument_id": "SYN:AUX200", "timeframe": "1D",
       "start": "2025-01-01", "end": "2025-12-31", "size": "1"}  # fmt: skip


def order(api, client_id=None, **terms):
    body = {"client_order_id": client_id or new_id(), "terms": {**AUX, **terms}}
    return api.post(f"{PAPER}/orders", json=body)


def far_limit(api, **terms):
    """A buy limit well below the market, so it waits."""
    return order(api, order_type="limit", price="5000", **terms).json()


def position(api):
    return api.get(PAPER).json()["positions"][0]


def refused(response, status, text):
    assert response.status_code == status, response.text
    assert text in str(response.json()["detail"])


@pytest.fixture
def ig_account():
    """An account this version must refuse to trade."""
    with transaction() as s:
        s.add(Account(id="ig", environment="ig_demo", name="IG", currency="AUD"))
    yield "/api/accounts/ig"
    with transaction() as s:
        s.delete(s.get_one(Account, "ig"))


# System


def test_health(api):
    assert api.get("/api/health").json() == {"ok": True}


def test_status_before_and_after_the_worker_runs(api, service, market):
    before = api.get("/api/status").json()
    assert before["worker"] == {"ok": False, "last_seen_s": None}
    assert before["feed"]["ok"] and before["feed"]["outage_since"] is None
    tick(service, market)
    after = api.get("/api/status").json()["worker"]
    assert after["ok"] and after["last_seen_s"] < 10


def test_connections_and_their_tests(api, service, market):
    names = {c["id"]: c for c in api.get("/api/connections").json()}
    assert not names["ig_live"]["testable"] and "no code" in names["ig_live"]["note"]
    stopped = api.post("/api/connections/paper/test").json()
    assert stopped == {"ok": False, "message": "1 paper account, order matching is not running"}
    tick(service, market)
    assert api.post("/api/connections/paper/test").json()["ok"]
    assert "oldest quote" in api.post("/api/connections/synthetic/test").json()["message"]
    assert api.post("/api/connections/fixture/test").json()["ok"]
    refused(api.post("/api/connections/ig_demo/test"), 422, "cannot be tested yet")


def test_an_outage_keeps_its_first_start_time(api):
    assert api.put("/api/simulated-outage", json={"active": True}).json() == {"active": True}
    first = api.get("/api/status").json()["feed"]
    assert not first["ok"]
    api.put("/api/simulated-outage", json={"active": True})
    assert api.get("/api/status").json()["feed"]["outage_since"] == first["outage_since"]
    api.put("/api/simulated-outage", json={"active": False})
    assert api.get("/api/status").json()["feed"]["ok"]


# Market


def test_instruments(api):
    assert len(api.get("/api/instruments").json()) > 5
    found = api.get("/api/instruments?q=gold").json()
    assert [(i["id"], i["decimals"]) for i in found] == [("SYN:GOLD", 2)]


def test_quotes(api):
    quotes = api.get("/api/quotes?ids=SYN:GOLD,,SYN:AUX200,SYN:GOLD").json()
    assert [q["instrument_id"] for q in quotes] == ["SYN:GOLD", "SYN:AUX200"]
    assert float(quotes[0]["bid"]) < float(quotes[0]["ask"])
    refused(api.get("/api/quotes?ids=BHP.AX"), 404, "Unknown instrument BHP.AX")
    assert api.get("/api/quotes").status_code == 422


def test_bars(api):
    end = 1_767_225_600
    body = api.get(f"/api/bars?id=SYN:AUX200&tf=1h&limit=3&before={end}").json()
    assert [b[0] for b in body["bars"]] == [end - 3 * 3600, end - 2 * 3600, end - 3600]
    assert len(api.get("/api/bars?id=SYN:AUX200").json()["bars"]) >= 500
    refused(api.get("/api/bars?id=SYN:AUX200&tf=2h"), 422, "Timeframe must be one of")
    refused(api.get("/api/bars?id=NOPE"), 404, "Unknown instrument")
    assert api.get("/api/bars?id=SYN:AUX200&limit=0").status_code == 422


def test_watchlists(api):
    before = api.get("/api/watchlists").json()
    made = api.post("/api/watchlists", json={"name": "Metals", "instruments": ["SYN:GOLD", "SYN:GOLD"]})
    assert (made.status_code, made.json()["instruments"]) == (201, ["SYN:GOLD"])
    url = f"/api/watchlists/{made.json()['id']}"
    changed = api.put(url, json={"name": "Mixed", "instruments": ["SYN:AUX200"]}).json()
    assert (changed["name"], changed["instruments"]) == ("Mixed", ["SYN:AUX200"])
    assert api.get("/api/watchlists").json() == [*before, changed]
    refused(api.put(url, json={"name": "x", "instruments": ["NOPE"]}), 404, "Unknown instrument")
    assert api.get("/api/watchlists").json()[-1] == changed
    assert api.post("/api/watchlists", json={"name": "", "instruments": []}).status_code == 422
    assert [api.delete(url).status_code for _ in range(2)] == [204, 204]  # repeat is harmless
    refused(api.put(url, json={"name": "x", "instruments": []}), 404, "no longer exists")
    assert api.get("/api/watchlists").json() == before


def test_layout_refuses_what_it_cannot_show(api):
    layout = api.get("/api/layout").json()
    refused(api.put("/api/layout", json={**layout, "timeframe": "7m"}), 422, "Unknown timeframe")
    refused(api.put("/api/layout", json={**layout, "instrument_id": "NOPE"}), 404, "Unknown instrument")
    assert api.get("/api/layout").json() == layout


# Trading


@pytest.mark.parametrize("path", ["", "/risk-limits", "/activity", "/activity.csv"])
def test_unknown_and_broker_accounts_are_refused(api, ig_account, path):
    refused(api.get(f"/api/accounts/nobody{path}"), 404, "Unknown account")
    refused(api.get(f"{ig_account}{path}"), 403, "Only the paper account")


def test_no_order_reaches_a_broker_account(api, ig_account):
    body = {"client_order_id": new_id(), "terms": AUX}
    refused(api.post(f"{ig_account}/orders", json=body), 403, "Only the paper account")
    refused(api.post(f"{ig_account}/orders/preview", json=AUX), 403, "Only the paper account")
    assert api.get(f"{ig_account}/orders").json() == []


def test_preview_changes_nothing(api):
    good = api.post(f"{PAPER}/orders/preview", json=AUX).json()
    assert good["ok"] and float(good["estimate"]["notional"]) > 0
    bad = api.post(f"{PAPER}/orders/preview", json={**AUX, "size": "500"}).json()
    assert not bad["ok"] and "max_order" in [c["code"] for c in bad["checks"] if not c["ok"]]
    refused(api.post(f"{PAPER}/orders/preview", json={**AUX, "instrument_id": "NOPE"}), 404, "Unknown")
    assert api.post(f"{PAPER}/orders/preview", json={**AUX, "size": "-1"}).status_code == 422
    assert api.get(f"{PAPER}/orders").json() == []


def test_submitting_twice_gives_one_order(api):
    first, again = (order(api, "ticket-0001").json() for _ in range(2))
    assert first["id"] == again["id"]
    refused(order(api, "ticket-0001", size="2"), 409, "already used with different terms")
    assert len(api.get(f"{PAPER}/fills").json()) == 1
    assert order(api, "short").status_code == 422
    assert order(api, execute="now").status_code == 422


def test_orders_and_fills_can_be_narrowed(api):
    order(api)
    order(api, instrument_id="SYN:GOLD", size="0.1")
    waiting = far_limit(api)
    assert len(api.get(f"{PAPER}/orders").json()) == 3
    assert [o["id"] for o in api.get(f"{PAPER}/orders?open_only=true").json()] == [waiting["id"]]
    assert len(api.get(f"{PAPER}/orders?limit=1").json()) == 1
    gold = api.get(f"{PAPER}/fills?instrument_id=SYN:GOLD").json()
    assert [f["instrument_id"] for f in gold] == ["SYN:GOLD"]


def test_amend_and_cancel(api):
    url = f"{PAPER}/orders/{far_limit(api)['id']}"
    changed = api.put(url, json={"size": "2", "price": "5100", "attached_stop": "4900"}).json()
    assert (changed["size"], changed["price"], changed["attached_stop"]) == ("2", "5100", "4900")
    refused(api.put(url, json={"size": "500", "price": "5100"}), 409, "over the")
    assert api.post(f"{url}/cancel").json()["status"] == "cancelled"
    refused(api.put(url, json={"size": "1", "price": "5100"}), 409, "this one is cancelled")
    missing = f"{PAPER}/orders/{new_id()}"
    refused(api.post(f"{missing}/cancel"), 409, "does not exist on this account")


def test_exits_and_close(api):
    order(api)
    held = position(api)
    url = f"{PAPER}/positions/{held['id']}"
    assert api.put(f"{url}/exits", json={"stop": "5000", "target": "20000"}).status_code == 204
    assert (position(api)["stop"], position(api)["target"]) == ("5000", "20000")
    refused(api.put(f"{url}/exits", json={"stop": "20000"}), 409, "The stop must be below")
    refused(api.put(f"{url}/exits", json={"stop": "5000.01"}), 409, "in steps of")
    assert api.put(f"{url}/exits", json={}).status_code == 204
    assert position(api)["stop"] is None
    body = {"client_order_id": new_id(), "size": "1"}
    assert api.post(f"{url}/close", json=body).json()["status"] == "filled"
    refused(api.put(f"{url}/exits", json={}), 409, "not open on this account")
    nowhere = f"{PAPER}/positions/{new_id()}/close"
    refused(api.post(nowhere, json={**body, "client_order_id": new_id()}), 409, "does not exist")


def test_limits_are_validated_and_recorded(api):
    url = f"{PAPER}/risk-limits"
    limits = api.get(url).json()
    refused(api.put(url, json={**limits, "permitted_instruments": ["NOPE"]}), 404, "Unknown instrument")
    same = {**limits, "trading_start": "09:00", "trading_end": "09:00"}
    refused(api.put(url, json=same), 422, "different end time")
    assert api.put(url, json={**limits, "max_daily_loss": "0"}).status_code == 422
    assert api.get(url).json() == limits
    api.put(url, json={**limits, "max_daily_loss": "500"})
    event = api.get(f"{PAPER}/activity").json()[0]
    assert event["kind"] == "risk_limits.changed"
    assert (event["detail"]["before"]["max_daily_loss"], event["detail"]["after"]["max_daily_loss"]) == (
        "2000",
        "500",
    )


def test_activity_for_one_order_and_as_a_file(api):
    mine = order(api).json()["id"]
    order(api)
    kinds = [e["kind"] for e in api.get(f"{PAPER}/activity?order_id={mine}").json()]
    assert kinds == ["order.filled", "order.submitted", "order.received"]
    download = api.get(f"{PAPER}/activity.csv")
    assert "attachment" in download.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(download.text)))
    assert len(rows) == 6
    assert {r["order_id"] for r in rows} >= {mine}


def test_a_dead_feed_is_a_503(api, monkeypatch, market):
    order(api)  # a held position needs a price to be valued
    market.down = True
    monkeypatch.setattr(state, "market", market)
    refused(api.get("/api/quotes?ids=SYN:AUX200"), 503, "Feed is down")
    refused(api.get(PAPER), 503, "Feed is down")


# Research


def test_alerts(api):
    ask = float(api.get("/api/quotes?ids=SYN:AUX200").json()[0]["ask"])
    body = {"instrument_id": "SYN:AUX200", "condition": "above", "level": str(round(ask + 500))}
    made = api.post("/api/alerts", json=body).json()
    assert api.get("/api/alerts").json() == [made]
    assert api.post(f"/api/alerts/{made['id']}/acknowledge").status_code == 204
    assert api.get("/api/alerts").json()[0]["acknowledged"]
    refused(api.post("/api/alerts", json={**body, "level": "9000.05"}), 422, "in steps of 0.1")
    refused(api.post("/api/alerts", json={**body, "level": "1"}), 422, "already above 1")
    refused(api.post("/api/alerts", json={**body, "instrument_id": "NOPE"}), 404, "Unknown instrument")
    assert api.post("/api/alerts", json={**body, "extra": 1}).status_code == 422
    for _ in range(2):  # both are harmless when repeated
        assert api.delete(f"/api/alerts/{made['id']}").status_code == 204
        assert api.post(f"/api/alerts/{made['id']}/acknowledge").status_code == 204
    assert api.get("/api/alerts").json() == []


def test_drafts(api):
    body = {"account_id": "paper", "instrument_id": "SYN:AUX200", "message": "sell 2"}
    made = api.post("/api/drafts", json=body)
    assert (made.status_code, made.json()["status"], made.json()["decision"]["side"]) == (
        201,
        "proposed",
        "sell",
    )
    draft_id = made.json()["id"]
    assert [d["id"] for d in api.get("/api/drafts?limit=1").json()] == [draft_id]
    for _ in range(2):
        assert api.post(f"/api/drafts/{draft_id}/dismiss").status_code == 204
    assert api.get("/api/drafts").json()[0]["status"] == "dismissed"
    kinds = [e["kind"] for e in api.get(f"{PAPER}/activity").json()]
    assert kinds.count("draft.dismissed") == 1
    refused(api.post("/api/drafts", json={**body, "provider": "claude"}), 422, "not connected")
    refused(api.post("/api/drafts", json={**body, "account_id": "nobody"}), 404, "Unknown account")
    refused(api.post("/api/drafts", json={**body, "instrument_id": "NOPE"}), 404, "Unknown instrument")


def test_an_old_draft_reads_as_expired_and_cannot_be_used(api):
    from datetime import timedelta

    from sqlalchemy import update

    from southerly.clock import now
    from southerly.models import Draft

    body = {"account_id": "paper", "instrument_id": "SYN:AUX200", "message": "buy 1"}
    draft_id = api.post("/api/drafts", json=body).json()["id"]
    with transaction() as s:
        s.execute(update(Draft).values(expires_at=now() - timedelta(seconds=1)))
    assert api.get("/api/drafts").json()[0]["status"] == "expired"
    use = {"client_order_id": new_id(), "terms": AUX, "draft_id": draft_id}
    refused(api.post(f"{PAPER}/orders", json=use), 409, "expired")
    refused(api.post(f"{PAPER}/orders", json={**use, "draft_id": new_id()}), 409, "does not exist")


# Strategy Lab


def test_strategies(api):
    listed = {s["id"]: s for s in api.get("/api/strategies").json()}
    assert set(listed) == {"ma_cross", "channel_breakout"}
    assert "def on_bar" in listed["ma_cross"]["source"]
    assert [p["name"] for p in listed["channel_breakout"]["params"]] == ["entry", "exit", "stop_pct"]


def test_backtest_results_and_downloads(api):
    queued = api.post("/api/backtests", json=RUN)
    assert (queued.status_code, queued.json()["status"]) == (202, "queued")
    url = f"/api/backtests/{queued.json()['id']}"
    refused(api.get(f"{url}/trades.csv"), 404, "Nothing to export")
    assert run_next(state.market)
    detail = api.get(url).json()
    rows = list(csv.DictReader(io.StringIO(api.get(f"{url}/trades.csv").text)))
    assert len(rows) == len(detail["trades"]) > 0
    assert rows[0]["net"] == detail["trades"][0]["net"]
    assert rows[0]["entry_time"].startswith("2025-")
    assert api.get(f"{url}/equity.csv").text.startswith("time_utc,")
    refused(api.get(f"{url}/orders.csv"), 404, "Nothing to export")
    assert [b["id"] for b in api.get("/api/backtests?limit=1").json()] == [queued.json()["id"]]
    api.post(f"{url}/cancel")
    assert api.get(url).json()["status"] == "succeeded"  # too late to cancel


def test_a_queued_backtest_can_be_cancelled(api):
    url = f"/api/backtests/{api.post('/api/backtests', json=RUN).json()['id']}"
    assert api.post(f"{url}/cancel").status_code == 204
    assert api.get(url).json()["status"] == "cancelled"
    assert not run_next(state.market)
    refused(api.get(f"/api/backtests/{new_id()}"), 404, "does not exist")
    refused(api.post("/api/backtests", json={**RUN, "strategy_id": "nope"}), 422, "Unknown strategy")


def test_a_run_whose_strategy_changed_fails_and_says_so(api):
    made = api.post("/api/backtests", json=RUN).json()["id"]
    with transaction() as s:
        s.get_one(Backtest, made).strategy_revision = "older"
    assert run_next(state.market)
    with SessionLocal() as s:
        assert "changed after this run was queued" in s.get_one(Backtest, made).error
