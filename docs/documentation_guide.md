# Documentation guide: tutorials, examples, and interactive walkthroughs

This page defines how `ccp` tutorials, examples, and interactive
**Theory & Implementation** walkthroughs are written, styled, and verified.

---

## 1. Where each document belongs

`ccp` splits documentation by the question the reader is asking:

| Surface | Location | Format | Purpose |
|---|---|---|---|
| **User Guide Tutorials & Notebooks** | `docs/user_guide/*.ipynb`, `docs/user_guide/<topic>.md` | Jupyter notebook (`myst-nb`) or native Sphinx MyST Markdown | Task-oriented workflows showing **how to use** `ccp` (`State -> Point -> Impeller -> Evaluation`) and focused feature guides. |
| **Interactive Walkthroughs** | `docs/user_guide/<topic>.md` + `docs/_static/<topic>.js` | Native Sphinx MyST Markdown + external JS | Deep walkthroughs pairing **thermodynamic equations and derivations** line by line with the **Python implementation** and interactive explorers. |
| **App Guide** | `docs/app_guide/*.md` | MyST Markdown | Desktop and web application workflows (`ccp-app`, `ccp-web`). |
| **API Reference** | Docstrings in `ccp/` + `docs/references/` | NumPy docstrings (`autodoc`) | Exact signatures, parameter meanings and units, return types, short doctests, and pointers to theory/user-guide pages. |
| **Agent Skill Cookbook** | `ccp/agent_skills/ccp/*.md` + `SKILL.md` | Self-contained Markdown | Mirrors user-guide tutorials and recipes for coding agents; update whenever a public API or tutorial changes (`ccp/tests/test_agent_skills.py`). |

### Choosing `.ipynb` vs. native MyST `.md`

- Keep **User Guide** tutorials as `.ipynb` notebooks when a linear sequence of
  code cells and stored Plotly outputs answers the user's task. Extend an
  existing tutorial before adding a new file.
- Write **interactive guides and Theory & Implementation walkthroughs** as
  **native Sphinx MyST Markdown** (`.md` + `docs/_static/<topic>.js`), never as
  standalone `.html` files or static notebooks. Native MyST pages keep the
  Sphinx Book Theme shell (left navigation tree, `Ctrl+K` search, right-hand
  `CONTENTS` rail, light/dark theme toggle), avoid noisy notebook JSON diffs,
  and allow interactive SVG sandboxes, equation hover tooltips, collapsible
  derivations, and live Pyodide cells.

### Standard structure of an interactive walkthrough

1. **Scope, notation, and physical overview** — what the model or method
   computes, when to use it (and when not to), an opening notation summary, and
   an interactive schematic or explorer (`Figure 1`).
2. **Constitutive / thermodynamic equations** — governing relations for fluid
   properties, reference states, and mixing or closure rules, with interactive
   parameter explorers and hover-instrumented equations.
3. **Derivations & method comparisons** — physical balance or path integrals,
   collapsed step-by-step algebra in `<details class="deriv-drawer">`, and
   quantitative comparison across `ccp` methods or against real-gas EOS.
4. **Architecture & source-code map** — a table mapping each physical stage or
   equation to exact Python classes, methods, and `file.py:start-end` lines.
5. **Live Python walkthrough (Pyodide)** — an editable `.py-runner` script
   readers can run and modify in the browser.
6. **Practical recipes & limits** — reproducing legacy studies, edge cases,
   clamping or fallback behavior, and out-of-scope regimes.
7. **References** — BibTeX entries in `docs/references.bib`, rendered with
   `{bibliography}` filtered by `:filter: docname in docnames`, followed by the
   page scripts.

---

## 2. Design tokens, figure cards, and dark-theme parity

All interactive widgets share `docs/_static/study-ccp.css` (loaded globally in
`docs/conf.py`), which is built strictly on `docs/_static/ccp-tokens.css`
(aligned with `ccp/plotly_theme.py`).

- **Use semantic token aliases, never hex backgrounds or text colors.** Write
  CSS and inline SVG attributes with `var(--surface-card)`,
  `var(--surface-sunken)`, `var(--surface-tint)`, `var(--text-strong)`,
  `var(--text-body)`, `var(--text-muted)`, `var(--text-subtle)`,
  `var(--border-default)`, `var(--border-strong)`, `var(--accent)`, and the
  Tableau plot palette (`var(--plot-blue)`, `var(--plot-orange)`,
  `var(--plot-cyan)`, `var(--plot-red)`, `var(--plot-green)`,
  `var(--plot-purple)`). When `html[data-theme="dark"]` toggles, every card and
  SVG adapts automatically without dark-mode overrides.
