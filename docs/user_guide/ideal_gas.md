(ideal_gas)=
# Ideal gas model

```{warning}
This model exists only to replicate studies, vendor calculations and legacy
spreadsheets that assume ideal gas behavior. REFPROP (or another real-gas EOS)
provides much better and more accurate property models and should be preferred
for real analyses.
```

**Notation:** Lowercase $\class{sym-h}{h}$ denotes specific enthalpy (J/kg) and
uppercase $\class{sym-head}{H}$ denotes polytropic head (J/kg);
$\class{sym-rgas}{R} = \class{sym-ru}{R_u}/\class{sym-m}{M}$ is the specific gas
constant of the mixture, distinct from the universal constant
$\class{sym-ru}{R_u} = 8.31446261815324\;\text{J/(mol}\cdot\text{K)}$;
$\class{sym-k}{k} = \class{sym-cp}{c_p}/\class{sym-cv}{c_v}$ equals the
isentropic volume exponent $\class{sym-kv}{k_v}$ when $\class{sym-z}{Z} = 1$,
but diverges from $\class{sym-kv}{k_v}$ for a real gas.

```{raw} html
<div class="eq-hover-hint">
  <span>Hover any underlined symbol or highlighted equation term for its definition, units, and source line — or open <strong>? Symbols</strong> at bottom-right.</span>
</div>
```

---

## 1. Selecting the model

```{code-block} python
import ccp

Q_ = ccp.Q_
fluid = {"Methane": 0.9, "Ethane": 0.06, "CarbonDioxide": 0.04}

# Z = 1, cp(T) from the ideal-gas part of each component
suc = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal")

# Z = 1, constant k
suc = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal:k=1.3")

# Default for the states created from now on
ccp.config.EOS = "ideal"
```

```{raw} html
<div class="station-strip" aria-label="EOS propagation across ccp objects">
  <span class="station-node"><strong>State</strong>(EOS="ideal")</span>
  <span class="station-arrow">→</span>
  <span class="station-node"><strong>disch</strong> / copy / pickle</span>
  <span class="station-arrow">→</span>
  <span class="station-node"><strong>Point</strong> &amp; <strong>Curve</strong></span>
  <span class="station-arrow">→</span>
  <span class="station-node"><strong>Impeller</strong> &amp; workers</span>
  <span class="station-arrow">→</span>
  <span class="station-node"><strong>Evaluation</strong> data</span>
</div>
```

A state's EOS is fixed when the state is built. The states derived from it
(discharge states, conversions, copies, worker processes, saved points) follow
it, and changing `ccp.config.EOS` only affects new states. A `Point`, `Curve`,
`Impeller` or `Evaluation` cannot combine an ideal gas with another model, and an
`Evaluation` of ideal gas impellers also evaluates its operating data as ideal gas.
A real map can still be converted to an ideal gas suction, and the reverse.

Creating an ideal gas state emits a `ccp.state.IdealGasWarning`, normally only once
with the default warning filters. To silence it:

```{code-block} python
import warnings

warnings.filterwarnings("ignore", category=ccp.state.IdealGasWarning)
```

---

## 2. Thermodynamic model

With $\class{sym-xi}{x_i}$ the mole fractions,
$\class{sym-m}{M} = \sum \class{sym-xi}{x_i}\,\class{sym-mi}{M_i}$,
$\class{sym-rgas}{R} = \class{sym-ru}{R_u} / \class{sym-m}{M}$, and
$\class{sym-ru}{R_u} = 8.31446261815324\;\text{J/(mol}\cdot\text{K)}$ for every
fluid:

$$
\class{term-eos-density}{\class{sym-rho}{\rho} = \frac{\class{sym-p}{p}}{\class{sym-rgas}{R}\,\class{sym-temp}{T}}, \qquad \class{sym-z}{Z} = 1},
\qquad
\class{term-mayer}{\class{sym-cv}{c_v} = \class{sym-cp}{c_p} - \class{sym-rgas}{R}, \qquad \class{sym-k}{k} = \frac{\class{sym-cp}{c_p}}{\class{sym-cv}{c_v}}}
$$

