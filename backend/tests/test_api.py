from southerly.models import new_id
from southerly.worker import tick

BUY = {"instrument_id": "SYN:AUX200", "side": "buy", "size": "1"}


def submit(api, **terms):
    return api.post(
        "/api/accounts/paper/orders", json={"client_order_id": new_id(), "terms": {**BUY, **terms}}
    )


def test_trade_through_the_api(api):
    preview = api.post("/api/accounts/paper/orders/preview", json=BUY).json()
    assert preview["ok"]
    assert preview["estimate"]["margin"]
    order = submit(api)
    assert (order.status_code, order.json()["status"]) == (201, "filled")
    account = api.get("/api/accounts/paper").json()
    held = account["positions"][0]
    assert held["size"] == "1"
    closed = api.post(f"/api/accounts/paper/positions/{held['id']}/close",
                      json={"client_order_id": new_id(), "size": "1"})  # fmt: skip
    assert closed.json()["status"] == "filled"
    assert api.get("/api/accounts/paper").json()["positions"] == []
    assert len(api.get("/api/accounts/paper/fills").json()) == 2
    assert "order.filled" in api.get("/api/accounts/paper/activity.csv").text


def test_other_sites_cannot_change_anything(api):
    url, body = "/api/accounts/paper/orders", {"client_order_id": new_id(), "terms": BUY}
    for origin in ("https://evil.example", "null", "http://localhost:9999"):
        assert api.post(url, json=body, headers={"Origin": origin}).status_code == 403
    del api.headers["Origin"]
    assert api.post(url, json=body).status_code == 403
    assert api.get("/api/accounts/paper/orders").json() == []


def test_rebound_hostnames_cannot_read(api):
    assert (
        api.get("/api/accounts/paper", headers={"X-Forwarded-Host": "evil.example:3100"}).status_code == 403
    )
    assert api.get("/api/accounts/paper", headers={"X-Forwarded-Host": "localhost:3100"}).status_code == 200


def test_simulated_outage_blocks_orders_and_recovers(api):
    from southerly.db import transaction
    from southerly.state import OUTAGE_KEY, outage_since, put

    with transaction() as s:
        put(s, OUTAGE_KEY, {"since": "2026-01-01T00:00:00+00:00"})
    outage_since.clear()
    assert api.get("/api/quotes?ids=SYN:AUX200").json()[0]["stale"]
    assert submit(api).json()["reason_code"] == "quote_fresh"
    api.put("/api/simulated-outage", json={"active": False})
    assert submit(api).json()["status"] == "filled"


def test_only_paper_accounts_trade(api):
    assert api.get("/api/accounts/ig_live").status_code == 404
    accounts = api.get("/api/status").json()["accounts"]
    assert [a["environment"] for a in accounts] == ["paper"]


def test_no_connection_reveals_a_secret(api, monkeypatch):
    from southerly.config import settings

    monkeypatch.setattr(settings, "anthropic_api_key", "sk-test-secret")
    monkeypatch.setattr(settings, "ig_demo_password", "hunter2")
    text = api.get("/api/connections").text
    assert "sk-test-secret" not in text and "hunter2" not in text
    assert {c["state"] for c in api.get("/api/connections").json()} == {"ready", "waiting", "not_configured"}
    for name in ("synthetic", "fixture"):
        assert api.post(f"/api/connections/{name}/test").json()["ok"]


def test_alerts_trigger_once(api, service, market):
    quote = api.get("/api/quotes?ids=SYN:AUX200").json()[0]
    level = str(round(float(quote["ask"]) + 100))
    made = api.post("/api/alerts", json={"instrument_id": "SYN:AUX200", "condition": "above", "level": level})
    assert made.status_code == 201
    wrong = api.post(
        "/api/alerts", json={"instrument_id": "SYN:AUX200", "condition": "below", "level": level}
    )
    assert wrong.status_code == 422
    from decimal import Decimal

    market.mids["SYN:AUX200"] = Decimal(level)
    tick(service, market)
    tick(service, market)
    fired = api.get("/api/alerts").json()[0]
    assert fired["triggered_price"] == level
    assert api.get("/api/status").json()["worker"]["ok"]


def test_layout_and_limits_round_trip(api):
    layout = api.get("/api/layout").json()
    layout.update(
        timeframe="1D", drawings={"SYN:GOLD": [{"id": "a", "kind": "level", "points": [[1, "2650.5"]]}]}
    )
    api.put("/api/layout", json=layout)
    assert api.get("/api/layout").json() == layout
    limits = api.get("/api/accounts/paper/risk-limits").json()
    limits["max_daily_loss"] = "500"
    assert api.put("/api/accounts/paper/risk-limits", json=limits).json()["max_daily_loss"] == "500"
    limits["trading_start"] = "09:00"
    assert api.put("/api/accounts/paper/risk-limits", json=limits).status_code == 422


def test_backtest_through_the_api(api):
    from southerly import state
    from southerly.backtest.service import run_next

    body = {"strategy_id": "channel_breakout", "instrument_id": "SYN:AUX200", "timeframe": "4h",
            "start": "2025-01-01", "end": "2026-01-01", "size": "1"}  # fmt: skip
    queued = api.post("/api/backtests", json=body)
    assert queued.status_code == 202
    assert run_next(state.market)
    url = f"/api/backtests/{queued.json()['id']}"
    done = api.get(url).json()
    assert done["status"] == "succeeded", done["error"]
    assert done["dataset"]["bars"] == 2196
    assert len(done["equity"]) <= 1500
    assert api.get(f"{url}/equity.csv").text.count("\n") == 2197
    assert "equity" not in api.get("/api/backtests").json()[0]
    assert api.post("/api/backtests", json={**body, "params": {"entry": 0}}).status_code == 422
