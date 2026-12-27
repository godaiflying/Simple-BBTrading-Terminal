"""Tests run on real Postgres, always in a database called southerly_test, never in the app's own."""

import os
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

_base = make_url(
    os.environ.get("DATABASE_URL", "postgresql+psycopg://southerly:southerly-local@db:5432/southerly")
)
_url = _base.set(database="southerly_test")
os.environ["DATABASE_URL"] = _url.render_as_string(hide_password=False)
# No test may reach a real price source. Tests that need one use tests/fake_feeds.py.
os.environ.update(COINBASE_REST_URL="", COINBASE_STREAM_URL="", FRED_CSV_URL="")

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from southerly import state  # noqa: E402
from southerly.clock import now  # noqa: E402
from southerly.db import engine, transaction  # noqa: E402
from southerly.execution.orders import OrderTerms  # noqa: E402
from southerly.execution.service import OrderService  # noqa: E402
from southerly.instruments import CATALOGUE  # noqa: E402
from southerly.marketdata.base import FeedUnavailable, Quote  # noqa: E402
from southerly.models import RiskLimits, new_id  # noqa: E402

ORIGIN = {"Origin": "http://localhost:3100"}


@pytest.fixture(scope="session", autouse=True)
def database():
    admin = create_engine(_base.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.execute(text("drop database if exists southerly_test with (force)"))
        c.execute(text("create database southerly_test"))
    command.upgrade(Config("alembic.ini"), "head")


@pytest.fixture(autouse=True)
def clean(database):
    yield
    with engine.begin() as c:
        c.execute(
            text(
                "truncate audit_events, ledger, fills, positions, orders, drafts, price_alerts, backtests, "
                "app_state restart identity cascade"
            )
        )
        c.execute(
            text("insert into ledger (account_id, kind, amount, at) values ('paper','deposit',100000,now())")
        )
        c.execute(
            text(
                "update risk_limits set max_order_notional=50000, max_instrument_exposure=100000, "
                "max_gross_exposure=250000, max_daily_loss=2000, max_orders_per_minute=10, "
                "permitted_instruments='[]', trading_start=null, trading_end=null"
            )
        )
    state.outage_since.clear()


class FakeMarket:
    """Prices set by the test. `age_s` makes every quote look that old."""

    def __init__(self):
        self.mids = {i.id: i.base_price for i in CATALOGUE.values()}
        self.age_s = 0
        self.down = False
        self.usd = Decimal("1.5")

    def quote(self, instrument_id):
        if self.down:
            raise FeedUnavailable("Feed is down")
        half = CATALOGUE[instrument_id].spread / 2
        mid = self.mids[instrument_id]
        as_of = now() - timedelta(seconds=self.age_s)
        return Quote(instrument_id, mid - half, mid + half, as_of, "test", "open", 0.0)

    def fx_to_aud(self, currency):
        return Decimal(1) if currency == "AUD" else self.usd


@pytest.fixture
def market():
    return FakeMarket()


@pytest.fixture
def service(market):
    return OrderService(market)


@pytest.fixture
def place(service):
    def _place(side="buy", size="1", instrument="SYN:AUX200", client_id=None, **kw):
        kw = {
            k: Decimal(v) if isinstance(v, str) and k not in ("order_type", "draft_id") else v
            for k, v in kw.items()
        }
        draft_id = kw.pop("draft_id", None)
        terms = OrderTerms(instrument_id=instrument, side=side, size=Decimal(size), **kw)
        return service.submit("paper", client_id or new_id(), terms, draft_id=draft_id)

    return _place


@pytest.fixture
def limits():
    def _set(**values):
        with transaction() as session:
            row = session.get_one(RiskLimits, "paper")
            for name, value in values.items():
                setattr(row, name, value)

    return _set


@pytest.fixture
def api():
    from southerly.api.app import app

    with TestClient(app, headers=ORIGIN) as client:
        yield client
