from collections import deque
from dataclasses import dataclass


@dataclass
class Vehicle:
    id: int
    route: tuple[str, ...]
    spawn_t: int
    type: str = "car"
    route_index: int = 0
    ticks_on_lane: int = 0
    stopped_s: int = 0


@dataclass
class Lane:
    id: str
    junction_id: str
    side: str
    kind: str
    length_m: int
    capacity: int
    moving: list
    queue: deque
    backlog: deque
    credit: float = 0.0
    blocked: bool = False

    @property
    def occupancy_count(self) -> int:
        return len(self.moving) + len(self.queue)


@dataclass
class Junction:
    id: str
    row: int
    col: int
    phases: dict[str, tuple[str, ...]]


@dataclass
class Network:
    junctions: dict
    lanes: dict