**Reference-state note:** `EOS="ideal"` inherits the pure-component reference
state of the source CoolProp fluid, whereas `EOS="ideal:k=<k>"` sets
$\class{sym-h}{h} = \class{sym-s}{s} = 0$ at $\class{sym-t0}{T_0} = 25\,^\circ\text{C}$
($298.15\;\text{K}$) and $\class{sym-p0}{p_0} = 1\;\text{atm}$ ($101\,325\;\text{Pa}$).
Only enthalpy and entropy differences ($\Delta h$, $\Delta s$) are meaningful when
comparing models with different reference states.

`EOS="ideal"`
: The ideal-gas part of each pure component, from CoolProp (`HEOS`) {cite}`coolprop`,
  with mole-fraction weighted molar properties. REFPROP {cite}`refprop` is only
  used for the fluids `HEOS` does not have (`13Butadiene` and `1-Pentene`), so
  thermodynamic properties do not depend on REFPROP being installed.

$$
\class{term-mix-cp}{\class{sym-cp}{c_p} = \frac{1}{\class{sym-m}{M}}\sum \class{sym-xi}{x_i}\,\class{sym-cp0i}{c^0_{p,i}(\class{sym-temp}{T})}},
\qquad
\class{term-mix-h}{\class{sym-h}{h} = \frac{1}{\class{sym-m}{M}}\sum \class{sym-xi}{x_i}\,\class{sym-h0i}{h^0_i(\class{sym-temp}{T})}}
$$

$$
\class{term-mix-s}{\class{sym-s}{s} = \frac{1}{\class{sym-m}{M}}\left(\sum \class{sym-xi}{x_i}\,\class{sym-s0i}{s^0_i(\class{sym-temp}{T}, \class{sym-p0}{p_0})} - \class{sym-ru}{R_u}\sum \class{sym-xi}{x_i}\ln \class{sym-xi}{x_i}\right) - \class{sym-rgas}{R}\ln\frac{\class{sym-p}{p}}{\class{sym-p0}{p_0}}}
$$

`EOS="ideal:k=<k>"`
: Constant $\class{sym-k}{k} > 1$. The composition only supplies $\class{sym-m}{M}$,
  and $\class{sym-h}{h} = \class{sym-s}{s} = 0$ at $\class{sym-t0}{T_0} = 25\,^\circ\text{C}$
  and $\class{sym-p0}{p_0} = 1\;\text{atm}$.

$$
\class{term-constk-cp}{\class{sym-cp}{c_p} = \frac{\class{sym-k}{k}\,\class{sym-rgas}{R}}{\class{sym-k}{k} - 1}},
\qquad
\class{term-constk-h}{\class{sym-h}{h} = \class{sym-cp}{c_p}\left(\class{sym-temp}{T} - \class{sym-t0}{T_0}\right)},
\qquad
\class{term-constk-s}{\class{sym-s}{s} = \class{sym-cp}{c_p}\ln\frac{\class{sym-temp}{T}}{\class{sym-t0}{T_0}} - \class{sym-rgas}{R}\ln\frac{\class{sym-p}{p}}{\class{sym-p0}{p_0}}}
$$

