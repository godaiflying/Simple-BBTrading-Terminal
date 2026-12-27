from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ..execution.service import OrderConflict
from ..marketdata.base import FeedUnavailable
from . import lab, market, reference, research, system, trading
from .security import guard


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """The view-only feeds run while the API does."""
    reference.reference.start()
    yield
    reference.reference.stop()


app = FastAPI(
    title="Southerly",
    version="0.1.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)
app.middleware("http")(guard)
for module in (system, market, reference, trading, research, lab):
    app.include_router(module.router, prefix="/api")


@app.exception_handler(OrderConflict)
async def _conflict(_: Request, error: OrderConflict) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=409)


@app.exception_handler(FeedUnavailable)
async def _feed(_: Request, error: FeedUnavailable) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=503)


@app.exception_handler(ValueError)
async def _invalid(_: Request, error: ValueError) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=422)
