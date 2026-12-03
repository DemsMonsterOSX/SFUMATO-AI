"""Streaming (Kafka) status for the web app: live state of the pipeline and the measured results."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.core.security import audit, require_api_key
from app.services import loadgen
from app.services import stream as stream_lib

router = APIRouter(prefix="/api/v1/stream", tags=["stream"], dependencies=[Depends(require_api_key)])


@router.get("/overview", summary="Live streaming state (if running) and the measured results of the Kafka pipeline")
def overview():
    return stream_lib.overview()


class StressRequest(BaseModel):
    max_rate: int = Field(7200, ge=300, le=7200, description="highest target rate tested, flows per second")
    step_seconds: int = Field(30, ge=15, le=45)


@router.get("/stress", summary="Progress and results of the current or last stress test (and whether the controller is reachable)")
def stress_status():
    return stream_lib.stress_status()


@router.post("/stress", status_code=202, summary="Start a stress test: ramp the flow rate to find the maximum sustainable throughput")
def stress_start(req: StressRequest, request: Request):
    code, body = stream_lib.stress_start(req.max_rate, req.step_seconds)
    if code >= 400:
        raise HTTPException(code, body.get("detail", "stress test refused"))
    try:
        audit(request, "stream.stress.start", f"max_rate={req.max_rate} step={req.step_seconds}s")
    except Exception:
        pass
    return body


class PowerRequest(BaseModel):
    rate: int = Field(60000, ge=5000, le=110000, description="flows per second produced by the load generator")
    seconds: int = Field(120, ge=30, le=300)


@router.get("/power", summary="Power test of the demo page: state and timeline of the load generator")
def power_status():
    code, body = loadgen.call("/status")
    return {"reachable": code == 200, **({} if code == 200 else {"reason": body.get("detail")}), **(body if code == 200 else {})}


@router.post("/power", status_code=202, summary="Start a power test at a constant high rate (needs the load-generator VM)")
def power_start(req: PowerRequest, request: Request):
    code, body = loadgen.call("/start", {"rate": req.rate, "seconds": req.seconds})
    if code >= 400:
        raise HTTPException(code, body.get("detail", "power test refused"))
    try:
        audit(request, "stream.power.start", f"rate={req.rate} seconds={req.seconds}")
    except Exception:
        pass
    return body


@router.post("/power/stop", summary="Stop the running power test")
def power_stop(request: Request):
    code, body = loadgen.call("/stop", {})
    if code >= 400:
        raise HTTPException(code, body.get("detail", "stop refused"))
    try:
        audit(request, "stream.power.stop", "")
    except Exception:
        pass
    return body
