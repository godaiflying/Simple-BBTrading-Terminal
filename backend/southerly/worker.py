"""The background process: order matching, alerts and reconciliation every second, backtests alongside."""

import logging
import signal
import threading
from collections.abc import Callable

from sqlalchemy import select

from . import state
from .audit import record
from .backtest.service import requeue_interrupted, run_next
from .clock import now
from .config import settings
from .db import SessionLocal, transaction
from .execution.service import OrderService
from .marketdata.base import FeedUnavailable, MarketData
from .models import Account, PriceAlert

log = logging.getLogger("southerly.worker")


def check_alerts(market: MarketData) -> None:
    with transaction() as session:
        for alert in session.scalars(
            select(PriceAlert).where(PriceAlert.triggered_at.is_(None)).with_for_update()
        ):
            try:
                quote = market.quote(alert.instrument_id)
            except FeedUnavailable:
                continue
            if quote.age(now()) > settings.max_quote_age_s:
                continue
            if quote.mid >= alert.level if alert.condition == "above" else quote.mid <= alert.level:
                alert.triggered_at, alert.triggered_price = now(), quote.mid
                record(session, "worker", "alert.triggered", alert_id=alert.id, price=str(quote.mid))


def tick(service: OrderService, market: MarketData) -> None:
    service.reconcile()
    with SessionLocal() as session:
        accounts = list(session.scalars(select(Account.id).where(Account.environment == "paper")))
    for account_id in accounts:
        service.broker.match(account_id)
    check_alerts(market)
    with transaction() as session:
        state.put(session, state.HEARTBEAT_KEY, {"at": now().isoformat()})


def _loop(stop: threading.Event, name: str, step: Callable[[], bool | None], idle_s: float) -> None:
    while not stop.is_set():
        try:
            busy = step()
        except Exception:
            log.exception("%s failed; retrying", name)
            busy = False
            stop.wait(2)
        if not busy:
            stop.wait(idle_s)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    requeue_interrupted()
    service = OrderService(state.market)
    backtests = threading.Thread(target=_loop, args=(stop, "backtest", lambda: run_next(state.market), 0.5))
    backtests.start()
    log.info("worker started")
    _loop(stop, "tick", lambda: tick(service, state.market), 1.0)
    backtests.join(timeout=5)


if __name__ == "__main__":
    main()
