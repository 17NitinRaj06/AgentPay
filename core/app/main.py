from __future__ import annotations

import json
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.auth.agent_token import authenticate_agent_token
from app.config import get_settings, resolve_audit_hmac_key
from app.deps import error_envelope, get_db, get_now
from app.mcp_server import create_mcp
from app.routes.agent import router as agent_router
from app.routes.owner import router as owner_router
from app.routes.sim_pay import router as sim_pay_router

MAX_BODY_BYTES = 16 * 1024


def _is_mcp_path(path: str) -> bool:
    return path == "/mcp" or path.startswith("/mcp/")


def create_app() -> FastAPI:
    settings = get_settings()
    settings.audit_hmac_key = resolve_audit_hmac_key(settings)

    mcp = create_mcp()
    mcp_app = mcp.streamable_http_app()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        async with mcp.session_manager.run():
            yield

    app = FastAPI(title="AgentUPI Vault Core", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.now = None
    app.state.owner_verify = None
    app.state.mcp = mcp

    @app.middleware("http")
    async def body_limit_and_headers(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > MAX_BODY_BYTES:
                    return JSONResponse(status_code=400, content=error_envelope("VALIDATION_ERROR", "Request body too large"))
            except ValueError:
                return JSONResponse(status_code=400, content=error_envelope("VALIDATION_ERROR", "Invalid content-length"))

        # enforce cap for chunked/unknown bodies too, without buffering an
        # attacker-controlled amount of data before the check.
        if request.method in {"POST", "PUT", "PATCH"}:
            chunks: list[bytes] = []
            total = 0
            async for chunk in request.stream():
                total += len(chunk)
                if total > MAX_BODY_BYTES:
                    return JSONResponse(status_code=400, content=error_envelope("VALIDATION_ERROR", "Request body too large"))
                chunks.append(chunk)
            body = b"".join(chunks)
            # BaseHTTPMiddleware only replays a cached body if `_body` is set.
            request._body = body  # type: ignore[attr-defined]

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        origin = request.headers.get("origin")
        if request.url.path.startswith(("/owner/", "/sim-pay/")) and origin and origin == settings.dashboard_origin:

            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
            response.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,DELETE,OPTIONS"
        return response

    @app.middleware("http")
    async def mcp_agent_auth(request: Request, call_next):
        # Serve /mcp directly instead of Starlette's 307 redirect to /mcp/.
        if request.scope.get("path") == "/mcp":
            request.scope["path"] = "/mcp/"
        if not _is_mcp_path(request.url.path):
            return await call_next(request)

        db = get_db(request)
        try:
            agent = authenticate_agent_token(
                db, request.headers.get("authorization"), now=get_now(request)
            )
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, dict) else {"code": "UNAUTHENTICATED", "message": "Unauthorized"}
            return JSONResponse(status_code=exc.status_code, content={"error": detail})

        request.state.db = db
        request.state.agent = agent
        request.state.agent_id = agent["agent_id"]
        request.state.now = get_now(request)
        request.state.audit_hmac_key = str(settings.audit_hmac_key)
        return await call_next(request)

    @app.exception_handler(StarletteHTTPException)
    async def http_exc_handler(_request: Request, exc: StarletteHTTPException):
        detail = exc.detail
        if isinstance(detail, dict) and "code" in detail and "message" in detail:
            return JSONResponse(status_code=exc.status_code, content={"error": detail})
        if exc.status_code == 404:
            return JSONResponse(status_code=404, content=error_envelope("NOT_FOUND", "Not found"))
        if exc.status_code == 405:
            return JSONResponse(status_code=405, content=error_envelope("VALIDATION_ERROR", "Method not allowed"))
        return JSONResponse(status_code=exc.status_code, content=error_envelope("INTERNAL", "Request failed"))

    @app.exception_handler(RequestValidationError)
    async def validation_exc_handler(_request: Request, exc: RequestValidationError):
        msg = "Invalid request"
        errs = exc.errors()
        if errs:
            first = errs[0]
            loc = ".".join(str(x) for x in first.get("loc", []) if x != "body")
            m = first.get("msg", "Invalid request")
            msg = f"{loc}: {m}" if loc else str(m)
        return JSONResponse(status_code=400, content=error_envelope("VALIDATION_ERROR", msg))

    @app.exception_handler(Exception)
    async def unhandled_exc_handler(_request: Request, _exc: Exception):
        return JSONResponse(status_code=500, content=error_envelope("INTERNAL", "Internal error"))

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.options("/owner/{rest_of_path:path}")
    def owner_options() -> dict[str, str]:
        return {"status": "ok"}

    @app.options("/sim-pay/{rest_of_path:path}")
    def sim_pay_options() -> dict[str, str]:
        return {"status": "ok"}


    app.include_router(agent_router)
    app.include_router(owner_router)
    app.include_router(sim_pay_router)
    app.mount("/mcp", mcp_app)
    return app


app = create_app()
