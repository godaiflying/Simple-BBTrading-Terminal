"""Stands in for Coinbase and FRED, with made-up prices, so no test calls the real ones.

pytest runs it in threads. The browser tests run it as a container (compose.e2e.yaml).
"""

import json
import math
import threading
import time
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

HTTP_PORT, STREAM_PORT = 8080, 8081


def price(seconds):
    return round(50_000 + 2_000 * math.sin(seconds / 40_000), 2)


def candles(granularity, start, end):
    """Newest first, as Coinbase sends them."""
    end = min(end, int(time.time()))
    rows = []
    for t in range(-(-start // granularity) * granularity, end + 1, granularity):
        first, last = price(t), price(min(t + granularity, end))
        rows.append([t, min(first, last) - 5, max(first, last) + 5, first, last, 1.25])
    return rows[::-1]


def closes(series, today):
    """Weekdays for four years, ending yesterday, with one holiday left blank."""
    days = [today - timedelta(days=n) for n in range(1460, 0, -1)]
    rows = [f"{d},{20_000 + n}.125" for n, d in enumerate(days) if d.weekday() < 5]
    rows[10] = rows[10].split(",")[0] + ","
    return "\n".join([f"observation_date,{series}", *rows]) + "\n"


class Pages(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/products/BTC-USD/candles":
            start, end = (int(datetime.fromisoformat(query[k]).timestamp()) for k in ("start", "end"))
            body = json.dumps(candles(int(query["granularity"]), start, end))
        elif url.path == "/fred.csv":
            body = closes(query["id"], datetime.now(UTC).date())
        else:
            return self.send_error(404)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *_):
        pass


def tick(kind, at):
    now = price(at.timestamp())
    common = {"type": kind, "product_id": "BTC-USD", "time": at.isoformat(), "price": str(now)}
    if kind == "ticker":
        return {**common, "open_24h": "50000", "best_bid": str(now - 0.5), "best_ask": str(now + 0.5)}
    return {**common, "size": "0.01"}


def stream(socket):
    asked = json.loads(socket.recv())
    socket.send(json.dumps({"type": "subscriptions", "channels": asked["channels"]}))
    try:
        while True:
            at = datetime.now(UTC)
            for kind in ("ticker", "match", "heartbeat"):
                socket.send(json.dumps(tick(kind, at)))
            time.sleep(0.2)
    except ConnectionClosed:
        pass


def start(host="127.0.0.1", http_port=0, stream_port=0):
    """Port 0 picks a free one. Returns the two servers, already running."""
    pages, prices = ThreadingHTTPServer((host, http_port), Pages), serve(stream, host, stream_port)
    for server in (pages, prices):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    return pages, prices


if __name__ == "__main__":
    start("0.0.0.0", HTTP_PORT, STREAM_PORT)
    threading.Event().wait()
