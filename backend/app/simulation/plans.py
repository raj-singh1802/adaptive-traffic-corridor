from dataclasses import replace

# Fixed-timer plans found by scripts/tune_fixed.py: (greens, column offset, row offset).
FIXED_PLANS = {
    "normal": ((20, 10, 20, 10), 21, 21),
    "rush": ((50, 10, 35, 10), 14, 19),
}


def fixed_config(cfg, name):
    greens, dx, dy = FIXED_PLANS[name]
    return replace(
        cfg,
        fixed_greens=greens,
        fixed_offsets=tuple(col * dx for col in range(cfg.cols)),
        fixed_row_offsets=tuple(row * dy for row in range(cfg.rows)),
    )
