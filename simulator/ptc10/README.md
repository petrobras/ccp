# ASME PTC 10 Type 2 Performance Test Simulator (`STC-380`)

Self-contained, offline browser simulator (`simulator/ptc10_simulator.html`) for teaching **ASME PTC 10 Type 2** closed-loop centrifugal compressor shop performance testing, balance-piston recirculation diagnostics, gas-mixture similarity tuning, and pre-surge flow-oscillation detection.

## Architecture

- **`inputs/stc380_spec.json`** — De-identified 6-stage straight-through barrel compressor (`STC-380`) specification, contract natural-gas guarantee (`18.0 bara`, `36.0 °C`, `11,800 RPM`, `9,000 m³/h`, `188.0 kJ/kg`, `83.5%`), and closed-loop test-stand geometry (`FE-101`, `FE-102`, `HV-101`, `E-101`, `CO₂ / R134a / N₂` gas manifold).
- **`export_data.py`** — Precomputes expected multi-speed contract curves, surge line, ternary test-gas (`CO₂ / R134a / N₂`) & contract-gas real-gas EOS lookup grids, and a `ccp.StraightThrough` reference conversion check into `data/sim_data.json`.
- **`src/engine.js`** — Real-time closed-loop ODE solver (suction/discharge plenum inventory conservation, acoustic compressor duct & Greitzer surge limit cycles, pre-surge incipient-stall flow ripples, ISO 5167-2 `D and D/2` orifices `FE-101` & `FE-102`, Martin labyrinth balance-piston flow, Schultz real-gas polytropic conversion, and ASME PTC 10-2022 Colebrook Reynolds correction).
- **`src/presets.js`** — Four machine scenarios (Healthy baseline, Lower efficiency, Higher head, High balance-piston leakage) and two guided tutorials (Surge search, Loop gas & similarity tuning).
- **`src/diagram.js` / `src/charts.js` / `src/ui.js` / `src/index.html` / `src/style.css`** — Interactive P&ID schematic, overlaid HiDPI contract performance map, real-time `FE-101` orifice `ΔP` strip chart, and operator console.
- **`build.py`** — Bundles HTML, CSS, JS, `sim_data.json`, and SIL OFL 1.1 IBM Plex `.woff2` fonts into `simulator/ptc10_simulator.html` with zero external network dependencies.

## Commands

```bash
# 1. Regenerate thermodynamic tables & expected curves (uses ccp + REFPROP/CoolProp)
uv run python simulator/ptc10/export_data.py

# 2. Run automated physics & PTC 10 conversion validation
node simulator/ptc10/test/validate.cjs

# 3. Bundle single standalone HTML file
uv run python simulator/ptc10/build.py
```
