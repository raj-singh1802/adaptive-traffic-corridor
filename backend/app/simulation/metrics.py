class Metrics:
    def __init__(self, cfg, events):
        self.cfg = cfg
        self.events = events
        self.generated = 0
        self.total_stopped_s = 0
        self.max_queue = 0
        self.blocked_lane_seconds = 0
        self.gridlock_count = 0
        self._cycle_run = 0
        self._cycle_counted = False

    def record_arrivals(self, count):
        self.generated += count

    def _find_cycle(self, network):
        edges = {}
        for lane_id, lane in network.lanes.items():
            if lane.occupancy_count < lane.capacity or not lane.queue:
                continue
            head = lane.queue[0]
            if head.route_index + 1 >= len(head.route):
                continue
            next_lane_id = head.route[head.route_index + 1]
            next_lane = network.lanes[next_lane_id]
            if next_lane.occupancy_count >= next_lane.capacity:
                edges[lane_id] = next_lane_id

        for start_id in network.lanes:
            if start_id not in edges:
                continue
            cycle = [start_id]
            current = edges[start_id]
            while current is not None and current not in cycle:
                cycle.append(current)
                current = edges.get(current)
            if current == start_id:
                return cycle

        return None

    def update(self, t, network):
        for lane in network.lanes.values():
            for vehicle in lane.queue:
                vehicle.stopped_s += 1
                self.total_stopped_s += 1
            for vehicle in lane.backlog:
                vehicle.stopped_s += 1
                self.total_stopped_s += 1
            self.max_queue = max(self.max_queue, len(lane.queue))
            if lane.blocked:
                self.blocked_lane_seconds += 1

        cycle = self._find_cycle(network)
        if cycle is None:
            self._cycle_run = 0
            self._cycle_counted = False
        else:
            self._cycle_run += 1
            if self._cycle_run >= self.cfg.gridlock_after_s and not self._cycle_counted:
                self.gridlock_count += 1
                self.events.append({"type": "GRIDLOCK", "tick": t, "lanes": cycle})
                self._cycle_counted = True

    def summary(self, network, finished):
        in_network = sum(lane.occupancy_count for lane in network.lanes.values())
        backlog = sum(len(lane.backlog) for lane in network.lanes.values())
        mean_delay_s = (
            0 if self.generated == 0 else round(self.total_stopped_s / self.generated, 2)
        )
        return {
            "generated": self.generated,
            "finished": finished,
            "in_network": in_network,
            "backlog": backlog,
            "mean_delay_s": mean_delay_s,
            "max_queue": self.max_queue,
            "blocked_lane_seconds": self.blocked_lane_seconds,
            "gridlock_count": self.gridlock_count,
        }
