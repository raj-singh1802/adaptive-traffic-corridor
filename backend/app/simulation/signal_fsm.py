from dataclasses import dataclass


@dataclass
class Signal:
    state: str = "GREEN"
    phase: str = "EW_TL"
    pending: str | None = None
    elapsed: int = -1

    def step(self, requested, override=False):
        if override and self.state != "GREEN":
            self.pending = requested
        if self.state == "GREEN":
            if requested != self.phase:
                self.state = "YELLOW"
                self.pending = requested
                self.elapsed = 0
            else:
                self.elapsed += 1
        elif self.state == "YELLOW":
            self.elapsed += 1
            if self.elapsed >= 3:
                self.state = "ALL_RED"
                self.elapsed = 0
        elif self.state == "ALL_RED":
            self.elapsed += 1
            if self.elapsed >= 2:
                self.state = "GREEN"
                self.phase = self.pending
                self.pending = None
                self.elapsed = 0

    @property
    def green_ticks(self):
        return self.elapsed + 1 if self.state == "GREEN" else 0