```{raw} html
<figure class="figure-card">
  <div class="figure-header">
    <h3 class="figure-title">Figure 1 · Ideal vs. Real Gas Departure Explorer (90% CH₄ / 6% C₂H₆ / 4% CO₂)</h3>
    <span class="pill-badge">ccp/state.py:1812–2025</span>
  </div>
  <div class="figure-body">
    <div class="controls-bar">
      <div class="seg-group" role="tablist" aria-label="Departure view">
        <button class="seg-btn active" type="button" data-depart-tab="k">Isentropic Exponent k</button>
        <button class="seg-btn" type="button" data-depart-tab="z">Z &amp; Density Ratio</button>
        <button class="seg-btn" type="button" data-depart-tab="head">Compression Head</button>
      </div>
      <div class="preset-row" style="margin-bottom:0;" aria-label="Pressure presets">
        <button class="preset-btn" type="button" data-depart-preset="5">5 bar</button>
        <button class="preset-btn" type="button" data-depart-preset="50">50 bar</button>
        <button class="preset-btn" type="button" data-depart-preset="150">150 bar</button>
      </div>
    </div>
    <div class="slider-grid">
      <div class="slider-card" id="ig-p-card">
        <div class="slider-card-head"><span>Pressure p (at 40 °C)</span><strong id="ig-p-val">50 bar</strong></div>
        <input id="ig-p-input" type="range" min="1" max="200" step="1" value="50" />
      </div>
      <div class="slider-card" id="ig-r-card" style="display:none;">
        <div class="slider-card-head"><span>Pressure ratio r (from 50 bar)</span><strong id="ig-r-val">3.00</strong></div>
        <input id="ig-r-input" type="range" min="1.20" max="4.00" step="0.05" value="3.00" />
      </div>
    </div>
    <svg id="ig-depart-svg" viewBox="0 0 760 275" width="100%" role="img" aria-label="Comparison of ideal gas and real gas HEOS properties versus pressure and pressure ratio"></svg>
    <div class="stat-strip">
      <div class="stat-box"><div class="stat-label" id="ig-d-s1-l">Ideal kv() = cp/cv</div><div class="stat-val" id="ig-d-s1-v">—</div></div>
      <div class="stat-box"><div class="stat-label" id="ig-d-s2-l">HEOS cp / cv</div><div class="stat-val" id="ig-d-s2-v">—</div></div>
      <div class="stat-box"><div class="stat-label" id="ig-d-s3-l">HEOS kv()</div><div class="stat-val" id="ig-d-s3-v">—</div></div>
      <div class="stat-box"><div class="stat-label" id="ig-d-s4-l">HEOS Z</div><div class="stat-val" id="ig-d-s4-v">—</div></div>
    </div>
  </div>
  <figcaption class="figure-caption">
    Precomputed directly from <code>ccp.State(..., EOS="HEOS")</code> and <code>ccp.State(..., EOS="ideal")</code> at 40 °C. Notice how <code>cp/cv</code> and <code>kv()</code> diverge from the pressure-independent ideal value (1.286) as <code>Z</code> drops below 1, causing ideal-gas head to overestimate real-gas head at 50 bar suction.
  </figcaption>
</figure>
```

<details class="deriv-drawer">
<summary class="deriv-summary"><span><span class="deriv-chev">▸</span>Show 2-step derivation: why kv() equals cp/cv for an ideal gas but not for a real gas</span><span class="pill-badge">ccp/state.py:1986–1992</span></summary>
<div class="deriv-body">

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">1</span>Start from the general isentropic volume exponent</div>
  <p>By definition, the isentropic volume exponent relates pressure and specific volume at constant entropy:</p>

$$
\class{term-kv-def}{\class{sym-kv}{k_v} = -\frac{\class{sym-v}{v}}{\class{sym-p}{p}}\left(\frac{\partial \class{sym-p}{p}}{\partial \class{sym-v}{v}}\right)_{\class{sym-s}{s}} = -\frac{\class{sym-cp}{c_p}}{\class{sym-cv}{c_v}}\,\frac{\class{sym-v}{v}}{\class{sym-p}{p}}\left(\frac{\partial \class{sym-p}{p}}{\partial \class{sym-v}{v}}\right)_{\class{sym-temp}{T}}}
$$
</div>

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">2</span>Apply the ideal-gas isothermal derivative</div>
  <p>When $\class{sym-z}{Z} = 1$, $\class{sym-p}{p}\,\class{sym-v}{v} = \class{sym-rgas}{R}\,\class{sym-temp}{T}$, so $(\partial \class{sym-p}{p}/\partial \class{sym-v}{v})_{\class{sym-temp}{T}} = -\class{sym-p}{p}/\class{sym-v}{v}$ and the isothermal factor cancels to $1$, leaving $\class{sym-kv}{k_v} = \class{sym-cp}{c_p}/\class{sym-cv}{c_v} = \class{sym-k}{k}$. For a real gas at elevated pressure, $-(\class{sym-v}{v}/\class{sym-p}{p})(\partial \class{sym-p}{p}/\partial \class{sym-v}{v})_{\class{sym-temp}{T}} \ne 1$, so <code>kv()</code> and <code>cp()/cv()</code> separate.</p>
