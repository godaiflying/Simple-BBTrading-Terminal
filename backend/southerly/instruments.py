"""The fixture catalogue. Every instrument is fictional and carries the SYN: prefix.

Contract terms are plausible for retail CFDs in Australia but are not any broker's terms.
"""

from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal

D = Decimal


@dataclass(frozen=True)
class Instrument:
    id: str
    name: str
    asset_class: str
    product_type: str
    currency: str
    base_price: Decimal
    annual_vol: float
    tick: Decimal
    spread: Decimal
    # Instrument-currency value of a 1.0 price move for size 1.
    contract_size: Decimal
    min_size: Decimal
    size_step: Decimal
    margin_rate: Decimal
    commission_rate: Decimal = D(0)
    commission_min: Decimal = D(0)
    has_volume: bool = True
    keywords: str = ""

    @property
    def decimals(self) -> int:
        return max(0, -int(self.tick.as_tuple().exponent))

    def round_price(self, value: Decimal) -> Decimal:
        return (value / self.tick).quantize(D(1), ROUND_HALF_EVEN) * self.tick

    def commission(self, notional: Decimal) -> Decimal:
        """Commission in instrument currency for one fill."""
        if self.commission_rate == 0:
            return D(0)
        return max(notional * self.commission_rate, self.commission_min)


def _share(id_: str, name: str, currency: str, price: str, spread: str, keywords: str) -> Instrument:
    return Instrument(
        id_,
        name,
        "Shares",
        "Share CFD",
        currency,
        D(price),
        0.28,
        D("0.01"),
        D(spread),
        D(1),
        D(1),
        D(1),
        D("0.20"),
        D("0.0008"),
        D(7),
        True,
        keywords,
    )


_ALL = [
    Instrument(
        "SYN:AUX200",
        "Austral 200",
        "Indices",
        "Index CFD",
        "AUD",
        D(8200),
        0.14,
        D("0.1"),
        D("1.0"),
        D(1),
        D("0.1"),
        D("0.1"),
        D("0.05"),
        keywords="australia index asx",
    ),
    Instrument(
        "SYN:MER500",
        "Meridian 500",
        "Indices",
        "Index CFD",
        "USD",
        D(5900),
        0.15,
        D("0.1"),
        D("0.6"),
        D(1),
        D("0.1"),
        D("0.1"),
        D("0.05"),
        keywords="us index america",
    ),
    Instrument(
        "SYN:AUDUSD",
        "Synthetic AUD/USD",
        "Forex",
        "FX CFD",
        "USD",
        D("0.6600"),
        0.10,
        D("0.00001"),
        D("0.00008"),
        D(10000),
        D("0.1"),
        D("0.1"),
        D("0.0333"),
        has_volume=False,
        keywords="aussie dollar currency fx",
    ),
    Instrument(
        "SYN:GOLD",
        "Synthetic Gold",
        "Commodities",
        "Commodity CFD",
        "USD",
        D(2650),
        0.15,
        D("0.01"),
        D("0.40"),
        D(1),
        D("0.1"),
        D("0.1"),
        D("0.05"),
        keywords="metal bullion xau",
    ),
    Instrument(
        "SYN:CRUDE",
        "Synthetic Crude",
        "Commodities",
        "Commodity CFD",
        "USD",
        D(74),
        0.32,
        D("0.01"),
        D("0.04"),
        D(10),
        D("0.1"),
        D("0.1"),
        D("0.10"),
        keywords="oil energy brent",
    ),
    _share("SYN:HBR", "Harbour Minerals", "AUD", "44", "0.02", "mining iron ore materials"),
    _share("SYN:WTL", "Wattle Bank", "AUD", "108", "0.04", "bank financials"),
    _share("SYN:NOVA", "Nova Circuits", "USD", "180", "0.04", "semiconductor technology chips"),
]

CATALOGUE: dict[str, Instrument] = {i.id: i for i in _ALL}


def search(query: str) -> list[Instrument]:
    q = query.strip().lower()
    if not q:
        return _ALL

    def score(i: Instrument) -> int:
        symbol, name = i.id.split(":")[1].lower(), i.name.lower()
        if symbol.startswith(q) or i.id.lower().startswith(q):
            return 0
        if name.startswith(q):
            return 1
        if q in name or q in symbol:
            return 2
        return 3 if q in f"{i.keywords} {i.asset_class}".lower() else 9

    return [i for i in sorted(_ALL, key=score) if score(i) < 9]
