import random


_LEFT = {"E": "N", "N": "W", "W": "S", "S": "E"}
_RIGHT = {"E": "S", "S": "W", "W": "N", "N": "E"}
_DELTA = {"N": (-1, 0), "E": (0, 1), "S": (1, 0), "W": (0, -1)}
_ENTRIES = (
    ("W1", 0, 0, "E"),
    ("W2", 1, 0, "E"),
    ("W3", 2, 0, "E"),
    ("E1", 0, 2, "W"),
    ("E2", 1, 2, "W"),
    ("E3", 2, 2, "W"),
    ("N1", 0, 0, "S"),
    ("N2", 0, 1, "S"),
    ("N3", 0, 2, "S"),
    ("S1", 2, 0, "N"),
    ("S2", 2, 1, "N"),
    ("S3", 2, 2, "N"),
)


class Spawner:
    def __init__(self, cfg, seed, rush=None, rush_side="W"):
        self.rush = rush
        self.rush_side = rush_side
        self.cfg = cfg
        self.rng = random.Random(seed)
        self.next_id = 1

    def _draw_route(self, entry, row, col, heading):
        while True:
            visited: set[str] = set()
            route: list[str] = []
            upstream = entry
            r, c, h = row, col, heading

            while True:
                junction_id = f"J{r * self.cfg.cols + c + 1}"
                visited.add(junction_id)

                u = self.rng.random()
                if u < self.cfg.p_through:
                    turn = "through"
                elif u < self.cfg.p_through + self.cfg.p_left:
                    turn = "left"
                else:
                    turn = "right"

                if turn == "through":
                    new_heading = h
                elif turn == "left":
                    new_heading = _LEFT[h]
                else:
                    new_heading = _RIGHT[h]

                kind = "R" if turn == "right" else "TL"
                route.append(f"{upstream}_{junction_id}_{kind}")

                dr, dc = _DELTA[new_heading]
                nr, nc = r + dr, c + dc
                if not (0 <= nr < self.cfg.rows and 0 <= nc < self.cfg.cols):
                    return tuple(route)

                next_junction_id = f"J{nr * self.cfg.cols + nc + 1}"
                if next_junction_id in visited:
                    break

                upstream = junction_id
                r, c, h = nr, nc, new_heading

    def step(self, t):
        arrivals: list[tuple[int, tuple[str, ...]]] = []

        for entry, row, col, heading in _ENTRIES:
            u = self.rng.random()
            rate = self.cfg.arrival_rate
            if self.rush and entry.startswith(self.rush_side) and self.rush[0] <= t < self.rush[1]:
                rate = self.cfg.rush_rate
            if u < rate:
                route = self._draw_route(entry, row, col, heading)
                arrivals.append((self.next_id, route))
                self.next_id += 1

        return arrivals