</div>

</div>
</details>

---

## 3. Polytropic methods and the closed forms

With $\class{sym-r}{r} = \class{sym-p2}{p_2}/\class{sym-p1}{p_1}$,
$\class{sym-sigma}{\sigma} = (\class{sym-k}{k}-1)/(\class{sym-k}{k}\,\class{sym-eta}{\eta})$
and a constant $\class{sym-k}{k}$, the polytropic compression is

$$
\class{term-poly-temp}{\frac{\class{sym-t2}{T_2}}{\class{sym-t1}{T_1}} = \class{sym-r}{r}^{\class{sym-sigma}{\sigma}}},
\qquad
\class{term-poly-head}{\class{sym-head}{H} = \frac{\class{sym-rgas}{R}\,\class{sym-t1}{T_1}}{\class{sym-sigma}{\sigma}}\left(\class{sym-r}{r}^{\class{sym-sigma}{\sigma}} - 1\right) = \class{sym-eta}{\eta}\,\class{sym-cp}{c_p}\left(\class{sym-t2}{T_2} - \class{sym-t1}{T_1}\right)}
$$

```{raw} html
<div class="cv-breakdown">
  <div class="cv-col">
    <div class="cv-col-label">1 · Path Integral</div>
    <div class="cv-col-eq">H = ∫ v dp = η Δh</div>
    <div class="cv-col-note">Exact definition along a constant-efficiency path; requires integrating along the thermodynamic path when cp(T) or Z varies.</div>
  </div>
  <div class="cv-col">
    <div class="cv-col-label">2 · Exact Constant-k Form</div>
    <div class="cv-col-eq">H = (R T₁ / σ)(r^σ − 1)</div>
    <div class="cv-col-note">Reproduced exactly by <code>huntington</code>, <code>schultz</code>, and <code>mallen_saville</code> for constant k; only <code>huntington</code> stays exact for variable cp(T).</div>
  </div>
  <div class="cv-col">
    <div class="cv-col-label">3 · End-State Sandberg–Colby</div>
    <div class="cv-col-eq">H_SC = Δh − ½(T₁ + T₂) Δs</div>
    <div class="cv-col-note">Default in ccp; single-step trapezoidal ∫T ds slightly underpredicts H, while <code>sandberg_colby_multistep</code> cuts the error by ~400×.</div>
  </div>
</div>
```

For `sandberg_colby` {cite}`sandberg2013limitations` with a given discharge state
and constant $\class{sym-k}{k}$, with
$\class{sym-x}{x} = \ln(\class{sym-t2}{T_2}/\class{sym-t1}{T_1})$ and
$\class{sym-eta}{\eta} = \frac{\class{sym-k}{k}-1}{\class{sym-k}{k}}\ln\class{sym-r}{r} / \class{sym-x}{x}$
the true path efficiency:

$$
\class{term-sc-error}{\frac{\class{sym-hsc}{H_{SC}}}{\class{sym-head}{H}} - 1 = -\left[\frac{\class{sym-x}{x}}{2}\class{sym-coth}{\coth\frac{\class{sym-x}{x}}{2}} - 1\right]\frac{1-\class{sym-eta}{\eta}}{\class{sym-eta}{\eta}}}
$$

<details class="deriv-drawer">
<summary class="deriv-summary"><span><span class="deriv-chev">▸</span>Show 3-step derivation: closed-form polytropic head and Sandberg–Colby bias</span><span class="pill-badge">ccp/point.py:2142–2382</span></summary>
<div class="deriv-body">

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">1</span>Integrate the constant-efficiency polytropic path</div>
  <p>With $\class{sym-eta}{\eta} = (\class{sym-v}{v}\,d\class{sym-p}{p})/d\class{sym-h}{h}$, $d\class{sym-h}{h} = \class{sym-cp}{c_p}\,d\class{sym-temp}{T}$, and $\class{sym-v}{v} = \class{sym-rgas}{R}\,\class{sym-temp}{T}/\class{sym-p}{p}$:</p>

