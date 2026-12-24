from collections import deque

from app.simulation.domain import Junction, Lane, Network


def _junction_id(row: int, col: int, cols: int) -> str:
    return f"J{row * cols + col + 1}"


def _upstream(row: int, col: int, side: str, rows: int, cols: int) -> tuple[str, bool]:
    if side == "N":
        if row == 0:
            return f"N{col + 1}", True
        return _junction_id(row - 1, col, cols), False
    if side == "S":
        if row == rows - 1:
            return f"S{col + 1}", True
        return _junction_id(row + 1, col, cols), False
    if side == "E":
        if col == cols - 1:
            return f"E{row + 1}", True
        return _junction_id(row, col + 1, cols), False
    if col == 0:
        return f"W{row + 1}", True
    return _junction_id(row, col - 1, cols), False


def build_network(cfg) -> Network:
    junctions: dict = {}
    lanes: dict = {}

    for row in range(cfg.rows):
        for col in range(cfg.cols):
            junction_id = _junction_id(row, col, cfg.cols)
            lane_ids: dict[tuple[str, str], str] = {}

            for side in ("N", "E", "S", "W"):
                upstream, is_entry = _upstream(row, col, side, cfg.rows, cfg.cols)
                for kind in ("TL", "R"):
                    lane_id = f"{upstream}_{junction_id}_{kind}"
                    lane_ids[(side, kind)] = lane_id
                    lanes[lane_id] = Lane(
                        id=lane_id,
                        junction_id=junction_id,
                        side=side,
                        kind=kind,
                        length_m=cfg.entry_length_m if is_entry else cfg.internal_length_m,
                        capacity=cfg.entry_capacity if is_entry else cfg.internal_capacity,
                        moving=[],
                        queue=deque(),
                        backlog=deque(),
                    )

            phases = {
                "EW_TL": (
                    lane_ids[("E", "TL")],
                    lane_ids[("W", "TL")],
                ),
                "EW_R": (
                    lane_ids[("E", "R")],
                    lane_ids[("W", "R")],
                ),
                "NS_TL": (
                    lane_ids[("N", "TL")],
                    lane_ids[("S", "TL")],
                ),
                "NS_R": (
                    lane_ids[("N", "R")],
                    lane_ids[("S", "R")],
                ),
            }
            junctions[junction_id] = Junction(
                id=junction_id,
                row=row,
                col=col,
                phases=phases,
            )

    return Network(junctions=junctions, lanes=lanes)
