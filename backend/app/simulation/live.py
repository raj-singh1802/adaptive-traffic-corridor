from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.plans import fixed_config
from app.simulation.spawner import Spawner

WORLDS = ("adaptive", "fixed")
VEHICLE_SPACING_M = 7
# Direction of travel -> side of the junction the traffic arrives from.
SIDE_OF_DIRECTION = {"EB": "W", "WB": "E", "NB": "S", "SB": "N"}
OPPOSITE_BOUNDARY = {"W": "E", "E": "W", "N": "S", "S": "N"}


class LiveSimulation:
    """Runs both worlds side by side and accepts live commands. No I/O."""

    def __init__(self, cfg, seed):
        self.cfg = cfg
        self.reset(seed)

    def reset(self, seed):
        self.seed = seed
        self.tick = 0
        self.spawner = Spawner(self.cfg, seed)
        self.worlds = {
            "adaptive": World(self.cfg, MaxPressure(self.cfg)),
            "fixed": World(self.cfg, FixedTimer(fixed_config(self.cfg, "normal"))),
        }
        self.plan = "normal"
        self.rush_until = 0
        self.rush_direction = "EB"
        self.block = None
        self._seen_events = {name: 0 for name in WORLDS}
        self.new_events = []

    def _use_plan(self, name):
        if name != self.plan:
            self.plan = name
            self.worlds["fixed"].controller = FixedTimer(fixed_config(self.cfg, name))

    def step(self):
        # The fixed timer's rush plan was tuned for eastbound traffic only.
        eastbound_rush = self.tick < self.rush_until and self.rush_direction == "EB"
        self._use_plan("rush" if eastbound_rush else "normal")
        arrivals = self.spawner.step(self.tick)
        for name, world in self.worlds.items():
            world.step(self.tick, arrivals)
            for event in world.events[self._seen_events[name]:]:
                self.new_events.append((self.tick, event["type"], {"world": name, "lanes": event["lanes"]}))
            self._seen_events[name] = len(world.events)
        self.tick += 1

    def _record(self, kind, payload):
        self.new_events.append((self.tick, kind, payload))

    def rush_hour(self, duration_s, direction="EB"):
        self.rush_until = self.tick + duration_s
        self.rush_direction = direction
        self.spawner.rush = (self.tick, self.rush_until)
        self.spawner.rush_side = SIDE_OF_DIRECTION[direction]
        self._record("RUSH_HOUR", {"direction": direction, "duration_s": duration_s})

    def block_junction(self, junction_id, direction, duration_s):
        if junction_id not in self.worlds["adaptive"].network.junctions:
            raise ValueError(f"unknown junction {junction_id}")
        side = SIDE_OF_DIRECTION[direction]
        until = self.tick + duration_s
        for world in self.worlds.values():
            world.block_junction(junction_id, side, until)
        self.block = (junction_id, direction, until)
        self._record("BLOCK", {"junction_id": junction_id, "direction": direction, "duration_s": duration_s})

    def straight_route(self, entry, exit_):
        """Lane ids for a straight drive across the grid, e.g. W2 -> E2."""
        side, number = entry[:1], entry[1:]
        lanes = self.worlds["adaptive"].network.lanes
        first = [i for i in lanes if i.startswith(f"{entry}_") and i.endswith("_TL")]
        if not first or exit_ != f"{OPPOSITE_BOUNDARY.get(side)}{number}":
            raise ValueError("ambulance must go straight across, e.g. W2 -> E2 or N1 -> S1")
        route = [first[0]]
        while True:
            lane = lanes[route[-1]]
            onward = [i for i, other in lanes.items()
                      if i.startswith(f"{lane.junction_id}_") and other.side == lane.side and other.kind == "TL"]
            if not onward:
                return tuple(route)
            route.append(onward[0])

    def ambulance(self, entry, exit_):
        route = self.straight_route(entry, exit_)
        for world in self.worlds.values():
            world.add_ambulance(self.tick, route)
        self._record("AMBULANCE", {"entry": entry, "exit": exit_})

    def drain_events(self):
        events, self.new_events = self.new_events, []
        return events

    def metrics(self):
        result = {}
        for name, world in self.worlds.items():
            summary = world.summary()
            result[name] = {
                "mean_delay_s": summary["mean_delay_s"],
                "throughput": summary["finished"],
                "generated": summary["generated"],
                "backlog": summary["backlog"],
                "gridlock_count": summary["gridlock_count"],
            }
        return result

    def queue_totals(self, name):
        world = self.worlds[name]
        return sum(len(lane.queue) for lane in world.network.lanes.values())

    def snapshot(self, name):
        world = self.worlds[name]
        junctions = []
        for junction_id, signal in world.signals.items():
            reasons = getattr(world.controller, "reasons", None)
            junctions.append({
                "id": junction_id,
                "phase": signal.phase,
                "signal": signal.state,
                "elapsed_s": max(signal.elapsed, 0),
                "reason": reasons.get(junction_id, "") if reasons is not None else "SCHEDULE",
                "phases": self._phases(world, junction_id),
                "log": list(getattr(world.controller, "log", {}).get(junction_id, [])),
            })
        lanes, vehicles = [], []
        for lane_id, lane in world.network.lanes.items():
            lanes.append({
                "id": lane_id,
                "queue": len(lane.queue),
                "occupancy": round(lane.occupancy_count / lane.capacity, 2),
                "backlog": len(lane.backlog),
                "blocked": lane.blocked,
            })
            for index, vehicle in enumerate(lane.queue):
                vehicles.append(self._vehicle(vehicle, lane, lane.length_m - index * VEHICLE_SPACING_M, "queued"))
            tail = lane.length_m - len(lane.queue) * VEHICLE_SPACING_M
            for vehicle in lane.moving:
                position = min(vehicle.ticks_on_lane * self.cfg.speed_mps, tail)
                vehicles.append(self._vehicle(vehicle, lane, position, "moving"))
        return {
            "tick": self.tick,
            "world": name,
            "junctions": junctions,
            "lanes": lanes,
            "vehicles": vehicles,
            "metrics": self.metrics(),
            "events": {
                "rush_hour_s_left": max(self.rush_until - self.tick, 0),
                "rush_hour_direction": self.rush_direction,
                "block": None if self.block is None or self.block[2] <= self.tick else {
                    "junction_id": self.block[0], "direction": self.block[1], "s_left": self.block[2] - self.tick},
            },
        }

    def _phases(self, world, junction_id):
        junction = world.network.junctions[junction_id]
        if hasattr(world.controller, "explain"):
            return world.controller.explain(junction, self.tick)
        # The fixed timer looks at no traffic; only the queues are worth showing.
        return [{
            "phase": phase,
            "queue": sum(len(world.network.lanes[i].queue) for i in lane_ids),
            "pressure": None,
            "waiting_s": 0,
            "held": False,
        } for phase, lane_ids in junction.phases.items()]

    def _vehicle(self, vehicle, lane, position, state):
        following = vehicle.route_index + 1
        return {
            "id": vehicle.id,
            "type": vehicle.type,
            "lane": lane.id,
            "next": vehicle.route[following] if following < len(vehicle.route) else None,
            "pos_m": max(position, 0),
            "state": state,
        }

    def network(self):
        net = self.worlds["adaptive"].network
        return {
            "junctions": [{"id": j.id, "row": j.row, "col": j.col} for j in net.junctions.values()],
            "lanes": [{
                "id": lane.id,
                "from": lane.id.split("_")[0],
                "to": lane.junction_id,
                "side": lane.side,
                "kind": lane.kind,
                "length_m": lane.length_m,
                "capacity": lane.capacity,
            } for lane in net.lanes.values()],
        }