$$
\class{term-path-diff}{\frac{d\class{sym-temp}{T}}{\class{sym-temp}{T}} = \frac{\class{sym-rgas}{R}}{\class{sym-cp}{c_p}\,\class{sym-eta}{\eta}}\,\frac{d\class{sym-p}{p}}{\class{sym-p}{p}} = \class{sym-sigma}{\sigma}\,\frac{d\class{sym-p}{p}}{\class{sym-p}{p}}}
$$

  <p>Integrating from $(\class{sym-p1}{p_1}, \class{sym-t1}{T_1})$ to $(\class{sym-p2}{p_2}, \class{sym-t2}{T_2})$ gives $\class{sym-t2}{T_2}/\class{sym-t1}{T_1} = \class{sym-r}{r}^{\class{sym-sigma}{\sigma}}$ and $\class{sym-head}{H} = \class{sym-eta}{\eta}\,\class{sym-cp}{c_p}(\class{sym-t2}{T_2}-\class{sym-t1}{T_1})$.</p>
</div>

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">2</span>Evaluate the single-step Sandberg–Colby head</div>
  <p>Along the path, $\Delta \class{sym-s}{s} = (1 - \class{sym-eta}{\eta})\,\class{sym-cp}{c_p}\,\class{sym-x}{x}$ where $\class{sym-x}{x} = \ln(\class{sym-t2}{T_2}/\class{sym-t1}{T_1})$. Substituting into the trapezoidal rule:</p>

$$
\class{term-sc-trap}{\class{sym-hsc}{H_{SC}} = \class{sym-cp}{c_p}\left(\class{sym-t2}{T_2} - \class{sym-t1}{T_1}\right) - \frac{\class{sym-t1}{T_1} + \class{sym-t2}{T_2}}{2}\left(1 - \class{sym-eta}{\eta}\right)\class{sym-cp}{c_p}\,\class{sym-x}{x}}
$$
</div>

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">3</span>Divide by the exact head to expose the hyperbolic cotangent</div>
  <p>Dividing $\class{sym-hsc}{H_{SC}}$ by $\class{sym-head}{H} = \class{sym-eta}{\eta}\,\class{sym-cp}{c_p}(\class{sym-t2}{T_2}-\class{sym-t1}{T_1})$ and using $(\class{sym-t2}{T_2}+\class{sym-t1}{T_1})/(\class{sym-t2}{T_2}-\class{sym-t1}{T_1}) = (e^{\class{sym-x}{x}}+1)/(e^{\class{sym-x}{x}}-1) = \class{sym-coth}{\coth(\class{sym-x}{x}/2)}$ yields the exact relative bias:</p>

$$
\class{term-sc-error}{\frac{\class{sym-hsc}{H_{SC}}}{\class{sym-head}{H}} - 1 = -\left[\frac{\class{sym-x}{x}}{2}\class{sym-coth}{\coth\frac{\class{sym-x}{x}}{2}} - 1\right]\frac{1-\class{sym-eta}{\eta}}{\class{sym-eta}{\eta}}}
$$
</div>

</div>
</details>

