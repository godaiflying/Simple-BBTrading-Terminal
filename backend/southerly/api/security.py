"""Same-origin guard for a loopback-only app with no login.

Any website open in the user's browser can send requests to localhost, so state-changing requests must
carry this app's own Origin. The Host check stops DNS rebinding, where a hostile domain resolves to
127.0.0.1 and would otherwise look same-origin.
"""

from starlette.middleware.base import RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from ..config import settings

_SAFE = {"GET", "HEAD", "OPTIONS"}


async def guard(request: Request, call_next: RequestResponseEndpoint) -> Response:
    # The web container proxies /api and passes the browser's host along. The API port is not published,
    # so a request without the header comes from inside the Compose network (the health check).
    host = request.headers.get("x-forwarded-host")
    if host is not None and host not in settings.allowed_hosts:
        return JSONResponse({"detail": "Unrecognised host"}, status_code=403)
    if request.method not in _SAFE:
        origin = request.headers.get("origin")
        if origin not in {f"http://{h}" for h in settings.allowed_hosts}:
            return JSONResponse({"detail": "Request refused: it did not come from this app"}, status_code=403)
    return await call_next(request)
