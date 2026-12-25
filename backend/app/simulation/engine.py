import math

from app.simulation.domain import Vehicle
from app.simulation.metrics import Metrics
from app.simulation.network import build_network
from app.simulation.signal_fsm import Signal
from app.simulation.spawner import Spawner


class World:
    def __init__(self, cfg, controller):
        self.cfg = cfg
        self.controller = controller
        self.network = build_network(cfg)
        self.signals = {junction_id: Signal() for junction_id in self.network.junctions}
        self.finished = 0
        self.events = []
        self.metrics = Metrics(cfg, self.events)
        self.blocks = []
        self.ambulance_delays = []
        self._next_ambulance_id = -1
        if hasattr(controller, "attach"):
            controller.attach(self)

    def block_junction(self, junction_id, side, until):
        self.blocks.append((junction_id, side, until))

    def add_ambulance(self, t, route):
        vehicle = Vehicle(id=self._next_ambulance_id, route=route, spawn_t=t, type="ambulance")
        self._next_ambulance_id -= 1
        self.network.lanes[route[0]].backlog.append(vehicle)
        self.metrics.record_arrivals(1)
        return vehicle.id

    def summary(self):
        return self.metrics.summary(self.network, self.finished)

    def step(self, t, arrivals):
        lanes = self.network.lanes
        junctions = self.network.junctions

        for vehicle_id, route in arrivals:
            vehicle = Vehicle(id=vehicle_id, route=route, spawn_t=t)
            lanes[route[0]].backlog.append(vehicle)
        self.metrics.record_arrivals(len(arrivals))

        for lane in lanes.values():
            while lane.backlog and lane.occupancy_count < lane.capacity:
                vehicle = lane.backlog.popleft()
                vehicle.ticks_on_lane = 0
                lane.moving.append(vehicle)

        for lane in lanes.values():
            travel_ticks = math.ceil(lane.length_m / self.cfg.speed_mps)
            remaining = []
            for vehicle in lane.moving:
                vehicle.ticks_on_lane += 1
                if vehicle.ticks_on_lane >= travel_ticks:
                    lane.queue.append(vehicle)
                else:
                    remaining.append(vehicle)
            lane.moving = remaining

        for junction_id, junction in junctions.items():
            signal = self.signals[junction_id]
            requested = self.controller.requested_phase(junction, signal, t)
            override = getattr(self.controller, "override", False)
            signal.step(requested, override)

        for lane in lanes.values():
            junction = junctions[lane.junction_id]
            signal = self.signals[lane.junction_id]
            is_green = signal.state == "GREEN" and lane.id in junction.phases[signal.phase]

            held = any(j == lane.junction_id and s == lane.side and t < until for j, s, until in self.blocks)
            if not is_green or not lane.queue or held:
                lane.credit = 0.0
                continue

            lane.credit = min(1.0, lane.credit + self.cfg.saturation_vps)
            if lane.credit < 1.0:
                continue

            head = lane.queue[0]
            if head.route_index == len(head.route) - 1:
                lane.queue.popleft()
                self.finished += 1
                if head.type == "ambulance":
                    free = sum(math.ceil(lanes[i].length_m / self.cfg.speed_mps) for i in head.route)
                    self.ambulance_delays.append(t - head.spawn_t + 1 - free)
                lane.credit -= 1.0
            else:
                next_lane = lanes[head.route[head.route_index + 1]]
                if next_lane.occupancy_count < next_lane.capacity:
                    lane.queue.popleft()
                    head.route_index += 1
                    head.ticks_on_lane = 0
                    next_lane.moving.append(head)
                    lane.credit -= 1.0

        for lane in lanes.values():
            occupancy = lane.occupancy_count
            if occupancy >= self.cfg.block_at * lane.capacity:
                lane.blocked = True
            elif occupancy < self.cfg.clear_at * lane.capacity:
                lane.blocked = False

        self.metrics.update(t, self.network)


class DualWorldRunner:
    def __init__(self, cfg, seed, controller_a, controller_b):
        self.world_a = World(cfg, controller_a)
        self.world_b = World(cfg, controller_b)
        self.spawner = Spawner(cfg, seed)
        self.tick = 0

    def step(self):
        arrivals = self.spawner.step(self.tick)
        self.world_a.step(self.tick, arrivals)
        self.world_b.step(self.tick, arrivals)
        self.tick += 1
