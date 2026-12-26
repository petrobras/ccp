/* Interactive widgets, equation hover tooltips, and symbol drawer for
   docs/user_guide/ideal_gas.md.
   Built strictly on ccp-tokens.css / study-ccp.css semantic variables. */

(function () {
  "use strict";

  /* =========================================================================
     1. SYMBOL_DB and TERM_DB (full-page equation hover tooltips & ? Symbols)
     ========================================================================= */

  const SYMBOL_DB = {
    "sym-xi": {
      sym: "x_i",
      cat: "Mixture",
      unit: "mol/mol",
      desc: "Mole fraction of component i in the gas mixture (sum of x_i = 1).",
      ideal: "Used for molar-mass, cp, h, and ideal mixing entropy weighting.",
      code: "self._components (ccp/state.py:1872-1876)",
    },
    "sym-m": {
      sym: "M",
      cat: "Mixture",
      unit: "kg/mol",
      desc: "Mixture molar mass, weighted by component mole fractions.",
      ideal: "M = Σ x_i · M_i",
      code: "state.molar_mass() (ccp/state.py:1877-1880)",
    },
    "sym-mi": {
      sym: "M_i",
      cat: "Mixture",
      unit: "kg/mol",
      desc: "Pure-component molar mass of species i from CoolProp/REFPROP.",
      ideal: "Fixed constant per species.",
      code: "source.molar_mass() (ccp/state.py:1878)",
    },
    "sym-ru": {
      sym: "R_u",
      cat: "State",
      unit: "J/(mol·K)",
      desc: "Universal molar gas constant (distinct from specific gas constant R = R_u / M).",
      ideal: "CODATA exact: 8.31446261815324 J/(mol·K)",
      code: "_R_MOLAR / state.gas_constant() (ccp/state.py:1721)",
    },
    "sym-rgas": {
      sym: "R",
      cat: "State",
      unit: "J/(kg·K)",
      desc: "Specific gas constant of the mixture, R = R_u / M (distinct from universal R_u).",
      ideal: "Ideal gas: c_p − c_v = R",
      code: "self._R (ccp/state.py:1881)",
    },
    "sym-rho": {
      sym: "ρ",
      cat: "State",
      unit: "kg/m³",
      desc: "Mass density of the gas.",
      ideal: "Ideal gas: ρ = p / (R · T)",
      code: "state.rho() (ccp/state.py:1836, 1978)",
    },
    "sym-p": {
      sym: "p",
      cat: "State",
      unit: "Pa (abs)",
      desc: "Absolute static pressure.",
      ideal: "All ccp State objects store absolute pressure internally.",
      code: "state.p() (ccp/state.py:1834)",
    },
    "sym-temp": {
      sym: "T",
      cat: "State",
      unit: "K",
      desc: "Absolute static temperature.",
      ideal: "For an ideal gas, h and c_p depend on T only.",
      code: "state.T() (ccp/state.py:1835)",
    },
    "sym-z": {
      sym: "Z",
      cat: "State",
      unit: "—",
      desc: "Compressibility factor Z = p / (ρ R T).",
      ideal: "Identically 1 for EOS='ideal' and EOS='ideal:k=...'.",
      code: "state.z() (ccp/state.py:1831, 1841)",
    },
    "sym-cp": {
      sym: "c_p",
      cat: "Thermodynamics",
      unit: "J/(kg·K)",
      desc: "Specific isobaric heat capacity (∂h/∂T)_p.",
      ideal: "Constant k: c_p = k R / (k − 1); EOS='ideal': c_p(T) from HEOS.",
      code: "state.cp() (ccp/state.py:1839, 1900-1914)",
    },
    "sym-cv": {
      sym: "c_v",
      cat: "Thermodynamics",
      unit: "J/(kg·K)",
      desc: "Specific isochoric heat capacity (∂u/∂T)_v.",
      ideal: "Ideal gas (Mayer's relation): c_v = c_p − R.",
      code: "state.cv() (ccp/state.py:1840, 1989)",
    },
    "sym-k": {
      sym: "k",
      cat: "Thermodynamics",
      unit: "—",
      desc: "Isentropic / heat-capacity ratio c_p / c_v. Equals kv() for an ideal gas, but diverges from kv() for a real gas.",
      ideal: "k = c_p / c_v > 1",
      code: "state.kv() (ccp/state.py:1986)",
    },
    "sym-kv": {
      sym: "k_v",
      cat: "Thermodynamics",
      unit: "—",
      desc: "Isentropic volume exponent −(v/p)(∂p/∂v)_s. Equals c_p/c_v only when Z = 1.",
      ideal: "Ideal gas: k_v = k = c_p / c_v; real gas: k_v != c_p / c_v.",
      code: "state.kv() / _dpdv_s (ccp/state.py:1991)",
    },
    "sym-cp0i": {
      sym: "c⁰_{p,i}(T)",
      cat: "Thermodynamics",
      unit: "J/(mol·K)",
      desc: "Pure-component ideal-gas molar isobaric heat capacity of species i at temperature T.",
      ideal: "Evaluated from CoolProp HEOS (or REFPROP fallback) cp0molar().",
      code: "source.cp0molar() (ccp/state.py:1908)",
    },
    "sym-h": {
      sym: "h",
      cat: "Thermodynamics",
      unit: "J/kg",
      desc: "Specific enthalpy (distinct from polytropic head H). Depends on T only for an ideal gas.",
      ideal: "Constant k: h = c_p (T − T_0); EOS='ideal': Σ x_i h⁰_i(T) / M.",
      code: "state.h() (ccp/state.py:1837, 1909)",
    },
    "sym-h0i": {
      sym: "h⁰_i(T)",
      cat: "Thermodynamics",
      unit: "J/mol",
      desc: "Pure-component ideal-gas molar enthalpy of species i at temperature T using the source fluid's reference state.",
      ideal: "Only enthalpy differences Δh are meaningful across EOS models.",
      code: "source.hmolar_idealgas() (ccp/state.py:1909)",
    },
    "sym-s": {
      sym: "s",
      cat: "Thermodynamics",
      unit: "J/(kg·K)",
      desc: "Specific entropy, including ideal mixing entropy and pressure term −R ln(p/p_0).",
      ideal: "ds = c_p dT/T − R dp/p",
      code: "state.s() (ccp/state.py:1838, 1988)",
    },
    "sym-s0i": {
      sym: "s⁰_i(T, p_0)",
      cat: "Thermodynamics",
      unit: "J/(mol·K)",
      desc: "Pure-component ideal-gas molar entropy of species i at temperature T and reference pressure p_0.",
      ideal: "Combined with ideal mixing term −R_u Σ x_i ln(x_i).",
      code: "source.smolar_idealgas() (ccp/state.py:1910)",
    },
    "sym-p0": {
      sym: "p_0",
      cat: "State",
      unit: "Pa",
      desc: "Reference pressure for entropy evaluation: 1 atm = 101 325 Pa.",
      ideal: "_P_REF = Q_(1, 'atm').to('pascal').m",
      code: "_P_REF (ccp/state.py:1722)",
    },
    "sym-t0": {
      sym: "T_0",
      cat: "State",
      unit: "K",
      desc: "Reference temperature for constant-k enthalpy and entropy: 25 °C = 298.15 K.",
      ideal: "h = s = 0 at (T_0, p_0) for EOS='ideal:k=<k>'.",
      code: "_T_REF (ccp/state.py:1723)",
    },
    "sym-v": {
      sym: "v",
      cat: "State",
      unit: "m³/kg",
      desc: "Specific volume, v = 1 / ρ.",
      ideal: "Ideal gas: v = R T / p",
      code: "state.v() (ccp/state.py)",
    },
    "sym-r": {
      sym: "r",
      cat: "Polytropic",
      unit: "—",
      desc: "Compression pressure ratio p_2 / p_1.",
      ideal: "r = disch.p() / suc.p()",
      code: "point.pressure_ratio (ccp/point.py)",
    },
    "sym-p1": {
      sym: "p_1",
      cat: "Polytropic",
      unit: "Pa",
      desc: "Suction (inlet) absolute pressure.",
      ideal: "Station 1 of the compression path.",
      code: "suc.p() (ccp/point.py)",
    },
    "sym-p2": {
      sym: "p_2",
      cat: "Polytropic",
      unit: "Pa",
      desc: "Discharge (outlet) absolute pressure.",
      ideal: "Station 2 of the compression path.",
      code: "disch.p() (ccp/point.py)",
    },
    "sym-t1": {
      sym: "T_1",
      cat: "Polytropic",
      unit: "K",
      desc: "Suction (inlet) absolute temperature.",
      ideal: "Station 1 of the compression path.",
      code: "suc.T() (ccp/point.py)",
    },
    "sym-t2": {
      sym: "T_2",
      cat: "Polytropic",
      unit: "K",
      desc: "Discharge (outlet) absolute temperature.",
      ideal: "Constant k: T_2 = T_1 · r^σ.",
      code: "disch.T() (ccp/point.py)",
    },
    "sym-eta": {
      sym: "η",
      cat: "Polytropic",
      unit: "—",
      desc: "Polytropic efficiency along the compression path: η = (v dp) / dh.",
      ideal: "Constant-k path: η = ((k−1)/k) · ln(r) / ln(T_2/T_1).",
      code: "point.eff (ccp/point.py)",
    },
    "sym-sigma": {
      sym: "σ",
      cat: "Polytropic",
      unit: "—",
      desc: "Polytropic temperature-rise exponent σ = (k − 1) / (k η).",
      ideal: "T_2 / T_1 = r^σ; approaches (k−1)/k as η → 1 (isentropic).",
      code: "(k - 1) / (k * eff)",
    },
    "sym-head": {
      sym: "H",
      cat: "Polytropic",
      unit: "J/kg",
      desc: "Exact polytropic head ∫_1^2 v dp (distinct from specific enthalpy h).",
      ideal: "Constant k: H = (R T_1 / σ)(r^σ − 1) = η c_p (T_2 − T_1).",
      code: "point.head / head_pol_huntington (ccp/point.py:2316)",
    },
    "sym-hsc": {
      sym: "H_SC",
      cat: "Deviation",
      unit: "J/kg",
      desc: "Single-step Sandberg–Colby polytropic head: (h_2 − h_1) − ½(T_1 + T_2)(s_2 − s_1).",
      ideal: "Approximates ∫ T ds by the trapezoidal rule in T.",
      code: "head_pol_sandberg_colby (ccp/point.py:2142)",
    },
    "sym-x": {
      sym: "x",
      cat: "Deviation",
      unit: "—",
      desc: "Logarithmic temperature ratio x = ln(T_2 / T_1) = σ ln(r).",
      ideal: "Governs the trapezoidal-rule error in single-step Sandberg–Colby.",
      code: "math.log(T2 / T1)",
    },
    "sym-coth": {
      sym: "coth(x/2)",
      cat: "Deviation",
      unit: "—",
      desc: "Hyperbolic cotangent of x/2, appearing from (T_2 + T_1) / (2 (T_2 − T_1)) · ln(T_2 / T_1).",
      ideal: "Series: (x/2) coth(x/2) ≈ 1 + x²/12 for small x.",
      code: "1 / math.tanh(x / 2)",
    },
  };

  const TERM_DB = {
    "term-eos-density": {
      sym: "Ideal-gas equation of state",
      unit: "Z = 1",
      desc: "Density follows directly from p = ρ R T with compressibility factor fixed at Z = 1.",
      code: "ccp/state.py:1978",
    },
    "term-mayer": {
      sym: "Mayer's relation & isentropic ratio",
      unit: "k = c_p / c_v",
      desc: "For an ideal gas, c_p − c_v = R identically, so c_p / c_v equals the isentropic volume exponent kv().",
      code: "ccp/state.py:1986-1989",
    },
    "term-mix-cp": {
      sym: "Ideal-gas mixture c_p(T)",
      unit: "J/(kg·K)",
      desc: "Mole-fraction weighted sum of pure-component ideal-gas heat capacities divided by mixture molar mass M.",
      code: "_IdealGasState._ideal_part (ccp/state.py:1906-1911)",
    },
    "term-mix-h": {
      sym: "Ideal-gas mixture h(T)",
      unit: "J/kg",
      desc: "Enthalpy of an ideal-gas mixture has zero excess enthalpy of mixing and depends on T only.",
      code: "_IdealGasState._ideal_part (ccp/state.py:1909-1911)",
    },
    "term-mix-s": {
      sym: "Ideal-gas mixture entropy s(T, p)",
      unit: "J/(kg·K)",
      desc: "Pure-component entropies at p_0 plus ideal entropy of mixing (−R_u Σ x_i ln x_i > 0) minus pressure term R ln(p/p_0).",
      code: "_IdealGasState._ideal_part & update (ccp/state.py:1882, 1988)",
    },
    "term-constk-cp": {
      sym: "Constant-k heat capacity",
      unit: "J/(kg·K)",
      desc: "Eliminating c_v = c_p − R from k = c_p / c_v yields c_p = k R / (k − 1), constant for all T and p.",
      code: "_IdealGasState._ideal_part (ccp/state.py:1901)",
    },
    "term-constk-h": {
      sym: "Constant-k enthalpy",
      unit: "J/kg",
      desc: "Linear in temperature with zero reference at T_0 = 25 °C (298.15 K).",
      code: "_IdealGasState._ideal_part (ccp/state.py:1902)",
    },
    "term-constk-s": {
      sym: "Constant-k entropy",
      unit: "J/(kg·K)",
      desc: "Closed-form ideal-gas entropy referenced to T_0 = 25 °C and p_0 = 1 atm.",
      code: "_IdealGasState._ideal_part & update (ccp/state.py:1902, 1988)",
    },
    "term-poly-temp": {
      sym: "Polytropic temperature ratio",
      unit: "dimensionless",
      desc: "Integrating dT/T = σ dp/p along a constant-efficiency, constant-k path gives T_2 / T_1 = r^σ.",
      code: "Exact closed form (huntington reproduces)",
    },
    "term-poly-head": {
      sym: "Closed-form polytropic head",
      unit: "J/kg",
      desc: "Exact integral ∫ v dp along the polytropic path, equal to η Δh = η c_p (T_2 − T_1) for constant k.",
      code: "head_pol_huntington (ccp/point.py:2316)",
    },
    "term-sc-error": {
      sym: "Sandberg–Colby trapezoidal bias",
      unit: "relative error",
      desc: "Single-step Sandberg–Colby approximates ∫ T ds by ½(T_1 + T_2)(s_2 − s_1). Because T(s) is convex, the trapezoid overestimates ∫ T ds and underestimates head H.",
      code: "head_pol_sandberg_colby (ccp/point.py:2142)",
    },
    "term-kv-def": {
      sym: "Isentropic volume exponent definition",
      unit: "dimensionless",
      desc: "General thermodynamic definition of k_v. Only when p v = R T (Z = 1) does −(v/p)(∂p/∂v)_s reduce to c_p / c_v.",
      code: "state.kv() / _dpdv_s (ccp/state.py:1991)",
    },
    "term-path-diff": {
      sym: "Differential polytropic path",
      unit: "dimensionless",
      desc: "Combining η = (v dp)/dh with dh = c_p dT and v = R T / p produces a separable ODE in T and p.",
      code: "Polytropic path definition",
    },
    "term-sc-trap": {
      sym: "Single-step Sandberg–Colby head",
      unit: "J/kg",
      desc: "Replaces the exact Gibbs integral ∫ T ds with the endpoint average temperature ½(T_1 + T_2) Δs.",
      code: "head_pol_sandberg_colby (ccp/point.py:2142)",
    },
  };

  /* =========================================================================
     2. Precomputed exact ccp HEOS vs. Ideal data (CH4 90% / C2H6 6% / CO2 4%)
     ========================================================================= */

  const P_SWEEP = [
    { p: 1, z_heos: 0.99829, k_ideal: 1.2855, cpcv_heos: 1.28796, kv_heos: 1.28576, rho_ratio: 1.00171 },
    { p: 5, z_heos: 0.99147, k_ideal: 1.2855, cpcv_heos: 1.29798, kv_heos: 1.28694, rho_ratio: 1.0086 },
    { p: 10, z_heos: 0.983, k_ideal: 1.2855, cpcv_heos: 1.31098, kv_heos: 1.28885, rho_ratio: 1.01729 },
    { p: 20, z_heos: 0.96626, k_ideal: 1.2855, cpcv_heos: 1.33867, kv_heos: 1.29421, rho_ratio: 1.03492 },
    { p: 35, z_heos: 0.94178, k_ideal: 1.2855, cpcv_heos: 1.38446, kv_heos: 1.3067, rho_ratio: 1.06182 },
    { p: 50, z_heos: 0.91833, k_ideal: 1.2855, cpcv_heos: 1.43533, kv_heos: 1.32556, rho_ratio: 1.08893 },
    { p: 75, z_heos: 0.88257, k_ideal: 1.2855, cpcv_heos: 1.52982, kv_heos: 1.37481, rho_ratio: 1.13306 },
    { p: 100, z_heos: 0.8527, k_ideal: 1.2855, cpcv_heos: 1.63041, kv_heos: 1.45186, rho_ratio: 1.17275 },
    { p: 125, z_heos: 0.83076, k_ideal: 1.2855, cpcv_heos: 1.72557, kv_heos: 1.56189, rho_ratio: 1.20372 },
    { p: 150, z_heos: 0.81819, k_ideal: 1.2855, cpcv_heos: 1.80231, kv_heos: 1.70644, rho_ratio: 1.2222 },
    { p: 175, z_heos: 0.81535, k_ideal: 1.2855, cpcv_heos: 1.85229, kv_heos: 1.8819, rho_ratio: 1.22647 },
    { p: 200, z_heos: 0.82145, k_ideal: 1.2855, cpcv_heos: 1.87538, kv_heos: 2.08018, rho_ratio: 1.21736 },
  ];

  const HEAD_CMP = [
    { r: 1.2, H_ideal_cpT: 27.042, H_ideal_k: 27.047, H_heos: 24.904, T2_ideal_cpT: 56.09, T2_ideal_k: 56.26, T2_heos: 56.6 },
    { r: 1.5, H_ideal_cpT: 62.014, H_ideal_k: 62.068, H_heos: 57.355, T2_ideal_cpT: 76.41, T2_ideal_k: 77.31, T2_heos: 77.67 },
    { r: 2.0, H_ideal_cpT: 110.249, H_ideal_k: 110.541, H_heos: 102.686, T2_ideal_cpT: 103.55, T2_ideal_k: 106.45, T2_heos: 105.98 },
    { r: 2.5, H_ideal_cpT: 150.184, H_ideal_k: 150.897, H_heos: 140.852, T2_ideal_cpT: 125.26, T2_ideal_k: 130.71, T2_heos: 128.78 },
    { r: 3.0, H_ideal_cpT: 184.493, H_ideal_k: 185.779, H_heos: 174.209, T2_ideal_cpT: 143.4, T2_ideal_k: 151.68, T2_heos: 147.9 },
    { r: 3.5, H_ideal_cpT: 214.701, H_ideal_k: 216.679, H_heos: 204.09, T2_ideal_cpT: 158.99, T2_ideal_k: 170.25, T2_heos: 164.41 },
    { r: 4.0, H_ideal_cpT: 241.772, H_ideal_k: 244.537, H_heos: 231.332, T2_ideal_cpT: 172.68, T2_ideal_k: 187.0, T2_heos: 178.93 },
  ];

  function interpTable(rows, xKey, xVal, yKey) {
    if (xVal <= rows[0][xKey]) return rows[0][yKey];
    const last = rows[rows.length - 1];
    if (xVal >= last[xKey]) return last[yKey];
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i];
      const b = rows[i + 1];
      if (xVal >= a[xKey] && xVal <= b[xKey]) {
        const t = (xVal - a[xKey]) / (b[xKey] - a[xKey]);
        return a[yKey] + t * (b[yKey] - a[yKey]);
      }
    }
    return last[yKey];
  }

  /* =========================================================================
     3. Pure closed-form polytropic physics (matches ccp/point.py)
     ========================================================================= */

  function solveClosedFormPolytropic(k, r, eta, T1, Rgas) {
    const sigma = (k - 1.0) / (k * eta);
    const tRatio = Math.pow(r, sigma);
    const T2 = T1 * tRatio;
    const cp = (k * Rgas) / (k - 1.0);
    const head = ((Rgas * T1) / sigma) * (tRatio - 1.0); // J/kg
    const x = Math.log(tRatio);
    let scRelErr = 0.0;
    if (x > 1e-9) {
      const halfX = 0.5 * x;
      const cothHalfX = 1.0 / Math.tanh(halfX);
      scRelErr = -(halfX * cothHalfX - 1.0) * ((1.0 - eta) / eta);
    }
    const headSC = head * (1.0 + scRelErr);
    return { sigma, tRatio, T2, cp, head, headSC, x, scRelErr };
  }

  /* =========================================================================
     4. SVG Helpers
     ========================================================================= */

  function svgLine(x1, y1, x2, y2, stroke, width, dash) {
    const d = dash ? ` stroke-dasharray="${dash}"` : "";
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${width}"${d} />`;
  }

  function svgPath(pts, stroke, width, dash) {
    const d = pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
      .join(" ");
    const da = dash ? ` stroke-dasharray="${dash}"` : "";
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${da} />`;
  }

  function svgText(x, y, text, opts) {
    const o = opts || {};
    const anchor = o.anchor || "start";
    const fill = o.fill || "var(--text-muted)";
    const size = o.size || 11;
    const weight = o.weight || "400";
    const family = o.mono ? "var(--font-mono)" : "var(--font-sans)";
    const rot = o.rotate ? ` transform="rotate(${o.rotate} ${x.toFixed(1)} ${y.toFixed(1)})"` : "";
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" fill="${fill}" font-size="${size}" font-weight="${weight}" font-family="${family}"${rot}>${text}</text>`;
  }

  /* =========================================================================
     5. Figure 1: Ideal vs. Real Gas Departure Explorer
     ========================================================================= */

  function initDepartureExplorer() {
    const svg = document.getElementById("ig-depart-svg");
    if (!svg) return;

    const tabBtns = document.querySelectorAll("[data-depart-tab]");
    const presetBtns = document.querySelectorAll("[data-depart-preset]");
    const pInput = document.getElementById("ig-p-input");
    const pVal = document.getElementById("ig-p-val");
    const rInput = document.getElementById("ig-r-input");
    const rVal = document.getElementById("ig-r-val");
    const pCard = document.getElementById("ig-p-card");
    const rCard = document.getElementById("ig-r-card");

    const stat1L = document.getElementById("ig-d-s1-l");
    const stat1V = document.getElementById("ig-d-s1-v");
    const stat2L = document.getElementById("ig-d-s2-l");
    const stat2V = document.getElementById("ig-d-s2-v");
    const stat3L = document.getElementById("ig-d-s3-l");
    const stat3V = document.getElementById("ig-d-s3-v");
    const stat4L = document.getElementById("ig-d-s4-l");
    const stat4V = document.getElementById("ig-d-s4-v");

    let activeTab = "k";

    function render() {
      const W = 760;
      const H = 275;
      const pad = { l: 64, r: 26, t: 22, b: 44 };
      const pw = W - pad.l - pad.r;
      const ph = H - pad.t - pad.b;

      const isHead = activeTab === "head";
      pCard.style.display = isHead ? "none" : "";
      rCard.style.display = isHead ? "" : "none";

      let out = `<rect x="0" y="0" width="${W}" height="${H}" fill="var(--surface-card)" rx="4" />`;

      if (activeTab === "k") {
        const pCur = parseFloat(pInput.value);
        pVal.textContent = `${pCur.toFixed(0)} bar`;

        const xMin = 0, xMax = 200;
        const yMin = 1.2, yMax = 2.15;
        const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
        const sy = (y) => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph;

        [1.2, 1.4, 1.6, 1.8, 2.0].forEach((yv) => {
          const y = sy(yv);
          out += svgLine(pad.l, y, W - pad.r, y, "var(--grid-line)", 1);
          out += svgText(pad.l - 8, y + 4, yv.toFixed(1), { anchor: "end", mono: true, size: 10 });
        });
        [0, 50, 100, 150, 200].forEach((xv) => {
          const x = sx(xv);
          out += svgLine(x, pad.t, x, pad.t + ph, "var(--grid-line)", 1);
          out += svgText(x, pad.t + ph + 16, `${xv}`, { anchor: "middle", mono: true, size: 10 });
        });
        out += `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--border-strong)" stroke-width="1" />`;
        out += svgText(pad.l + pw / 2, H - 8, "Pressure p (bar) at T = 40 °C", { anchor: "middle", size: 11 });
        out += svgText(16, pad.t + ph / 2, "Exponent value", { anchor: "middle", size: 11, rotate: -90 });

        const ptsIdeal = P_SWEEP.map((d) => [sx(d.p), sy(d.k_ideal)]);
        const ptsCpcv = P_SWEEP.map((d) => [sx(d.p), sy(d.cpcv_heos)]);
        const ptsKv = P_SWEEP.map((d) => [sx(d.p), sy(d.kv_heos)]);

        out += svgPath(ptsIdeal, "var(--plot-blue)", 2.2, "6 4");
        out += svgPath(ptsCpcv, "var(--plot-orange)", 2.4);
        out += svgPath(ptsKv, "var(--plot-green)", 2.4);

        const cpcvCur = interpTable(P_SWEEP, "p", pCur, "cpcv_heos");
        const kvCur = interpTable(P_SWEEP, "p", pCur, "kv_heos");
        const zCur = interpTable(P_SWEEP, "p", pCur, "z_heos");

        const xc = sx(pCur);
        out += svgLine(xc, pad.t, xc, pad.t + ph, "var(--border-strong)", 1, "3 3");
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(1.2855).toFixed(1)}" r="4.5" fill="var(--plot-blue)" stroke="var(--surface-card)" stroke-width="1.5" />`;
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(cpcvCur).toFixed(1)}" r="4.5" fill="var(--plot-orange)" stroke="var(--surface-card)" stroke-width="1.5" />`;
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(kvCur).toFixed(1)}" r="4.5" fill="var(--plot-green)" stroke="var(--surface-card)" stroke-width="1.5" />`;

        // Legend box top-left
        out += `<rect x="${pad.l + 12}" y="${pad.t + 10}" width="232" height="62" rx="4" fill="var(--surface-sunken)" stroke="var(--border-default)" />`;
        out += svgLine(pad.l + 22, pad.t + 25, pad.l + 44, pad.t + 25, "var(--plot-blue)", 2.2, "5 3");
        out += svgText(pad.l + 52, pad.t + 29, "EOS='ideal': kv() = cp/cv = 1.286", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 42, pad.l + 44, pad.t + 42, "var(--plot-orange)", 2.4);
        out += svgText(pad.l + 52, pad.t + 46, "EOS='HEOS': cp / cv", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 59, pad.l + 44, pad.t + 59, "var(--plot-green)", 2.4);
        out += svgText(pad.l + 52, pad.t + 63, "EOS='HEOS': kv()", { size: 10.5, fill: "var(--text-body)" });

        stat1L.textContent = "Ideal kv() = cp/cv";
        stat1V.textContent = "1.286";
        stat2L.textContent = "HEOS cp / cv";
        stat2V.textContent = cpcvCur.toFixed(3);
        stat3L.textContent = "HEOS kv()";
        stat3V.textContent = kvCur.toFixed(3);
        stat4L.textContent = "HEOS Z";
        stat4V.textContent = zCur.toFixed(3);
      } else if (activeTab === "z") {
        const pCur = parseFloat(pInput.value);
        pVal.textContent = `${pCur.toFixed(0)} bar`;

        const xMin = 0, xMax = 200;
        const yMin = 0.78, yMax = 1.28;
        const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
        const sy = (y) => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph;

        [0.8, 0.9, 1.0, 1.1, 1.2].forEach((yv) => {
          const y = sy(yv);
          out += svgLine(pad.l, y, W - pad.r, y, "var(--grid-line)", 1);
          out += svgText(pad.l - 8, y + 4, yv.toFixed(2), { anchor: "end", mono: true, size: 10 });
        });
        [0, 50, 100, 150, 200].forEach((xv) => {
          const x = sx(xv);
          out += svgLine(x, pad.t, x, pad.t + ph, "var(--grid-line)", 1);
          out += svgText(x, pad.t + ph + 16, `${xv}`, { anchor: "middle", mono: true, size: 10 });
        });
        out += `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--border-strong)" stroke-width="1" />`;
        out += svgText(pad.l + pw / 2, H - 8, "Pressure p (bar) at T = 40 °C", { anchor: "middle", size: 11 });
        out += svgText(16, pad.t + ph / 2, "Dimensionless ratio", { anchor: "middle", size: 11, rotate: -90 });

        out += svgLine(pad.l, sy(1.0), W - pad.r, sy(1.0), "var(--plot-blue)", 2, "6 4");
        out += svgPath(P_SWEEP.map((d) => [sx(d.p), sy(d.z_heos)]), "var(--plot-red)", 2.4);
        out += svgPath(P_SWEEP.map((d) => [sx(d.p), sy(d.rho_ratio)]), "var(--plot-purple)", 2.4);

        const zCur = interpTable(P_SWEEP, "p", pCur, "z_heos");
        const rhoRatio = interpTable(P_SWEEP, "p", pCur, "rho_ratio");
        const xc = sx(pCur);
        out += svgLine(xc, pad.t, xc, pad.t + ph, "var(--border-strong)", 1, "3 3");
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(zCur).toFixed(1)}" r="4.5" fill="var(--plot-red)" stroke="var(--surface-card)" stroke-width="1.5" />`;
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(rhoRatio).toFixed(1)}" r="4.5" fill="var(--plot-purple)" stroke="var(--surface-card)" stroke-width="1.5" />`;

        out += `<rect x="${pad.l + 12}" y="${pad.t + 10}" width="218" height="62" rx="4" fill="var(--surface-sunken)" stroke="var(--border-default)" />`;
        out += svgLine(pad.l + 22, pad.t + 25, pad.l + 44, pad.t + 25, "var(--plot-blue)", 2, "5 3");
        out += svgText(pad.l + 52, pad.t + 29, "Ideal gas baseline (Z = 1.000)", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 42, pad.l + 44, pad.t + 42, "var(--plot-red)", 2.4);
        out += svgText(pad.l + 52, pad.t + 46, "HEOS compressibility Z", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 59, pad.l + 44, pad.t + 59, "var(--plot-purple)", 2.4);
        out += svgText(pad.l + 52, pad.t + 63, "Density ratio ρ_HEOS / ρ_ideal", { size: 10.5, fill: "var(--text-body)" });

        stat1L.textContent = "Ideal Z";
        stat1V.textContent = "1.000";
        stat2L.textContent = "HEOS Z";
        stat2V.textContent = zCur.toFixed(4);
        stat3L.textContent = "ρ_HEOS / ρ_ideal";
        stat3V.textContent = rhoRatio.toFixed(4);
        stat4L.textContent = "Density error";
        stat4V.textContent = `${((1 / rhoRatio - 1) * 100).toFixed(1)}%`;
      } else {
        const rCur = parseFloat(rInput.value);
        rVal.textContent = `${rCur.toFixed(2)} (p₂ = ${(50 * rCur).toFixed(0)} bar)`;

        const xMin = 1.2, xMax = 4.0;
        const yMin = 0, yMax = 260;
        const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
        const sy = (y) => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph;

        [0, 50, 100, 150, 200, 250].forEach((yv) => {
          const y = sy(yv);
          out += svgLine(pad.l, y, W - pad.r, y, "var(--grid-line)", 1);
          out += svgText(pad.l - 8, y + 4, `${yv}`, { anchor: "end", mono: true, size: 10 });
        });
        [1.5, 2.0, 2.5, 3.0, 3.5, 4.0].forEach((xv) => {
          const x = sx(xv);
          out += svgLine(x, pad.t, x, pad.t + ph, "var(--grid-line)", 1);
          out += svgText(x, pad.t + ph + 16, xv.toFixed(1), { anchor: "middle", mono: true, size: 10 });
        });
        out += `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--border-strong)" stroke-width="1" />`;
        out += svgText(pad.l + pw / 2, H - 8, "Pressure ratio r = p₂ / p₁ (suction 50 bar, 40 °C, η = 0.80, huntington)", { anchor: "middle", size: 11 });
        out += svgText(16, pad.t + ph / 2, "Polytropic head H (kJ/kg)", { anchor: "middle", size: 11, rotate: -90 });

        out += svgPath(HEAD_CMP.map((d) => [sx(d.r), sy(d.H_ideal_k)]), "var(--plot-orange)", 2.2, "6 4");
        out += svgPath(HEAD_CMP.map((d) => [sx(d.r), sy(d.H_ideal_cpT)]), "var(--plot-blue)", 2.4);
        out += svgPath(HEAD_CMP.map((d) => [sx(d.r), sy(d.H_heos)]), "var(--plot-green)", 2.6);

        const hId = interpTable(HEAD_CMP, "r", rCur, "H_ideal_cpT");
        const hK = interpTable(HEAD_CMP, "r", rCur, "H_ideal_k");
        const hHe = interpTable(HEAD_CMP, "r", rCur, "H_heos");
        const t2He = interpTable(HEAD_CMP, "r", rCur, "T2_heos");

        const xc = sx(rCur);
        out += svgLine(xc, pad.t, xc, pad.t + ph, "var(--border-strong)", 1, "3 3");
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(hK).toFixed(1)}" r="4.5" fill="var(--plot-orange)" stroke="var(--surface-card)" stroke-width="1.5" />`;
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(hId).toFixed(1)}" r="4.5" fill="var(--plot-blue)" stroke="var(--surface-card)" stroke-width="1.5" />`;
        out += `<circle cx="${xc.toFixed(1)}" cy="${sy(hHe).toFixed(1)}" r="4.5" fill="var(--plot-green)" stroke="var(--surface-card)" stroke-width="1.5" />`;

        out += `<rect x="${pad.l + 12}" y="${pad.t + 10}" width="218" height="62" rx="4" fill="var(--surface-sunken)" stroke="var(--border-default)" />`;
        out += svgLine(pad.l + 22, pad.t + 25, pad.l + 44, pad.t + 25, "var(--plot-orange)", 2.2, "5 3");
        out += svgText(pad.l + 52, pad.t + 29, "EOS='ideal:k=1.2855' (const k)", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 42, pad.l + 44, pad.t + 42, "var(--plot-blue)", 2.4);
        out += svgText(pad.l + 52, pad.t + 46, "EOS='ideal' (cp(T))", { size: 10.5, fill: "var(--text-body)" });
        out += svgLine(pad.l + 22, pad.t + 59, pad.l + 44, pad.t + 59, "var(--plot-green)", 2.6);
        out += svgText(pad.l + 52, pad.t + 63, "EOS='HEOS' (real gas)", { size: 10.5, fill: "var(--text-body)" });

        stat1L.textContent = "HEOS head";
        stat1V.textContent = `${hHe.toFixed(1)} kJ/kg`;
        stat2L.textContent = "Ideal cp(T) head";
        stat2V.textContent = `${hId.toFixed(1)} kJ/kg`;
        stat3L.textContent = "HEOS / Ideal − 1";
        stat3V.textContent = `${((hHe / hId - 1) * 100).toFixed(2)}%`;
        stat4L.textContent = "HEOS T₂";
        stat4V.textContent = `${t2He.toFixed(1)} °C`;
      }

      svg.innerHTML = out;
    }

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        tabBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeTab = btn.dataset.departTab;
        render();
      });
    });

    presetBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = parseFloat(btn.dataset.departPreset);
        if (activeTab === "head") {
          rInput.value = (p / 50).toFixed(2);
        } else {
          pInput.value = String(p);
        }
        render();
      });
    });

    pInput.addEventListener("input", render);
    rInput.addEventListener("input", render);
    render();
  }

  /* =========================================================================
     6. Figure 2: Interactive Polytropic Head & Sandberg-Colby Error Explorer
     ========================================================================= */

  function initPolytropicExplorer() {
    const svg = document.getElementById("ig-poly-svg");
    if (!svg) return;

    const kInput = document.getElementById("ig-k-input");
    const rInput = document.getElementById("ig-pr-input");
    const etaInput = document.getElementById("ig-eta-input");
    const t1Input = document.getElementById("ig-t1-input");

    const kVal = document.getElementById("ig-k-val");
    const rVal = document.getElementById("ig-pr-val");
    const etaVal = document.getElementById("ig-eta-val");
    const t1Val = document.getElementById("ig-t1-val");

    const sSigma = document.getElementById("ig-p-sigma");
    const sT2 = document.getElementById("ig-p-t2");
    const sHead = document.getElementById("ig-p-head");
    const sErr = document.getElementById("ig-p-err");

    const PRESETS = {
      air: { k: 1.4, r: 4.0, eta: 0.8, T1: 300, R: 287.058 },
      natgas: { k: 1.286, r: 3.0, eta: 0.8, T1: 313.15, R: 461.836 },
      co2: { k: 1.28, r: 4.0, eta: 0.78, T1: 305, R: 188.924 },
      heavy: { k: 1.14, r: 5.0, eta: 0.75, T1: 310, R: 143.0 },
    };

    let currentRgas = PRESETS.air.R;

    function render() {
      const k = parseFloat(kInput.value);
      const rCur = parseFloat(rInput.value);
      const eta = parseFloat(etaInput.value);
      const T1 = parseFloat(t1Input.value);

      kVal.textContent = k.toFixed(3);
      rVal.textContent = rCur.toFixed(2);
      etaVal.textContent = eta.toFixed(2);
      t1Val.textContent = `${T1.toFixed(0)} K`;

      const cur = solveClosedFormPolytropic(k, rCur, eta, T1, currentRgas);
      sSigma.textContent = cur.sigma.toFixed(4);
      sT2.textContent = `${cur.T2.toFixed(1)} K (${(cur.T2 - 273.15).toFixed(1)} °C)`;
      sHead.textContent = `${(cur.head / 1000).toFixed(2)} kJ/kg`;
      sErr.textContent = `${(cur.scRelErr * 100).toFixed(3)}%`;

      // Two side-by-side panels inside viewBox 760x270
      const W = 760;
      const H = 270;
      const p1 = { l: 58, r: 405, t: 28, b: 44 };
      const p2 = { l: 462, r: 740, t: 28, b: 44 };
      const pw1 = p1.r - p1.l;
      const pw2 = p2.r - p2.l;
      const ph = H - p1.t - p1.b;

      const rMin = 1.1;
      const rMax = 6.0;
      const N = 48;
      const rGrid = [];
      const hExact = [];
      const hSC = [];
      const errPct = [];

      let hMaxVal = 10;
      let errMinVal = -0.1;

      for (let i = 0; i <= N; i++) {
        const rv = rMin + (i / N) * (rMax - rMin);
        const res = solveClosedFormPolytropic(k, rv, eta, T1, currentRgas);
        rGrid.push(rv);
        const hkJ = res.head / 1000;
        const hSCkJ = res.headSC / 1000;
        const ep = res.scRelErr * 100;
        hExact.push(hkJ);
        hSC.push(hSCkJ);
        errPct.push(ep);
        if (hkJ > hMaxVal) hMaxVal = hkJ;
        if (ep < errMinVal) errMinVal = ep;
      }

      hMaxVal = Math.ceil(hMaxVal / 50) * 50;
      const errFloor = Math.min(-0.5, Math.floor(errMinVal * 2) / 2 - 0.25);

      let out = `<rect x="0" y="0" width="${W}" height="${H}" fill="var(--surface-card)" rx="4" />`;

      // Panel 1: Polytropic head H vs r
      const sx1 = (x) => p1.l + ((x - rMin) / (rMax - rMin)) * pw1;
      const sy1 = (y) => p1.t + ph - (y / hMaxVal) * ph;

      out += svgText(p1.l + pw1 / 2, 16, "Polytropic head H (kJ/kg)", { anchor: "middle", size: 11.5, weight: "600", fill: "var(--text-strong)" });
      for (let i = 0; i <= 4; i++) {
        const yv = (hMaxVal * i) / 4;
        const y = sy1(yv);
        out += svgLine(p1.l, y, p1.r, y, "var(--grid-line)", 1);
        out += svgText(p1.l - 7, y + 3.5, `${yv.toFixed(0)}`, { anchor: "end", mono: true, size: 9.5 });
      }
      [1.5, 2.5, 3.5, 4.5, 5.5].forEach((rv) => {
        const x = sx1(rv);
        out += svgLine(x, p1.t, x, p1.t + ph, "var(--grid-line)", 1);
        out += svgText(x, p1.t + ph + 15, rv.toFixed(1), { anchor: "middle", mono: true, size: 9.5 });
      });
      out += `<rect x="${p1.l}" y="${p1.t}" width="${pw1}" height="${ph}" fill="none" stroke="var(--border-strong)" stroke-width="1" />`;
      out += svgText(p1.l + pw1 / 2, H - 8, "Pressure ratio r = p₂ / p₁", { anchor: "middle", size: 10.5 });

      out += svgPath(rGrid.map((rv, i) => [sx1(rv), sy1(hExact[i])]), "var(--plot-blue)", 2.4);
      out += svgPath(rGrid.map((rv, i) => [sx1(rv), sy1(hSC[i])]), "var(--plot-orange)", 2.0, "5 3");
      out += svgLine(sx1(rCur), p1.t, sx1(rCur), p1.t + ph, "var(--border-strong)", 1, "3 3");
      out += `<circle cx="${sx1(rCur).toFixed(1)}" cy="${sy1(cur.head / 1000).toFixed(1)}" r="4.5" fill="var(--plot-blue)" stroke="var(--surface-card)" stroke-width="1.5" />`;

      out += `<rect x="${p1.l + 8}" y="${p1.t + 8}" width="154" height="40" rx="4" fill="var(--surface-sunken)" stroke="var(--border-default)" />`;
      out += svgLine(p1.l + 16, p1.t + 21, p1.l + 34, p1.t + 21, "var(--plot-blue)", 2.4);
      out += svgText(p1.l + 40, p1.t + 25, "Exact (huntington)", { size: 10, fill: "var(--text-body)" });
      out += svgLine(p1.l + 16, p1.t + 36, p1.l + 34, p1.t + 36, "var(--plot-orange)", 2.0, "4 3");
      out += svgText(p1.l + 40, p1.t + 40, "sandberg_colby (1-step)", { size: 10, fill: "var(--text-body)" });

      // Panel 2: Sandberg-Colby relative error (%) vs r
      const sx2 = (x) => p2.l + ((x - rMin) / (rMax - rMin)) * pw2;
      const sy2 = (y) => p2.t + ((0 - y) / (0 - errFloor)) * ph;

      out += svgText(p2.l + pw2 / 2, 16, "Sandberg–Colby head error (%)", { anchor: "middle", size: 11.5, weight: "600", fill: "var(--text-strong)" });
      for (let i = 0; i <= 4; i++) {
        const yv = (errFloor * i) / 4;
        const y = sy2(yv);
        out += svgLine(p2.l, y, p2.r, y, "var(--grid-line)", 1);
        out += svgText(p2.l - 7, y + 3.5, `${yv.toFixed(1)}%`, { anchor: "end", mono: true, size: 9.5 });
      }
      [1.5, 2.5, 3.5, 4.5, 5.5].forEach((rv) => {
        const x = sx2(rv);
        out += svgLine(x, p2.t, x, p2.t + ph, "var(--grid-line)", 1);
        out += svgText(x, p2.t + ph + 15, rv.toFixed(1), { anchor: "middle", mono: true, size: 9.5 });
      });
      out += `<rect x="${p2.l}" y="${p2.t}" width="${pw2}" height="${ph}" fill="none" stroke="var(--border-strong)" stroke-width="1" />`;
      out += svgText(p2.l + pw2 / 2, H - 8, "Pressure ratio r = p₂ / p₁", { anchor: "middle", size: 10.5 });

      out += svgPath(rGrid.map((rv, i) => [sx2(rv), sy2(errPct[i])]), "var(--plot-red)", 2.4);
      out += svgLine(sx2(rCur), p2.t, sx2(rCur), p2.t + ph, "var(--border-strong)", 1, "3 3");
      out += `<circle cx="${sx2(rCur).toFixed(1)}" cy="${sy2(cur.scRelErr * 100).toFixed(1)}" r="4.5" fill="var(--plot-red)" stroke="var(--surface-card)" stroke-width="1.5" />`;

      svg.innerHTML = out;
    }

    document.querySelectorAll("[data-poly-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = PRESETS[btn.dataset.polyPreset];
        if (!p) return;
        currentRgas = p.R;
        kInput.value = String(p.k);
        rInput.value = String(p.r);
        etaInput.value = String(p.eta);
        t1Input.value = String(p.T1);
        render();
      });
    });

    [kInput, rInput, etaInput, t1Input].forEach((el) => el.addEventListener("input", render));
    render();
  }

  /* =========================================================================
     7. Equation Hover Tooltips, MathJax Drawer Rerender & ? Symbols Drawer
     ========================================================================= */

  function initTooltipsAndDrawer() {
    const tip = document.createElement("div");
    tip.className = "math-tooltip";
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);

    let activeSymEl = null;
    let activeTermEl = null;

    function extractKey(el, prefix) {
      if (!el || !el.classList) return null;
      for (const cls of el.classList) {
        if (cls.startsWith(prefix)) return cls;
      }
      return null;
    }

    function positionTip(e) {
      const pad = 14;
      const rect = tip.getBoundingClientRect();
      let x = e.clientX + pad;
      let y = e.clientY + pad;
      if (x + rect.width > window.innerWidth - 10) {
        x = Math.max(10, e.clientX - rect.width - pad);
      }
      if (y + rect.height > window.innerHeight - 10) {
        y = Math.max(10, e.clientY - rect.height - pad);
      }
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
    }

    function showTooltip(symKey, termKey, e) {
      const symEntry = symKey ? SYMBOL_DB[symKey] : null;
      const termEntry = termKey ? TERM_DB[termKey] : null;
      if (!symEntry && !termEntry) {
        tip.classList.remove("visible");
        return;
      }

      const main = symEntry || termEntry;
      let html = `<div class="math-tip-head"><span class="math-tip-sym">${main.sym}</span><span class="math-tip-unit">${main.unit}</span></div>`;
      html += `<div class="math-tip-desc">${main.desc}</div>`;
      if (main.ideal || main.code) {
        html += `<div class="math-tip-meta">`;
        if (main.ideal) html += `<span>${main.ideal}</span>`;
        if (main.code) html += `<span class="math-tip-code">${main.code}</span>`;
        html += `</div>`;
      }
      if (symEntry && termEntry) {
        html += `<div class="math-tip-parent">Inside term: <strong>${termEntry.sym}</strong> — ${termEntry.desc}</div>`;
      }

      tip.innerHTML = html;
      tip.classList.add("visible");
      positionTip(e);
    }

    document.addEventListener("mouseover", (e) => {
      const symEl = e.target.closest('[class*="sym-"]');
      const termEl = e.target.closest('[class*="term-"]');
      if (activeSymEl && activeSymEl !== symEl) activeSymEl.classList.remove("is-hovered");
      if (activeTermEl && activeTermEl !== termEl) activeTermEl.classList.remove("is-hovered");
      activeSymEl = symEl;
      activeTermEl = termEl;
      if (symEl) symEl.classList.add("is-hovered");
      if (termEl) termEl.classList.add("is-hovered");

      const symKey = extractKey(symEl, "sym-");
      const termKey = extractKey(termEl, "term-");
      if (symKey || termKey) {
        showTooltip(symKey, termKey, e);
      } else {
        tip.classList.remove("visible");
      }
    });

    document.addEventListener("mousemove", (e) => {
      if (tip.classList.contains("visible")) positionTip(e);
    });

    document.addEventListener("mouseout", (e) => {
      const symEl = e.target.closest('[class*="sym-"]');
      const termEl = e.target.closest('[class*="term-"]');
      if (symEl || termEl) {
        const nextSym = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('[class*="sym-"]') : null;
        const nextTerm = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('[class*="term-"]') : null;
        if (!nextSym && !nextTerm) {
          if (activeSymEl) activeSymEl.classList.remove("is-hovered");
          if (activeTermEl) activeTermEl.classList.remove("is-hovered");
          activeSymEl = activeTermEl = null;
          tip.classList.remove("visible");
        }
      }
    });

    // Rerender MathJax 2.7 inside collapsed <details class="deriv-drawer"> on first open
    document.querySelectorAll("details.deriv-drawer").forEach((det) => {
      det.addEventListener("toggle", () => {
        if (det.open && !det.dataset.mjDone && window.MathJax && window.MathJax.Hub) {
          det.dataset.mjDone = "1";
          window.MathJax.Hub.Queue(["Rerender", window.MathJax.Hub, det]);
        }
      });
    });

    // Floating ? Symbols & Subscripts drawer
    const fab = document.createElement("button");
    fab.type = "button";
    fab.className = "sym-fab";
    fab.setAttribute("aria-expanded", "false");
    fab.innerHTML = "<span>?</span><span>Symbols</span>";
    document.body.appendChild(fab);

    const categories = ["All", ...new Set(Object.values(SYMBOL_DB).map((d) => d.cat))];
    const drawer = document.createElement("aside");
    drawer.className = "sym-drawer";
    drawer.setAttribute("aria-label", "Symbols and subscripts quick reference");
    drawer.innerHTML = `
      <div class="sym-drawer-head">
        <span class="sym-drawer-title">Symbols &amp; Subscripts</span>
        <button type="button" class="copy-btn sym-close-btn">Close (Esc)</button>
      </div>
      <div class="sym-drawer-controls">
        <div class="sym-note-banner">
          <strong>Conventions:</strong> Specific enthalpy is lowercase <code>h</code>; polytropic head is uppercase <code>H</code>. Specific gas constant is <code>R = R_u / M</code>.
        </div>
        <input type="search" class="sym-search" placeholder="Filter symbol, meaning, or Python attribute…" aria-label="Filter symbols" />
        <div class="preset-row sym-cat-row">
          ${categories.map((c, i) => `<button type="button" class="preset-btn${i === 0 ? " active" : ""}" data-sym-cat="${c}">${c}</button>`).join("")}
        </div>
      </div>
      <div class="sym-list"></div>
    `;
    document.body.appendChild(drawer);

    const listEl = drawer.querySelector(".sym-list");
    const searchEl = drawer.querySelector(".sym-search");
    const closeBtn = drawer.querySelector(".sym-close-btn");
    let activeCat = "All";

    function renderList() {
      const q = searchEl.value.trim().toLowerCase();
      const rows = Object.values(SYMBOL_DB).filter((item) => {
        if (activeCat !== "All" && item.cat !== activeCat) return false;
        if (!q) return true;
        return (
          item.sym.toLowerCase().includes(q) ||
          item.desc.toLowerCase().includes(q) ||
          item.code.toLowerCase().includes(q) ||
          item.cat.toLowerCase().includes(q)
        );
      });
      listEl.innerHTML = rows
        .map(
          (item) => `
          <div class="sym-row">
            <div class="sym-key">${item.sym}<span class="sym-unit-small">${item.unit}</span></div>
            <div>
              <div>${item.desc}</div>
              <div style="margin-top:3px;font-family:var(--font-mono);font-size:var(--fs-micro);color:var(--text-subtle);">${item.code}</div>
            </div>
          </div>`
        )
        .join("");
    }

    function toggleDrawer(force) {
      const open = typeof force === "boolean" ? force : !drawer.classList.contains("open");
      drawer.classList.toggle("open", open);
      fab.classList.toggle("active", open);
      fab.setAttribute("aria-expanded", String(open));
      if (open) searchEl.focus();
    }

    fab.addEventListener("click", () => toggleDrawer());
    closeBtn.addEventListener("click", () => toggleDrawer(false));
    searchEl.addEventListener("input", renderList);
    drawer.querySelectorAll("[data-sym-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        drawer.querySelectorAll("[data-sym-cat]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeCat = btn.dataset.symCat;
        renderList();
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drawer.classList.contains("open")) toggleDrawer(false);
    });

    renderList();
  }

  /* =========================================================================
     8. Boot
     ========================================================================= */

  function boot() {
    initDepartureExplorer();
    initPolytropicExplorer();
    initTooltipsAndDrawer();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
