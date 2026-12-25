from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    rows: int = 3
    cols: int = 3
    internal_length_m: int = 210
    internal_capacity: int = 30
    entry_length_m: int = 140
    entry_capacity: int = 20
    speed_mps: int = 10
    arrival_rate: float = 0.12
    p_through: float = 0.70
    p_left: float = 0.15
    yellow_s: int = 3
    all_red_s: int = 2
    saturation_vps: float = 0.5
    block_at: float = 0.85
    clear_at: float = 0.70
    gridlock_after_s: int = 60
    fixed_greens: tuple[int, ...] = (30, 10, 30, 10)
    fixed_offsets: tuple[int, ...] = (0, 21, 42)
    fixed_row_offsets: tuple[int, ...] = (0, 0, 0)
    decision_interval_s: int = 5
    min_green_s: int = 10
    max_green_s: int = 60
    max_wait_s: int = 120
    preempt_timeout_s: int = 60
    spillback_guard: bool = True
    rush_rate: float = 0.22
    switch_margin: float = 10.0