```{raw} html
<figure class="figure-card">
  <div class="figure-header">
    <h3 class="figure-title">Figure 2 · Interactive Polytropic Head &amp; Sandberg–Colby Bias Explorer</h3>
    <span class="pill-badge">ccp/point.py:2142–2382</span>
  </div>
  <div class="figure-body">
    <div class="preset-row" aria-label="Gas presets">
      <button class="preset-btn" type="button" data-poly-preset="air">Air (k = 1.40, r = 4)</button>
      <button class="preset-btn" type="button" data-poly-preset="natgas">Natural gas (k = 1.286, r = 3)</button>
      <button class="preset-btn" type="button" data-poly-preset="co2">CO₂ (k = 1.28, r = 4)</button>
      <button class="preset-btn" type="button" data-poly-preset="heavy">Heavy gas (k = 1.14, r = 5)</button>
    </div>
    <div class="slider-grid">
      <div class="slider-card">
        <div class="slider-card-head"><span>Isentropic ratio k</span><strong id="ig-k-val">1.400</strong></div>
        <input id="ig-k-input" type="range" min="1.10" max="1.67" step="0.005" value="1.400" />
      </div>
      <div class="slider-card">
        <div class="slider-card-head"><span>Pressure ratio r</span><strong id="ig-pr-val">4.00</strong></div>
        <input id="ig-pr-input" type="range" min="1.20" max="6.00" step="0.05" value="4.00" />
      </div>
      <div class="slider-card">
        <div class="slider-card-head"><span>Efficiency η</span><strong id="ig-eta-val">0.80</strong></div>
        <input id="ig-eta-input" type="range" min="0.55" max="0.95" step="0.01" value="0.80" />
      </div>
      <div class="slider-card">
        <div class="slider-card-head"><span>Suction T₁</span><strong id="ig-t1-val">300 K</strong></div>
        <input id="ig-t1-input" type="range" min="240" max="400" step="5" value="300" />
      </div>
    </div>
    <svg id="ig-poly-svg" viewBox="0 0 760 270" width="100%" role="img" aria-label="Closed-form polytropic head and single-step Sandberg-Colby relative error versus pressure ratio"></svg>
    <div class="stat-strip">
      <div class="stat-box"><div class="stat-label">Exponent σ</div><div class="stat-val" id="ig-p-sigma">—</div></div>
      <div class="stat-box"><div class="stat-label">Discharge T₂</div><div class="stat-val" id="ig-p-t2">—</div></div>
      <div class="stat-box"><div class="stat-label">Exact head H</div><div class="stat-val" id="ig-p-head">—</div></div>
      <div class="stat-box"><div class="stat-label">H_SC / H − 1</div><div class="stat-val" id="ig-p-err">—</div></div>
    </div>
  </div>
  <figcaption class="figure-caption">
    Computed live in the browser from the exact constant-k closed form and the Sandberg–Colby error identity. At the default Air preset (k = 1.40, r = 4, η = 0.80), the fixed-discharge-state bias is H_SC / H − 1 = −0.509% (or −0.62% when solving for discharge temperature at fixed efficiency, as in the table below).
  </figcaption>
</figure>
```

Not every polytropic method reproduces the closed form. Deviation in head for
given discharge pressure and efficiency, with a suction at 300 K:

| Method | Constant $k$ ($k = 1.4$, $r = 4$, $\eta = 0.8$) | $c_p(T)$ (methane, $r = 4$, $\eta = 0.8$) | Reference |
|---|---|---|---|
| `huntington` | exact | exact | {cite}`huntington1985` |
| `schultz` | exact | $-2.4 \times 10^{-3}$ | {cite}`schultz1962` |
| `mallen_saville` | exact | $+1.6 \times 10^{-3}$ | {cite}`mallen1977polytropic` |
| `sandberg_colby` (default), `sandberg_colby_f` | $-6.2 \times 10^{-3}$ | $-1.8 \times 10^{-3}$ | {cite}`sandberg2013limitations` |
| `sandberg_colby_multistep` | $-1.5 \times 10^{-5}$ | $-7.6 \times 10^{-6}$ | {cite}`asmePTC10_2022` |

Use `polytropic_method="huntington"` to reproduce a closed-form result. The default
method is deliberately not switched for ideal gas states, so a real versus ideal
comparison changes only the gas model.

The `polytropic_method` argument applies only to the point it is given to. Points
derived from it (`Impeller.convert_from`, `Impeller.point`, `Impeller.curve`, and
`Point.convert_from` without the argument) use `ccp.config.POLYTROPIC_METHOD`, so set
that as well when working with maps or conversions.

---

## 4. Reproducing a study

Constant $c_p$ instead of $k$
: Convert it with the gas constant of the state:

  ```{code-block} python
  s = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal")
  cp = Q_(2200, "J/(kg K)")
  R = s.gas_constant() / s.molar_mass()
  k = (cp / (cp - R)).to("dimensionless").m
  suc = ccp.State(p=s.p(), T=s.T(), fluid=fluid, EOS=f"ideal:k={k}")
  ```

