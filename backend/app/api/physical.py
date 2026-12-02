"""Physical intrusion (Meraki cameras) for the web app."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from app.core.security import require_api_key
from app.services import physical

router = APIRouter(prefix="/api/v1/physical", tags=["physical"], dependencies=[Depends(require_api_key)])


@router.get("/overview", summary="Meraki cameras of the lab (and live state if the API key is set)")
def overview():
    return physical.overview()


class EventIn(BaseModel):
    serial: str = Field(max_length=32)
    kind: str = Field("motion", pattern=r"^(motion|person|tamper|offline)$")
    note: str | None = Field(default=None, max_length=500)


@router.post("/event", status_code=201, summary="Turn a camera event into a SFUMATO incident (triage and SOAR then apply)")
def event(req: EventIn):
    try:
        return physical.ingest_event(req.serial, req.kind, req.note)
    except KeyError:
        raise HTTPException(404, "unknown camera serial")


@router.get("/snapshot/{serial}", summary="Fresh JPEG snapshot of a camera (taken through the Meraki cloud)")
def snapshot(serial: str):
    try:
        return Response(content=physical.snapshot(serial), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
    except KeyError:
        raise HTTPException(404, "unknown camera serial")
    except Exception as e:
        raise HTTPException(502, str(e)[:200])


@router.get("/video/{serial}", summary="Meraki cloud video link of a camera (opens in the Meraki dashboard)")
def video(serial: str):
    try:
        return {"url": physical.video_link(serial)}
    except KeyError:
        raise HTTPException(404, "unknown camera serial")
    except Exception as e:
        raise HTTPException(502, str(e)[:200])
