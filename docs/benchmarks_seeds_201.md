# Benchmarks

Seeds 201-230, 300 s warm-up, 3600 s measured. Values are means per run except longest wait, which is the worst seen.

- fixed_start: the untuned starting plan.
- fixed_tuned: plan from scripts/tune_fixed.py (one for rush hour, one for all other scenarios).
- max_pressure and no_guard: setting chosen by scripts/tune_max_pressure.py on seeds 101-110.

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) | Longest wait (s) |
|---|---|---|---|---|---|---|---|
| normal | fixed_start | 102.47 | 5206.2 | 80.3 | 0.00 | 0.00 | - |
| normal | fixed_tuned | 98.64 | 5196.3 | 479.0 | 0.00 | 0.00 | - |
| normal | max_pressure | 75.01 | 5203.7 | 5.2 | 0.00 | 0.00 | 146 |
| normal | no_guard | 75.01 | 5203.7 | 5.2 | 0.00 | 0.00 | 146 |
| rush | fixed_start | 213.07 | 5854.1 | 10076.1 | 0.00 | 0.00 | - |
| rush | fixed_tuned | 117.45 | 6209.7 | 3976.3 | 0.00 | 0.00 | - |
| rush | max_pressure | 112.91 | 6167.8 | 2732.6 | 0.00 | 0.00 | 151 |
| rush | no_guard | 112.58 | 6169.6 | 2746.2 | 0.00 | 0.00 | 152 |
| block | fixed_start | 106.12 | 5206.2 | 399.9 | 0.00 | 0.00 | - |
| block | fixed_tuned | 106.33 | 5195.9 | 1273.6 | 0.00 | 0.00 | - |
| block | max_pressure | 78.95 | 5202.4 | 187.8 | 0.00 | 0.00 | 148 |
| block | no_guard | 79.31 | 5202.9 | 187.7 | 0.00 | 0.00 | 152 |
| ambulance | fixed_start | 102.34 | 5217.1 | 81.6 | 0.00 | 19.85 | - |
| ambulance | fixed_tuned | 98.97 | 5206.8 | 499.7 | 0.00 | 66.71 | - |
| ambulance | max_pressure | 76.48 | 5211.3 | 2.7 | 0.00 | 5.03 | 166 |
| ambulance | no_guard | 76.48 | 5211.3 | 2.7 | 0.00 | 5.03 | 166 |

## Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -23.63 s +/- 0.83
- rush: -4.54 s +/- 1.70
- block: -27.39 s +/- 1.23
- ambulance: -22.50 s +/- 0.78
