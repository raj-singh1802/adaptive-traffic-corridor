class Preemption:
    def __init__(self, cfg):
        self.cfg = cfg
        self.first_seen = {}

    def requests(self, world, junction, t):
        found = []
        for phase, lane_ids in junction.phases.items():
            for lane_id in lane_ids:
                lane = world.network.lanes[lane_id]
                for v in list(lane.queue) + lane.moving + list(lane.backlog):
                    if v.type != "ambulance":
                        continue
                    since = self.first_seen.setdefault((junction.id, v.id), t)
                    if t - since < self.cfg.preempt_timeout_s:
                        found.append((since, -v.id, phase))
        return [p for _, _, p in sorted(found)]
