# Benchmarks

30 seeds, 300 s warm-up, 3600 s measured. Values are means per run.

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) |
|---|---|---|---|---|---|---|
| normal | fixed | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 |
| normal | max_pressure | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| normal | no_guard | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| rush | fixed | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 |
| rush | max_pressure | 212.34 | 5796.1 | 11933.9 | 0.00 | 0.00 |
| rush | no_guard | 216.64 | 5773.1 | 13023.0 | 0.00 | 0.00 |
| block | fixed | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 |
| block | max_pressure | 88.96 | 5174.8 | 269.7 | 0.00 | 0.00 |
| block | no_guard | 88.73 | 5175.1 | 287.1 | 0.00 | 0.00 |
| ambulance | fixed | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 |
| ambulance | max_pressure | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |
| ambulance | no_guard | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |

## Delay difference, max_pressure minus fixed (95% CI)

- normal: -19.31 s +/- 0.65
- rush: +1.37 s +/- 4.00
- block: -16.65 s +/- 0.77
- ambulance: -17.68 s +/- 0.69