- **Wrap every interactive figure in `<figure class="figure-card">`.** In
  `study-ccp.css`, `.bd-article figure.figure-card` overrides Sphinx Book
  Theme's static white figure background so dark mode stays dark.

````markdown
```{raw} html
<figure class="figure-card">
  <div class="figure-header">
    <h3 class="figure-title">Figure 1 · Interactive Polytropic Head Explorer</h3>
    <span class="pill-badge">ccp/point.py:130–240</span>
  </div>
  <div class="figure-body">
    <div class="preset-row" aria-label="Operating presets">
      <button class="preset-btn" type="button" data-preset="natural-gas">Natural gas (k = 1.29)</button>
    </div>
    <div class="slider-grid">
      <div class="slider-card">
        <div class="slider-card-head"><span>Pressure ratio r</span><strong id="r-val">3.00</strong></div>
        <input id="r-input" type="range" min="1.20" max="6.00" step="0.05" value="3.00" />
      </div>
    </div>
    <svg id="head-svg" viewBox="0 0 760 280" width="100%" role="img" aria-label="Descriptive summary of plot"></svg>
    <div class="stat-strip">
      <div class="stat-box"><div class="stat-label">Polytropic head</div><div class="stat-val" id="stat-head">—</div></div>
    </div>
  </div>
  <figcaption class="figure-caption">
    Explain what physical effect to look for when moving the controls and how it connects to the code.
  </figcaption>
</figure>
```
````

---

## 3. Interactive 2D SVG figures, browser physics, and animations

- **Real physics over canned curves:** Whenever the algebraic or 1-D solver runs
  in a few milliseconds (such as closed-form ideal-gas compression, Sandberg–Colby
  vs. Huntington deviation formulas, or Schultz / Mallen–Saville comparisons),
  port the exact equations to the page's `.js` file so sliders explore the true
  parameter space. Check numerical parity (`node` vs. Python `ccp`) against
  reference cases. When REFPROP or full multi-component HEOS evaluations are
  required, precompute exact reference tables from Python `ccp` and store them as
  compact arrays in the script.
- **SVG layout hygiene:** Check rendered screenshots of every tab and preset to
  confirm that arrows, dimension lines, and text callouts never overlap across
  parameter ranges. Dedicate a separate callout box or legend strip when multiple
  annotations compete for space.
- **Motion and `prefers-reduced-motion`:**
  - Read `window.matchMedia("(prefers-reduced-motion: reduce)").matches` on load
    and start continuous animations paused when true.
  - Provide a visible `Pause / Animate` toggle button (`aria-pressed`) on every
    continuous animation.
  - Clamp `dt = Math.min(0.05, (ts - lastTs) / 1000)` in
    `requestAnimationFrame`, and stop scheduling frames (`rafId = null`) while
    paused.
- **3D component models (when needed):** Load Three.js lazily via dynamic ES
  module `import()` from jsDelivr `+esm` URLs (so Sphinx's `require.min.js` AMD
  loader does not intercept UMD scripts), track and `.dispose()` GPU resources
  on slider rebuilds, and pause rendering when off-screen via
  `IntersectionObserver`.

---

## 4. Governing equations, control-volume bridges, and derivations

Large post-algebra thermodynamic or polytropic formulas are much easier to
follow when introduced in three layers:

### Layer 1 · Process diagram or state-path strip

Before writing multi-term equations, show the thermodynamic path or station
sequence (for example, suction state $1$ to discharge state $2$ on a $T\text{–}s$
or $h\text{–}s$ diagram, or a `.station-strip` flow bar). When comparing several
methods or closures, use a `.cv-breakdown` 3-column strip connecting the parent
integral, the constant-$k$ closed form, and the numerical implementation in
`ccp`.

### Layer 2 · State any variable, unit, or reference-state switch explicitly

When two models use different reference states (for example, CoolProp's pure-component
reference state for `EOS="ideal"` vs. $h = s = 0$ at $25\,^\circ\text{C}$ and
$1\text{ atm}$ for `EOS="ideal:k=<k>"`) or when a symbol changes meaning between
ideal and real gas (such as `kv()` equaling $c_p/c_v$ for an ideal gas but not
for a real gas), call out that distinction in one sentence right where the
equation is introduced.

