from collections import defaultdict
from fastapi import WebSocket


class ConnectionManager:
    def __init__(self) -> None:
        self.connections: dict[int, set[WebSocket]] = defaultdict(set)

    async def connect(self, shop_id: int, websocket: WebSocket) -> None:
        await websocket.accept()
        self.connections[shop_id].add(websocket)

    def disconnect(self, shop_id: int, websocket: WebSocket) -> None:
        self.connections[shop_id].discard(websocket)

    async def broadcast(self, shop_id: int, payload: dict) -> None:
        stale: list[WebSocket] = []
        for websocket in list(self.connections[shop_id]):
            try:
                await websocket.send_json(payload)
            except Exception:
                stale.append(websocket)
        for websocket in stale:
            self.disconnect(shop_id, websocket)

    async def queue_changed(self, shop_id: int) -> None:
        await self.broadcast(shop_id, {"type": "queue.changed", "shop_id": shop_id})

    async def notify_shop_event(self, shop_id: int, event_type: str, data: dict) -> None:
        await self.broadcast(shop_id, {"type": event_type, "shop_id": shop_id, **data})


manager = ConnectionManager()
