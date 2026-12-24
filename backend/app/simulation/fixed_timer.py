class FixedTimer:
    def __init__(self, cfg):
        self.cfg = cfg

    def requested_phase(self, junction, signal, t) -> str:
        p = (t - self.cfg.fixed_offsets[junction.col]) % 100
        if 30 <= p < 45:
            return "EW_R"
        if 45 <= p < 80:
            return "NS_TL"
        if 80 <= p < 95:
            return "NS_R"
        return "EW_TL"
