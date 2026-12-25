# Benchmarks

Seeds 1-30, 300 s warm-up, 3600 s measured. Values are means per run except longest wait, which is the worst seen.

- fixed_start: the untuned starting plan.
- fixed_tuned: plan from scripts/tune_fixed.py (one for rush hour, one for all other scenarios).
- max_pressure and no_guard: setting chosen by scripts/tune_max_pressure.py on seeds 101-110.

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) | Longest wait (s) |
|---|---|---|---|---|---|---|---|
| normal | fixed_start | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 | - |
| normal | fixed_tuned | 97.23 | 5177.0 | 274.5 | 0.00 | 0.00 | - |
| normal | max_pressure | 74.29 | 5179.5 | 0.7 | 0.00 | 0.00 | 146 |
| normal | no_guard | 74.29 | 5179.5 | 0.7 | 0.00 | 0.00 | 146 |
| rush | fixed_start | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 | - |
| rush | fixed_tuned | 115.99 | 6194.1 | 3738.2 | 0.00 | 0.00 | - |
| rush | max_pressure | 110.25 | 6151.6 | 2476.2 | 0.00 | 0.00 | 150 |
| rush | no_guard | 110.07 | 6151.4 | 2457.6 | 0.00 | 0.00 | 150 |
| block | fixed_start | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 | - |
| block | fixed_tuned | 104.14 | 5177.0 | 1004.9 | 0.00 | 0.00 | - |
| block | max_pressure | 78.66 | 5179.9 | 186.3 | 0.00 | 0.00 | 146 |
| block | no_guard | 78.98 | 5179.3 | 176.6 | 0.00 | 0.00 | 151 |
| ambulance | fixed_start | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 | - |
| ambulance | fixed_tuned | 97.50 | 5187.4 | 297.8 | 0.00 | 68.04 | - |
| ambulance | max_pressure | 75.91 | 5190.8 | 3.6 | 0.00 | 4.67 | 163 |
| ambulance | no_guard | 75.91 | 5190.8 | 3.6 | 0.00 | 4.67 | 163 |

## Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -22.93 s +/- 0.55
- rush: -5.74 s +/- 0.97
- block: -25.48 s +/- 1.12
- ambulance: -21.59 s +/- 0.75