### Layer 3 · Collapsible `<details class="deriv-drawer">` derivations

Keep the main narrative concise by placing intermediate algebraic manipulations
inside collapsed drawers using `.deriv-drawer` and numbered `.derivation-step`
cards from `study-ccp.css`:

```markdown
<details class="deriv-drawer">
<summary class="deriv-summary"><span><span class="deriv-chev">▸</span>Show 3-step derivation: closed-form polytropic head for constant k</span><span class="pill-badge">ccp/point.py</span></summary>
<div class="deriv-body">

<div class="derivation-step">
  <div class="derivation-step-head"><span class="step-num">1</span>Combine the polytropic path with the ideal-gas law</div>
  <p>Along a constant-efficiency path with $Z = 1$ and constant $k$, $dh = c_p\,dT$ and $v\,dp = R T\,dp/p$.</p>

$$
\frac{dT}{T} = \frac{k - 1}{k \eta}\,\frac{dp}{p}
$$
</div>

</div>
</details>
```

Leave blank lines around display math inside `<div class="deriv-body">` so MyST
parses the LaTeX blocks. On the first `toggle` open event, queue
`MathJax.Hub.Queue(["Rerender", MathJax.Hub, detailsEl])` so MathJax 2.7
measures equation widths while visible.

---

## 5. Equation hover tooltips and variable explanations

Readers should never have to scroll back to the top of a walkthrough or open the
Python source file just to decode a subscript or grouped term.

### Marking up equations with `\class{...}{...}`

`ccp` uses MathJax 2.7 with the `TeX/HTML` extension enabled, which turns
`\class{name}{math}` inside `$...$` and `$$...$$` into DOM elements carrying CSS
class `name`:

- Wrap **individual variables and subscripted quantities** in
  `\class{sym-<id>}{...}` (rendered with a subtle dotted underline).
- Wrap **physical equation chunks** in `\class{term-<id>}{...}` (highlighted as
  a soft tinted pill on hover). Symbols may be nested inside terms.
- **Full-page coverage:** Instrument **every equation on the page** — opening
  notation, state relations, mixture rules, polytropic closed forms, intermediate
  equations inside `<details class="deriv-drawer">`, and deviation formulas — so
  readers never hit an unexplained formula halfway through the walkthrough.
- **Naming rule:** `<id>` must contain **only lowercase letters, digits, and
  hyphens** (`sym-cp`, `term-head-closed`) — never underscores `_` or spaces,
  which TeX interprets inside math mode.

```latex
$$
\class{term-state-eos}{\class{sym-rho}{\rho} = \frac{\class{sym-p}{p}}{\class{sym-rgas}{R}\,\class{sym-temp}{T}}}
$$
```

Place a short `.eq-hover-hint` banner right below the opening notation block so
readers discover immediately that every underlined symbol and highlighted
equation term is interactive.

### What every variable and term entry must explain

Back every `sym-<id>` and `term-<id>` with a dictionary entry in the page script
(`SYMBOL_DB` and `TERM_DB`):

1. **`sym`**: Symbol and mathematical definition (`"R = R_u / M"`).
2. **`cat` & `unit`**: Grouping category (`"State"`, `"Mixture"`,
   `"Thermodynamics"`, `"Polytropic"`, `"Deviation"`) and SI unit
   (`"J/(kg·K)"`).
3. **`desc`**: One concise plain-English sentence stating what the quantity
   physically measures and where it is used. Whenever a letter is overloaded on
   the same page (for example, specific gas constant $R$ vs. universal gas
   constant $R_u$, or polytropic head $H$ vs. specific enthalpy $h$), give each
   meaning its own `sym-*` key and note the distinction explicitly in `desc`.
4. **`note` / `ideal`**: Limiting relation or physical intuition
   (`"Ideal gas: c_p − c_v = R"`).
5. **`code`**: Exact Python attribute or method and `file.py:line` location
   (`"state.gas_constant() / state.molar_mass() (ccp/state.py)"`).

Use document-level event delegation (`document.addEventListener("mouseover", ...)`)
with `e.target.closest('[class*="sym-"]')` and
`e.target.closest('[class*="term-"]')`. When a symbol nested inside a term is
hovered, display the symbol's card at the top of `.math-tooltip` and append a
`.math-tip-parent` footer naming the enclosing physical term.

