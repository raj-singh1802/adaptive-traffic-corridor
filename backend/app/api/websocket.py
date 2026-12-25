import asyncio
import contextlib
from typing import Literal

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


async def _send(websocket, queue):
    while True:
        await websocket.send_json(await queue.get())


async def _wait_for_close(websocket):
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws/simulation")
async def simulation(websocket: WebSocket, world: Literal["adaptive", "fixed"] = "adaptive"):
    service = websocket.app.state.service
    await websocket.accept()
    queue = asyncio.Queue(maxsize=1)
    queue.put_nowait(service.message(world))
    service.clients[world].add(queue)
    tasks = [asyncio.create_task(_send(websocket, queue)), asyncio.create_task(_wait_for_close(websocket))]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        service.clients[world].discard(queue)
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
                await task