The study gives $k$
: Pass the same value, `EOS="ideal:k=1.27"`, even if `ccp` would calculate another
  one. Otherwise the results will not match the study.

The study gives only the composition, with $k(T)$ varying along the compression
: Use `EOS="ideal"`.

The study gives only the composition, with one $k$ for the whole compression
: Calculate $k$ once at the suction condition and pass the number:

  ```{code-block} python
  s = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal")
  k = s.kv().m
  suc = ccp.State(p=s.p(), T=s.T(), fluid=fluid, EOS=f"ideal:k={k}")
  ```

  The states derived from `suc` keep this $k$. There is no option to calculate it
  inside the EOS string, because a discharge state would then calculate it again
  at its own temperature.

Which $k$ to take from a real-gas EOS
: The ideal-gas $k$ depends only on composition and temperature, and is the one
  consistent with $\class{sym-z}{Z} = 1$. At 1 Pa and 300 K, REFPROP's $c_p/c_v$
  agrees with `EOS="ideal"` to $2 \times 10^{-6}$ for the mixture above. At higher
  pressure, a real-gas state gives different values, and `kv()` is not $c_p/c_v$
  for a real gas. At 40 °C:

  | Pressure | `EOS="ideal"`, `kv()` = $c_p/c_v$ | `EOS="REFPROP"`, $c_p/c_v$ | `EOS="REFPROP"`, `kv()` |
  |---|---|---|---|
  | 5 bar | 1.286 | 1.298 | 1.287 |
  | 50 bar | 1.286 | 1.435 | 1.326 |
  | 150 bar | 1.286 | 1.802 | 1.706 |

  Combining a real-gas $k$ with $\class{sym-z}{Z} = 1$ is not thermodynamically
  consistent. Do it only if the study being replicated did.

A study that only gives the molecular weight
: With constant $k$ the composition only supplies $\class{sym-m}{M}$, so blend any
  two components to match it.

Rounded gas constants
: Sheets using $R_u = 8.314\;\text{J/(mol}\cdot\text{K)}$, or $287\;\text{J/(kg}\cdot\text{K)}$
  with `fluid={"Air": 1}`, only agree with `ccp` to about $6 \times 10^{-5}$ and
  $2 \times 10^{-4}$. For other air compositions, $287\;\text{J/(kg}\cdot\text{K)}$
  differs more because the molar mass differs.

---

## 5. Architecture and source-code map

| Stage / capability | Python symbol | Source location |
|---|---|---|
| EOS string parsing (`"ideal"` / `"ideal:k=<k>"`) | `_parse_ideal_eos` | `ccp/state.py:1731-1744` |
| Ideal-gas state class & warning | `_IdealGasState`, `IdealGasWarning` | `ccp/state.py:1712-1869` |
| Mixture molar mass $M$, $R$, and mixing entropy | `_IdealGasState.set_mole_fractions` | `ccp/state.py:1866-1883` |
| Ideal-gas $c_p(T)$, $h(T)$, $s^0(T, p_0)$ evaluation | `_IdealGasState._ideal_part` | `ccp/state.py:1898-1915` |
| Monotone temperature inversion & flash pairs | `_IdealGasState._flash`, `update` | `ccp/state.py:1917-1993` |
| Dilute-gas viscosity (Herning–Zipperer at 1 Pa) | `_IdealGasState.viscosity` | `ccp/state.py:1994-2011` |
| Guard against mixing ideal & real states | `Point`, `Evaluation` | `ccp/point.py:71-85`, `ccp/evaluation.py:819` |
| Polytropic head methods (`huntington`, `sandberg_colby`, ...) | `head_pol_*`, `eff_pol_*` | `ccp/point.py:1781-2385` |

---

## 6. Live Python walkthrough: quantifying deviation from a real gas

Edit and run the script below directly in the browser (powered by Pyodide +
CoolProp `HEOS`). When running locally with REFPROP installed, replace
`EOS="HEOS"` with `EOS="REFPROP"`.

