"""Small functions on their own. How they work together is in the other files."""

from datetime import UTC, datetime
from decimal import Decimal as D

import pytest
from pydantic import ValidationError

from southerly.ai.providers import DraftRequest, FixtureModel
from southerly.api.lab import thin
from southerly.backtest.engine import iso
from southerly.clock import sydney_midnight
from southerly.config import Settings
from southerly.execution.orders import OrderTerms, signed
from southerly.execution.simulator import PaperBroker
from southerly.instruments import CATALOGUE, search
from southerly.marketdata.base import Bar, Quote
from southerly.portfolio import cents

AT = datetime(2026, 1, 5, tzinfo=UTC)


def test_money_rounds_half_up_to_cents():
    assert [cents(D(v)) for v in ("1.005", "-1.005", "2")] == [D("1.01"), D("-1.01"), D("2.00")]


def test_quote_sides_and_age():
    quote = Quote("X", D(99), D(101), AT, "test", "open", 0.0)
    assert (quote.mid, quote.entry("buy"), quote.entry("sell")) == (D(100), D(101), D(99))
    assert quote.age(datetime(2026, 1, 5, 0, 0, 7, tzinfo=UTC)) == 7
    assert quote.age(datetime(2026, 1, 4, tzinfo=UTC)) == 0  # a clock that is behind is not a negative age


def test_the_sydney_day_starts_at_local_midnight_in_both_seasons():
    assert sydney_midnight(datetime(2026, 1, 5, 14, tzinfo=UTC)) == datetime(2026, 1, 5, 13, tzinfo=UTC)
    assert sydney_midnight(datetime(2026, 7, 5, 13, tzinfo=UTC)) == datetime(2026, 7, 4, 14, tzinfo=UTC)


def test_commission_has_a_minimum_only_where_there_is_a_rate():
    share, index = CATALOGUE["SYN:NOVA"], CATALOGUE["SYN:AUX200"]
    assert share.commission(D(1)) == share.commission_min > 0
    assert share.commission(D(10**6)) == D(10**6) * share.commission_rate
    assert index.commission(D(10**6)) == 0


def test_prices_round_to_the_tick():
    assert CATALOGUE["SYN:AUX200"].round_price(D("8200.26")) == D("8200.3")
    assert CATALOGUE["SYN:AUDUSD"].decimals == 5


def test_search_ranks_symbol_then_name_then_keyword():
    assert [i.id for i in search("  ")] == list(CATALOGUE)
    assert search("syn:gold")[0].id == "SYN:GOLD"
    assert search("harbour")[0].id == "SYN:HBR"  # the name starts with it
    assert search("minerals")[0].id == "SYN:HBR"  # the name contains it
    assert "SYN:HBR" in [i.id for i in search("iron ore")]  # only a keyword


def test_a_sell_counts_against_a_long():
    assert (signed("buy", D(2)), signed("sell", D(2))) == (D(2), D(-2))


@pytest.mark.parametrize(
    "terms",
    [
        {"order_type": "limit"},
        {"price": "100"},
        {"reduce_only": True, "attached_stop": "100"},
        {"size": "0"},
        {"size": "0.000000001"},
        {"side": "hold"},
    ],
)
def test_contradictory_terms_are_refused(terms):
    with pytest.raises(ValidationError):
        OrderTerms.model_validate({"instrument_id": "SYN:AUX200", "side": "buy", "size": "1", **terms})


def test_the_same_order_written_differently_has_one_fingerprint():
    one, same, other = (
        OrderTerms(instrument_id="SYN:AUX200", side="buy", size=D(s)) for s in ("1", "1.00", "2")
    )
    assert one.fingerprint() == same.fingerprint() != other.fingerprint()


def test_thinning_keeps_the_last_point():
    points = list(range(10))
    assert thin(points, 10) == points
    assert thin(points, 4) == [0, 3, 6, 9]
    assert thin(points, 3)[-1] == 9


def test_iso_is_utc():
    assert iso(int(AT.timestamp())).startswith("2026-01-05T00:00:00")


def test_only_this_computer_is_an_allowed_host():
    assert Settings(web_port=3199).allowed_hosts == {"localhost:3199", "127.0.0.1:3199"}


@pytest.mark.parametrize(
    ("drift", "action", "side"), [(1, "propose", "buy"), (-1, "propose", "sell"), (0, "no_trade", None)]
)
def test_the_fixture_model_follows_the_trend_when_given_no_direction(drift, action, side):
    import json

    price = CATALOGUE["SYN:AUX200"].base_price
    hourly = [Bar(i, *[price + D(i * drift * 10)] * 4, None) for i in range(60)]
    quote = Quote("SYN:AUX200", price, price + 1, AT, "test", "open", 0.0)
    answer = json.loads(FixtureModel().draft(DraftRequest("SYN:AUX200", "", quote, hourly)))
    assert (answer["action"], answer.get("side")) == (action, side)


def test_the_broker_ignores_an_order_that_is_not_submitted(place, market):
    order = place()
    PaperBroker(market).submit(order.id, "paper")
    from sqlalchemy import func, select

    from southerly.db import SessionLocal
    from southerly.models import Fill

    with SessionLocal() as s:
        assert s.scalar(select(func.count()).select_from(Fill)) == 1
