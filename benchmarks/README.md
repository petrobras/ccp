# ccp Benchmarks

Micro- and pipeline-level benchmarks built on `pytest-benchmark`.

`pytest.ini` restricts default test discovery to `ccp/`, so regular
`uv run pytest` runs do not execute benchmarks.

## Running

```bash
# Fast benchmark tier (skips slow compressor / evaluation / Bayesian MCMC / raster OCR runs)
uv run pytest benchmarks/ -m "not slow"

# Full benchmark suite (default EOS: REFPROP if available, else HEOS)
uv run pytest benchmarks/

# Run a single module or filter by keyword / marker
uv run pytest benchmarks/bench_state.py
uv run pytest benchmarks/ -k "impeller and not parallel"
uv run pytest benchmarks/ -m parallel

# Choose an alternative EOS (REFPROP, HEOS, PR, SRK)
uv run pytest benchmarks/bench_state.py --eos HEOS
```

> Do not pass `-n` (`pytest-xdist`) when running benchmarks — timing requires
> single-process execution.

## Tracking History & Comparing Commits

`pytest-benchmark` saves JSON snapshots under `.benchmarks/` (gitignored),
tagged with the git commit SHA, branch, Python version, and machine metadata:

```bash
# Save a baseline on main (or autosave every run with --benchmark-autosave)
uv run pytest benchmarks/ -m "not slow" --benchmark-save=main

# After making changes on a branch, compare against the baseline
uv run pytest benchmarks/ -m "not slow" --benchmark-compare=main

# List saved runs and compare any two historical runs (optionally with a histogram)
uv run pytest-benchmark list
uv run pytest-benchmark compare 0001 0005
uv run pytest-benchmark compare 0001 0005 --histogram=.benchmarks/hist
```

## Suite Layout

| File | Scope |
|---|---|
| `bench_state.py` | `State` creation, `(p, T)` / `(p, h)` / `(p, s)` / `(rho, T)` flashes, EOS comparison, `saturate_with_water` |
| `bench_point.py` | `Point` creation, polytropic head methods, `Point.convert_from`, `Curve` interpolation & I/O, `solve_monotone` |
| `bench_impeller.py` | `Impeller.load_from_engauge_csv`, `convert_from` (serial & warm pool), `point()` cached/uncached, `curve()`, `pickle`, `save`/`load` |
| `bench_compressor.py` | `Point1Sec`, `PointFirstSection`, `StraightThrough`, `BackToBack` conversion, operating points, speed matching, `save`/`load` |
| `bench_evaluation.py` | `fluctuation_data`, `filter_data`, `Evaluation` init & `calculate_points` (serial & parallel, direct flow & `delta_p`), `save`/`load` |
| `bench_flow_meters.py` | `FlowOrifice` (upstream/downstream, tappings) and `FlowCone` (uncalibrated, callable `C`, table `C`) |
| `bench_surrogate.py` | `_GPSurrogate.fit`, vector prediction, map conversion, `Impeller.convert_from(method="gp_surrogate")` |
| `bench_analytics.py` | `change_points`, `theil_sen`, `analyse_trends`, `Reconciliation`, `Fleet` setup/diagnostics and optional PyMC `fit` |
| `bench_digitize.py` | `digitize_pdf` vector (`auto`) & raster OCR (`raster`) pipelines, `DigitizedDocument` dict roundtrip |

## Notes

- **Input perturbation:** Thermodynamic benchmarks perturb inputs deterministically
  on every round via `benchmarks._helpers.perturb` so REFPROP's single-entry
  last-flash cache cannot under-report flash costs.
- **Markers:** `slow`, `parallel`, `bayes` (needs `[bayes]` extra), `digitize`
  (needs `[digitize]` extra + `tesseract`).