```{raw} html
<div class="py-runner" data-title="ideal_gas_vs_heos.py">
  <textarea>import warnings

import plotly.graph_objects as go

import ccp

warnings.filterwarnings("ignore", category=ccp.state.IdealGasWarning)

Q_ = ccp.Q_
fluid = {"Methane": 0.9, "Ethane": 0.06, "CarbonDioxide": 0.04}

suc_real = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="HEOS")
suc_ideal = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal")
k_suc = suc_ideal.kv().m
suc_constk = ccp.State(
    p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS=f"ideal:k={k_suc}"
)

ratios = [1.5, 2.0, 2.5, 3.0, 3.5, 4.0]
h_real, h_ideal, h_constk = [], [], []

for r in ratios:
    kw = dict(
        disch_p=Q_(50 * r, "bar"),
        eff=0.8,
        flow_m=Q_(10, "kg/s"),
        speed=Q_(9000, "RPM"),
        b=0.01,
        D=0.3,
        polytropic_method="huntington",
    )
    pt_r = ccp.Point(suc=suc_real, **kw)
    pt_i = ccp.Point(suc=suc_ideal, **kw)
    pt_k = ccp.Point(suc=suc_constk, **kw)
    h_real.append(pt_r.head.to("kJ/kg").m)
    h_ideal.append(pt_i.head.to("kJ/kg").m)
    h_constk.append(pt_k.head.to("kJ/kg").m)

dev_3 = (h_real[3] / h_ideal[3] - 1) * 100
print(f"At r = 3.0 (50 -> 150 bar): HEOS = {h_real[3]:.2f} kJ/kg, ideal = {h_ideal[3]:.2f} kJ/kg")
print(f"Real vs. ideal head deviation: {dev_3:+.2f}%")

fig = go.Figure()
fig.add_trace(go.Scatter(x=ratios, y=h_real, name="HEOS (real gas)", mode="lines+markers"))
fig.add_trace(go.Scatter(x=ratios, y=h_ideal, name="ideal cp(T)", mode="lines+markers"))
fig.add_trace(
    go.Scatter(
        x=ratios,
        y=h_constk,
        name=f"ideal:k={k_suc:.3f}",
        mode="lines+markers",
        line=dict(dash="dash"),
    )
)
fig.update_layout(
    title="Polytropic head: real gas (HEOS) vs. ideal gas models",
    xaxis_title="Pressure ratio r = p₂ / p₁",
    yaxis_title="Polytropic head (kJ/kg)",
)
fig.show()</textarea>
</div>
```

---

## 7. Limits

- `p_critical`, `T_critical`, `conductivity`, `plot_envelope`,
  `get_coolprop_state` and the raw CoolProp methods (`hmass`,
  `first_partial_deriv`, ...) raise `NotImplementedError`. Use the `ccp.State`
  properties (`h()`, `cp()`, `kv()`, ...).
- `h` depends on $T$ only, so the pair $(T, h)$ does not define a state and raises
  `ValueError`.
- The only phase is `"gas"`. Conditions where a real fluid would condense are still
  a gas.
- The viscosity is a dilute-gas estimate, independent of pressure (pure-component
  values at 1 Pa mixed with the Herning–Zipperer rule), used for the Reynolds
  number. `HEOS` has a viscosity model for only some fluids, and REFPROP supplies
  the others when it is installed (for example `CarbonMonoxide`, `Ethylene`, the
  butenes, `Neopentane`, `Isohexane`, `SulfurDioxide`). Without a model, the
  viscosity and the Reynolds number are `NaN`, with a warning, and conversions with
  `reynolds_correction` fail to converge.
- `13Butadiene` and `1-Pentene` need REFPROP.
- The ideal-gas heat capacity correlations are only refused when $c_p \le R$: stay
  within their ordinary temperature range.
- `ccp.config.POLYTROPIC_METHOD` set under the main guard does not reach the pool
  workers, which matters when loading maps and for conversions with the default
  speed. Set it at the top level of the script or use
  `ccp.config.PARALLEL = False`.

---

## 8. References

```{bibliography}
:filter: docname in docnames
```

```{raw} html
<script src="../_static/ideal-gas.js"></script>
<script src="../_static/ccp-pyodide.js"></script>
```
