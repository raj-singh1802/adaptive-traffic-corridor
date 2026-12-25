# Benchmarks

30 seeds, 300 s warm-up, 3600 s measured. Values are means per run.

- fixed_start: the untuned starting plan.
- fixed_tuned: plan from scripts/tune_fixed.py (one for rush hour, one for all other scenarios).
- max_pressure and no_guard: not tuned.

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) |
|---|---|---|---|---|---|---|
| normal | fixed_start | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 |
| normal | fixed_tuned | 97.23 | 5177.0 | 274.5 | 0.00 | 0.00 |
| normal | max_pressure | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| normal | no_guard | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| rush | fixed_start | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 |
| rush | fixed_tuned | 115.99 | 6194.1 | 3738.2 | 0.00 | 0.00 |
| rush | max_pressure | 212.34 | 5796.1 | 11933.9 | 0.00 | 0.00 |
| rush | no_guard | 216.64 | 5773.1 | 13023.0 | 0.00 | 0.00 |
| block | fixed_start | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 |
| block | fixed_tuned | 104.14 | 5177.0 | 1004.9 | 0.00 | 0.00 |
| block | max_pressure | 88.96 | 5174.8 | 269.7 | 0.00 | 0.00 |
| block | no_guard | 88.73 | 5175.1 | 287.1 | 0.00 | 0.00 |
| ambulance | fixed_start | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 |
| ambulance | fixed_tuned | 97.50 | 5187.4 | 297.8 | 0.00 | 68.04 |
| ambulance | max_pressure | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |
| ambulance | no_guard | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |

## Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -14.52 s +/- 0.46
- rush: +96.35 s +/- 4.67
- block: -15.18 s +/- 0.94
- ambulance: -13.29 s +/- 0.51
