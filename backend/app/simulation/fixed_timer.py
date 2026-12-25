class FixedTimer:
    def __init__(self, cfg):
        self.cfg = cfg
        clearance = cfg.yellow_s + cfg.all_red_s
        ew_tl, ew_r, ns_tl, ns_r = cfg.fixed_greens
        self.ew_r_from = ew_tl
        self.ns_tl_from = self.ew_r_from + clearance + ew_r
        self.ns_r_from = self.ns_tl_from + clearance + ns_tl
        self.ew_tl_from = self.ns_r_from + clearance + ns_r
        self.cycle = self.ew_tl_from + clearance

    def requested_phase(self, junction, signal, t) -> str:
        offset = self.cfg.fixed_offsets[junction.col] + self.cfg.fixed_row_offsets[junction.row]
        p = (t - offset) % self.cycle
        if self.ew_r_from <= p < self.ns_tl_from:
            return "EW_R"
        if self.ns_tl_from <= p < self.ns_r_from:
            return "NS_TL"
        if self.ns_r_from <= p < self.ew_tl_from:
            return "NS_R"
        return "EW_TL"
