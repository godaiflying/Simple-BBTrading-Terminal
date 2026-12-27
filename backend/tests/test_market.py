from datetime import UTC, datetime
from decimal import Decimal as D

import pytest

from southerly.instruments import CATALOGUE, search
from southerly.marketdata.base import FeedUnavailable
from southerly.marketdata.synthetic import SyntheticMarket

T = 1_790_000_000
market = SyntheticMarket(clock=lambda: datetime.fromtimestamp(T, UTC))


def test_prices_are_fixed_forever():
    """Changing the generator would silently change every recorded backtest."""
    quote = market.quote("SYN:AUX200")
    bar = market.bars("SYN:AUX200", "1D", 1_700_006_400, 1_700_006_401)[0]
    assert (quote.bid, quote.ask, bar.open, bar.close) == (D("8195.7"), D("8196.7"), D("7312.8"), D("7273.4"))


@pytest.mark.parametrize("instrument_id", CATALOGUE)
def test_bars_are_consistent(instrument_id):
    tick = CATALOGUE[instrument_id].tick
    hours = market.bars(instrument_id, "1h", T // 86400 * 86400 - 86400, T // 86400 * 86400)
    day = market.bars(instrument_id, "1D", T // 86400 * 86400 - 86400, T // 86400 * 86400)[0]
    assert len(hours) == 24
    assert all(b.low <= min(b.open, b.close) <= max(b.open, b.close) <= b.high for b in hours)
    assert all(a.close == b.open for a, b in zip(hours, hours[1:], strict=False))
    assert (day.open, day.close) == (hours[0].open, hours[-1].close)
    assert (day.high, day.low) == (max(b.high for b in hours), min(b.low for b in hours))
    assert all(p % tick == 0 for b in hours for p in (b.open, b.high, b.low, b.close))


def test_forming_bar_ends_at_the_quote_and_nothing_comes_after():
    bars = market.bars("SYN:AUX200", "1h", T - 7200, T + 86400)
    quote = market.quote("SYN:AUX200")
    assert bars[-1].time == T // 3600 * 3600
    assert abs(bars[-1].close - quote.mid) <= D("0.1")


def test_ranges_join_across_cache_blocks():
    whole = market.bars("SYN:GOLD", "1h", T - 600 * 3600, T)
    halves = market.bars("SYN:GOLD", "1h", T - 600 * 3600, T - 300 * 3600)
    halves += market.bars("SYN:GOLD", "1h", T - 300 * 3600, T)
    assert whole == halves


def test_fx_has_no_volume_and_unknowns_fail():
    assert market.bars("SYN:AUDUSD", "1h", T - 7200, T)[0].volume is None
    with pytest.raises(FeedUnavailable):
        market.quote("BHP.AX")
    with pytest.raises(FeedUnavailable):
        market.fx_to_aud("JPY")


def test_search():
    assert search("aux")[0].id == "SYN:AUX200"
    assert search("bank")[0].id == "SYN:WTL"
    assert search("zzz") == []
