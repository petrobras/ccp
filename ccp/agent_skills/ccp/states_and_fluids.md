# Thermodynamic States and Fluids

Source: `docs/user_guide/tutorial.ipynb`, `ccp/state.py`, `ccp/config/fluids.py`

## Create a State

```python
import ccp

Q_ = ccp.Q_

fluid = {
    "CarbonDioxide": 0.79585,
    "Nitrogen": 0.16751,
    "Oxygen": 0.02903,
}

suc = ccp.State(fluid=fluid, p=Q_(3, "bar"), T=300)
```

- `fluid` (dict, required keyword): component name → mole fraction. Fractions are normalized automatically, so percentages (summing to 100) work as well.
- Any **two** of `p`, `T`, `h`, `s`, `rho` define the state (e.g. `ccp.State(fluid=fluid, h=..., s=...)` for an isentropic discharge).
- Plain floats are SI: `T=300` means 300 K, `p=101325` means Pa. Use `Q_` for anything else: `T=Q_(40, "degC")`, `p=Q_(30, "bar")`.
- `EOS` (str, optional): `"REFPROP"` (default when available), `"HEOS"` (CoolProp), `"PR"`, `"SRK"`, or the ideal gas models `"ideal"` and `"ideal:k=<k>"` (only to replicate studies that assume ideal gas behavior; real-gas models are much more accurate). The global default is `ccp.config.EOS`; ccp automatically falls back to `"HEOS"` when REFPROP is not installed. A state's EOS is fixed when it is built: changing `ccp.config.EOS` only affects new states.
- `phase` (str, None or False, optional): declaring `"gas"`, `"liquid"`, `"supercritical"`, etc. imposes that phase on every flash. Left as `None` (the default), ccp determines the phase once with an unconstrained flash and then imposes `ccp.config.DEFAULT_PHASE` (`"gas"`) if that reproduces the resolved density; states derived from it by the point solvers inherit the imposed phase, which is what makes point creation and map conversion fast. Two-phase, liquid and dense states that fail the check stay unconstrained. One exception: REFPROP occasionally reports a spurious two-phase flash for dense CO2-rich mixtures outside the envelope (a vanishing quality and two "phases" of the same density); ccp recognises the artifact and imposes the phase, which is also what CoolProp HEOS resolves there. `phase=False` never imposes a phase on that state (legacy behaviour); `ccp.config.DEFAULT_PHASE = None` disables the policy globally.
- A general `state.update(p=..., h=...)` (or `(p, s)`, `(h, s)`) is an equilibrium flash even under an imposed phase, so a state throttled into the phase envelope resolves to the two-phase state; only the discharge closures inside `Point` solve single phase.

## Fluid names

Names are case-insensitive and common aliases are accepted: `"co2"`, `"n2"`, `"o2"`, `"h2s"`, `"methane"`, `"propane"`, `"i-butane"`, `"n-pentane"`, ... The full table is in `ccp.fluid_list` (maps CoolProp names to their accepted aliases). Mixing aliases that resolve to the same component (e.g. `"butane"` and `"n-butane"`) raises an error.

## Properties

All properties are methods that return pint quantities in SI; pass a unit string to convert:

```python
suc.T()  # Quantity in kelvin
suc.p("bar")  # Quantity in bar
suc.p("barg")  # gauge, relative to ccp.config.AMBIENT_PRESSURE
suc.rho()  # kg/m³
suc.h()  # J/kg
suc.s()  # J/(kg·K)
suc.z()  # compressibility factor (dimensionless)
suc.molar_mass("g/mol")
suc.cp()  # J/(kg·K)
suc.cv()
suc.speed_sound()  # m/s
suc.viscosity()  # Pa·s
suc.kinematic_viscosity()
suc.v()  # specific volume m³/kg
suc.p_critical(), suc.T_critical()
```

Take the magnitude with `.m` or `.magnitude`: `suc.rho().m`.

On ideal gas states, `p_critical`, `T_critical`, `conductivity`, `plot_envelope` and the raw CoolProp methods (`hmass`, `first_partial_deriv`, ...) raise `NotImplementedError`: an ideal gas has no critical point or phase envelope.

## Update a state in place

```python
suc.update(p=Q_(5, "bar"), T=Q_(50, "degC"))
```

## Phase envelope

```python
fig = suc.plot_envelope()  # plotly Figure with the P-T envelope
fig = suc.plot_point(fig=fig)  # mark the state point on the envelope
```

## Water saturation

To saturate a dry gas composition with water at `(T, p)` (e.g. VRU suction):

```python
dry = {"Methane": 0.9, "Ethane": 0.1}
wet = ccp.saturate_with_water(dry, T=Q_(36, "degC"), p=Q_(1.42, "bar"))
wet_state = ccp.State.water_saturated(
    fluid=dry, T=Q_(36, "degC"), p=Q_(1.42, "bar")
)
```

- By default (`enhancement_factor=None`), solves the vapor-liquid fugacity balance ($f_{\text{H}_2\text{O}}^L(T, p) = y_{\text{H}_2\text{O}}\,\phi_{\text{H}_2\text{O}}^V(T, p, \mathbf{y})\,p$) with the chosen `EOS`. Pass `enhancement_factor=1.0` for ideal Dalton/Raoult saturation ($p_{\text{sat}}(T)/p$) or a custom positive factor.
- If `fluid` already contains `"Water"` (or an alias like `"H2O"`), it is stripped with a warning and the dry basis is re-saturated.
- **Limitations**: CoolProp and REFPROP model a single liquid phase (two-phase VLE, not three-phase VLLE with separate aqueous and hydrocarbon liquids). `REFPROP` and `HEOS` use IAPWS-95 for water; `PR` and `SRK` underpredict water vapor pressure by 13–22% near ambient temperature and overpredict water content at high pressure. `plot_envelope()` with water works on `REFPROP`, while CoolProp `HEOS` and cubic `PR`/`SRK` envelope tracers frequently fail or stop early when water is present. A saturated state sits right on the water dew line, so `State.water_saturated` can resolve to $Q \approx 0.999998$ (just inside the two-phase region) at low/moderate pressure.
