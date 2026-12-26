import uuid

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from app.db.models import Event, TickMetric
from app.schemas.messages import Ambulance, BlockJunction, Reset, RushHour, Speed

# Every handler is "async def" on purpose: it then runs on the event loop, between ticks,
# and never at the same time as a simulation step.
router = APIRouter()


def _service(request: Request):
    return request.app.state.service


def _command(request, name, *args):
    service = _service(request)
    try:
        service.command(name, *args)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return service.status()


@router.get("/health")
async def health(request: Request):
    service = _service(request)
    return {"status": "ok", "running": service.running, "database": service.writer.healthy}


@router.post("/api/sim/start", status_code=202)
async def start(request: Request):
    service = _service(request)
    service.running = True
    service.publish()
    return service.status()


@router.post("/api/sim/pause", status_code=202)
async def pause(request: Request):
    service = _service(request)
    service.running = False
    service.publish()
    return service.status()


@router.post("/api/sim/reset", status_code=202)
async def reset(request: Request, body: Reset):
    service = _service(request)
    service.reset(body.seed)
    return service.status()


@router.post("/api/sim/speed", status_code=202)
async def speed(request: Request, body: Speed):
    service = _service(request)
    service.speed = body.speed
    service.publish()
    return service.status()


@router.post("/api/chaos/rush-hour", status_code=202)
async def rush_hour(request: Request, body: RushHour):
    return _command(request, "rush_hour", body.duration_s, body.direction)


@router.post("/api/chaos/block-junction", status_code=202)
async def block_junction(request: Request, body: BlockJunction):
    return _command(request, "block_junction", body.junction_id, body.direction, body.duration_s)


@router.post("/api/chaos/ambulance", status_code=202)
async def ambulance(request: Request, body: Ambulance):
    return _command(request, "ambulance", body.entry, body.exit)


@router.get("/api/network")
async def network(request: Request):
    return _service(request).sim.network()


@router.get("/api/metrics/history")
async def history(request: Request, run_id: uuid.UUID | None = None, from_tick: int = 0):
    service = _service(request)
    run_id = run_id or service.run_id
    try:
        async with service.writer.sessions() as session:
            metrics = (await session.scalars(
                select(TickMetric)
                .where(TickMetric.run_id == run_id, TickMetric.tick >= from_tick)
                .order_by(TickMetric.tick, TickMetric.mode).limit(5000))).all()
            events = (await session.scalars(
                select(Event).where(Event.run_id == run_id, Event.tick >= from_tick)
                .order_by(Event.tick).limit(1000))).all()
    except Exception as error:
        raise HTTPException(status_code=503, detail="database unavailable") from error
    return {
        "run_id": str(run_id),
        "metrics": [{"tick": m.tick, "mode": m.mode, "total_queue": m.total_queue,
                     "finished": m.finished, "mean_delay_s": m.mean_delay_s} for m in metrics],
        "events": [{"tick": e.tick, "type": e.type, "payload": e.payload} for e in events],
    }
