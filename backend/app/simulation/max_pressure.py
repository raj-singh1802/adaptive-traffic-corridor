from app.simulation.preemption import Preemption

_LEFT = {"E": "N", "N": "W", "W": "S", "S": "E"}
_RIGHT = {v: k for k, v in _LEFT.items()}
_OPP = {"N": "S", "S": "N", "E": "W", "W": "E"}


class MaxPressure:
    def __init__(self, cfg):
        self.cfg = cfg
        self.override = False
        self.reasons = {}

    def attach(self, world):
        self.world = world
        self.preemption = Preemption(self.cfg)
        self.waiting_since = {}
        cfg = self.cfg
        net = world.network
        by_approach = {(l.junction_id, l.side, l.kind): i for i, l in net.lanes.items()}
        pos = {(j.row, j.col): j.id for j in net.junctions.values()}
        delta = {"N": (-1, 0), "E": (0, 1), "S": (1, 0), "W": (0, -1)}
        through = cfg.p_through / (cfg.p_through + cfg.p_left)
        right = 1 - cfg.p_through - cfg.p_left
        self.downstream = {}
        for lane_id, lane in net.lanes.items():
            j = net.junctions[lane.junction_id]
            heading = _OPP[lane.side]
            if lane.kind == "TL":
                turns = [(heading, through), (_LEFT[heading], 1 - through)]
            else:
                turns = [(_RIGHT[heading], 1.0)]
            out = []
            for new_heading, share in turns:
                dr, dc = delta[new_heading]
                nxt = pos.get((j.row + dr, j.col + dc))
                if nxt:
                    side = _OPP[new_heading]
                    out.append((by_approach[(nxt, side, "TL")], share * (1 - right)))
                    out.append((by_approach[(nxt, side, "R")], share * right))
            self.downstream[lane_id] = out

    def _eligible(self, junction, phase):
        lanes = self.world.network.lanes
        result = []
        for lane_id in junction.phases[phase]:
            lane = lanes[lane_id]
            if not lane.queue:
                continue
            head = lane.queue[0]
            if (self.cfg.spillback_guard and head.route_index + 1 < len(head.route)
                    and lanes[head.route[head.route_index + 1]].blocked):
                continue
            result.append(lane_id)
        return result

    def _pressure(self, junction, phase):
        lanes = self.world.network.lanes
        total = 0.0
        for lane_id in self._eligible(junction, phase):
            out = sum(r * len(lanes[n].queue) for n, r in self.downstream[lane_id])
            total += self.cfg.saturation_vps * (len(lanes[lane_id].queue) - out)
        return round(total, 6)

    def requested_phase(self, junction, signal, t):
        cfg = self.cfg
        self.override = False
        current = signal.phase
        demand = {p: bool(self._eligible(junction, p)) for p in junction.phases}
        for p in junction.phases:
            key = (junction.id, p)
            if (p == current and signal.state == "GREEN") or not demand[p]:
                self.waiting_since.pop(key, None)
            else:
                self.waiting_since.setdefault(key, t)

        requests = self.preemption.requests(self.world, junction, t)
        if requests:
            self.override = True
            self.reasons[junction.id] = "EMERGENCY"
            return requests[0]
        if signal.state != "GREEN":
            return current
        if signal.green_ticks < cfg.min_green_s:
            self.reasons[junction.id] = "MIN_GREEN"
            return current
        others = [p for p in junction.phases if p != current and demand[p]]
        overdue = [p for p in others if t - self.waiting_since[(junction.id, p)] >= cfg.max_wait_s]
        if overdue:
            self.reasons[junction.id] = "STARVATION"
            return min(overdue, key=lambda p: self.waiting_since[(junction.id, p)])
        if others and signal.green_ticks >= cfg.max_green_s:
            self.reasons[junction.id] = "MAX_GREEN"
            return max(others, key=lambda p: self._pressure(junction, p))
        if t % cfg.decision_interval_s:
            return current
        candidates = [p for p in junction.phases if demand[p]]
        if not candidates:
            self.reasons[junction.id] = "NO_DEMAND"
            return current

        def score(phase):
            margin = cfg.switch_margin if phase == current else 0.0
            return self._pressure(junction, phase) + margin, phase == current

        self.reasons[junction.id] = "MAX_PRESSURE"
        return max(candidates, key=score)