### Floating `? Symbols & Subscripts` quick-reference drawer

Feed the same `SYMBOL_DB` into a bottom-right floating toggle button (`.sym-fab`)
and searchable popover (`.sym-drawer`, closed with `Esc`) containing:

- A `.sym-note-banner` summarizing any subscript or reference-state conventions
  on the page,
- A live text filter matching symbol letters, English descriptions, or Python
  variable names, and
- Category filter pills (`All`, `State`, `Mixture`, `Polytropic`, …).

---

## 6. Code examples: live Pyodide runner and notebooks

### In-browser Python cells (`ccp-pyodide.js`)

End interactive walkthroughs with an editable `.py-runner` block backed by
`docs/_static/ccp-pyodide.js`:

````markdown
```{raw} html
<div class="py-runner" data-title="ideal_gas_example.py">
  <textarea>import ccp

Q_ = ccp.Q_
fluid = {"Methane": 0.9, "Ethane": 0.06, "CarbonDioxide": 0.04}
suc = ccp.State(p=Q_(50, "bar"), T=Q_(40, "degC"), fluid=fluid, EOS="ideal")
print("k =", round(suc.kv().m, 4), "| rho =", round(suc.rho().m, 3), "kg/m³")</textarea>
</div>
```
````

Include both scripts at the bottom of the MyST page:

````markdown
```{raw} html
<script src="../_static/<topic>.js"></script>
<script src="../_static/ccp-pyodide.js"></script>
```
````

Keep three constraints in mind when writing `.py-runner` scripts:

- `ccp-pyodide.js` loads Pyodide lazily on first **Run**, bundles CoolProp from
  Pyodide, shims `ctREFPROP`, installs `ccp-performance` from PyPI, sets
  `ccp.config.PARALLEL = False`, and hooks `plotly.graph_objects.Figure.show()`
  (disabling `define.amd` around the Plotly CDN load so Sphinx's RequireJS does
  not intercept it).
- Because REFPROP native libraries are unavailable in WebAssembly, use
  `EOS="ideal"`, `EOS="ideal:k=..."`, or `EOS="HEOS"` inside `.py-runner` cells,
  and cover REFPROP comparisons in precomputed tables or figures.
- Format every embedded script according to Ruff conventions and run it locally
  with `uv run python` to confirm both `stdout` and Plotly figure output.

### User Guide `.ipynb` notebooks

- Keep stored Plotly outputs lightweight (prefer `notebook_connected` or clean
  JSON outputs rendered by the `conf.py` Plotly hook).
- Re-execute modified notebooks when outputs change, or build docs without
  re-executing untouched notebooks via `make EXECUTE_NOTEBOOKS='off' html`.

---

## 7. Writing style and pre-PR verification checklist

- Use imperative NumPy docstrings with parameter meanings and SI units (all unit
  conversions in code must use `pint` `Q_`).
- Keep prose concise, technical, and free of filler or emojis.
- Update `ccp/agent_skills/ccp/` whenever a tutorial or public API changes.

Before opening or updating a documentation PR, run all checks:

1. **JavaScript syntax & tooltip key coverage:** Run
   `node --check docs/_static/<topic>.js` and verify that every `\class{...}` in
   `<topic>.md` matches `(sym|term)-[a-z0-9-]+` and resolves to a defined key in
   `SYMBOL_DB` / `TERM_DB`.
2. **Python snippet & parity check:** Execute every code block and `.py-runner`
   script locally against `ccp` (`uv run python`), and compare any browser JS
   physics port against Python `ccp` on reference cases.
3. **Sphinx build:**
   `uv run sphinx-build -b html docs docs/_build/html docs/user_guide/<topic>.md`
   with zero warnings on modified documents.
4. **Browser / headless Chromium verification:** Serve `docs/_build/html` over
   HTTP and verify:
   - zero `pageerror` exceptions and zero `.MathJax_Error` / `.merror` nodes;
   - every `\class{sym-...}` and `\class{term-...}` displays its `.math-tooltip`
     on hover, every `<details class="deriv-drawer">` opens and typesets
     cleanly, and `? Symbols` filters properly;
   - both `light` and `dark` themes (`html[data-theme="dark"]`) render every
     card, SVG label, and plot with legible contrast and zero overlapping text.
