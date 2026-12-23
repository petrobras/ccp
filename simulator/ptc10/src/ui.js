/* Operator Console Controller — wires physics engine, SVG schematic, Canvas charts, and PTC 10 notebook. */
(function (root) {
  'use strict';
  const PTC10 = root.PTC10 || (root.PTC10 = {});

  function boot() {
    const simData = root.SIM_DATA;
    if (!simData) {
      console.error('SIM_DATA not loaded.');
      return;
    }

    const sim = PTC10.engine.createSimulator(simData);
    const presets = PTC10.presets.PRESETS;

    // DOM lookups
    const $ = (id) => document.getElementById(id);
    const selPreset = $('selPreset');
    const btnPlay = $('btnPlay');
    const rateBtns = Array.from(document.querySelectorAll('.btn-rate'));
    const btnReset = $('btnReset');
    const simClock = $('simClock');
    const btnTheme = $('btnTheme');

    const scenarioBadge = $('scenarioBadge');
    const scenarioText = $('scenarioText');
    const pillSimilarity = $('pillSimilarity');
    const pillThermal = $('pillThermal');
    const pillRegime = $('pillRegime');
    const pillPowerCompare = $('pillPowerCompare');

    const gcCo2 = $('gcCo2');
    const gcR134a = $('gcR134a');
    const gcN2 = $('gcN2');
    const gcMw = $('gcMw');

    const mapSubtitle = $('mapSubtitle');
    const btnRecord = $('btnRecord');
    const btnClearPts = $('btnClearPts');
    const ptCount = $('ptCount');
    const nbPtCount = $('nbPtCount');
    const stabilityHint = $('stabilityHint');
    const legRotor = $('legRotor');

    const chkReynolds = $('chkReynolds');
    const chkBalCorr = $('chkBalCorr');
    const chkMatchP2 = $('chkMatchP2');
    const chkShowRotor = $('chkShowRotor');

    const rngSpeed = $('rngSpeed');
    const valSpeed = $('valSpeed');
    const valSpeedSub = $('valSpeedSub');
    const btnAutoSpeed = $('btnAutoSpeed');

    const rngValve = $('rngValve');
    const valValve = $('valValve');
    const valInv = $('valInv');

    const rngCooler = $('rngCooler');
    const valCooler = $('valCooler');
    const valT1Live = $('valT1Live');

    const btnZoomDp = $('btnZoomDp');
    const kpiDp1 = $('kpiDp1');
    const kpiOsc = $('kpiOsc');
    const kpiOscWrap = $('kpiOscWrap');
    const kpiQ1Test = $('kpiQ1Test');
    const kpiBalFlow = $('kpiBalFlow');
    const kpiBalPct = $('kpiBalPct');

    const verdictBox = $('verdictBox');
    const guideBody = $('guideBody');
    const simBars = $('simBars');
    const simCompare = $('simCompare');
    const simAdvice = $('simAdvice');
    const ptsTbody = $('ptsTbody');

    let running = true;
    let timeRate = 1;
    let currentPreset = presets[0];

    // Dual-mode gas button helper: quick click (<260 ms) latches toggle ON/OFF; press-and-hold doses while held
    const gasLatch = { co2: false, r134a: false, n2: false, vent: false };
    function setGasState(which, open) {
      gasLatch[which] = !!open;
      sim.setGasValve(which, gasLatch[which]);
      document.querySelectorAll(`.gas-btn[data-gas="${which}"]`).forEach((b) => {
        b.classList.toggle('active', gasLatch[which]);
      });
    }

    function bindGasButton(el, which) {
      let downAt = 0;
      let wasOnBefore = false;

      el.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        downAt = performance.now();
        wasOnBefore = gasLatch[which];
        if (!wasOnBefore) setGasState(which, true);
      });

      const finish = () => {
        if (!downAt) return;
        const heldMs = performance.now() - downAt;
        downAt = 0;
        if (heldMs < 260) {
          // Quick click: toggle state
          setGasState(which, !wasOnBefore);
        } else {
          // Momentary hold-to-dose: close on release
          setGasState(which, false);
        }
      };

      el.addEventListener('pointerup', finish);
      el.addEventListener('pointercancel', finish);
      el.addEventListener('pointerleave', () => {
        if (downAt && performance.now() - downAt >= 260) finish();
      });
    }

    // Create Schematic & Charts
    const diagram = PTC10.diagram.createDiagram($('schematicHost'), {
      onNudgeValve: (delta) => {
        const next = Math.max(20, Math.min(95, sim.state.valveSet + delta));
        sim.setValve(next);
        rngValve.value = next.toFixed(1);
      },
      onBindGasButton: bindGasButton,
    });

    const mapChart = PTC10.charts.createMapChart($('mapCanvas'), $('mapTooltip'), simData);
    const stripChart = PTC10.charts.createStripChart($('stripCanvas'));

    // Populate Scenario Selector with optgroups
    const groups = {};
    for (const p of presets) {
      if (!groups[p.group]) {
        const og = document.createElement('optgroup');
        og.label = p.group;
        selPreset.appendChild(og);
        groups[p.group] = og;
      }
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.title;
      groups[p.group].appendChild(opt);
    }

    function loadPreset(presetId) {
      const p = presets.find((x) => x.id === presetId) || presets[0];
      currentPreset = p;
      selPreset.value = p.id;

      // Clear any latched gas valves
      ['co2', 'r134a', 'n2', 'vent'].forEach((k) => setGasState(k, false));

      // Reset variable-speed p2 match toggle on fresh scenario load
      chkMatchP2.checked = false;

      const ro = sim.initAtConditions({
        faultId: p.faultId,
        ...p.init,
      });

      sim.setCalcOptions({
        useReynoldsCorr: chkReynolds.checked,
        useBalanceLeakCorr: chkBalCorr.checked,
        matchDischPressureSpeed: false,
      });

      rngSpeed.value = String(Math.round(ro.controls.speedSet));
      rngValve.value = ro.controls.valveSet.toFixed(1);
      rngCooler.value = ro.controls.coolerSetC.toFixed(1);

      scenarioBadge.textContent = p.group === 'Guided Tutorials' ? 'Guided Tutorial' : 'Machine Scenario';
      scenarioText.textContent = p.summary;
      guideBody.innerHTML = p.guideHtml;

      stripChart.reset();
      stripChart.pushSample(ro);
      refreshAll(ro, true);
    }

    function setTimeRate(nextRate) {
      timeRate = nextRate;
      rateBtns.forEach((b) => {
        b.classList.toggle('active', Number(b.getAttribute('data-rate')) === timeRate);
      });
      // Close any latched manual gas dosing/vent valves when entering 100x fast-forward
      if (timeRate >= 100) {
        ['co2', 'r134a', 'n2', 'vent'].forEach((k) => setGasState(k, false));
      }
      // Match strip chart time horizon to speed multiplier (20 s @ 1x, 120 s @ 10x, 900 s = 15 min @ 100x)
      stripChart.setWindowSec(timeRate === 1 ? 20.0 : (timeRate === 10 ? 120.0 : 900.0));
      stripChart.render();
    }

    // Wire Header & Transport Controls
    selPreset.addEventListener('change', () => loadPreset(selPreset.value));

    btnPlay.addEventListener('click', () => {
      running = !running;
      btnPlay.textContent = running ? 'Pause' : 'Resume';
    });

    rateBtns.forEach((btn) => {
      btn.addEventListener('click', () => setTimeRate(Number(btn.getAttribute('data-rate'))));
    });

    btnReset.addEventListener('click', () => loadPreset(currentPreset.id));

    // Light / Dark theme toggle (matches pydata-sphinx-theme / sphinx-book-theme data-theme attribute,
    // and auto-syncs with parent ReadTheDocs page when embedded in an iframe)
    function applyTheme(theme, skipSave) {
      const next = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      if (btnTheme) {
        btnTheme.innerHTML = next === 'dark' ? '&#9728;' : '&#9790;';
        btnTheme.title = next === 'dark' ? 'Switch to light ccp docs theme' : 'Switch to dark ccp docs theme';
      }
      if (!skipSave) {
        try { root.localStorage.setItem('ccp_ptc10_theme', next); } catch (_) { /* file:// storage may be disabled */ }
      }
      mapChart.render(sim.getReadout(), sim.getRecordedPoints());
      stripChart.render();
    }

    let syncedWithParentDocs = false;
    try {
      if (root.parent && root.parent !== root && root.parent.document) {
        document.documentElement.classList.add('is-embedded');
        const parentHtml = root.parent.document.documentElement;
        const syncFromParent = () => {
          const pTheme = parentHtml.getAttribute('data-theme');
          if (pTheme === 'dark' || pTheme === 'light') {
            applyTheme(pTheme, true);
          }
        };
        syncFromParent();
        const ParentMO = root.parent.MutationObserver || root.MutationObserver;
        if (typeof ParentMO !== 'undefined') {
          const obs = new ParentMO(syncFromParent);
          obs.observe(parentHtml, { attributes: true, attributeFilter: ['data-theme'] });
        }
        syncedWithParentDocs = true;
      }
    } catch (_) {
      /* Cross-origin parent or standalone window */
    }

    if (!syncedWithParentDocs) {
      try {
        const saved = root.localStorage && root.localStorage.getItem('ccp_ptc10_theme');
        if (saved === 'dark' || saved === 'light') applyTheme(saved);
      } catch (_) { /* ignore */ }
    }

    if (btnTheme) {
      btnTheme.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme');
        applyTheme(cur === 'dark' ? 'light' : 'dark');
      });
    }

    // Wire Map Axis Tabs & Checkboxes
    document.querySelectorAll('#mapAxisTabs .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#mapAxisTabs .seg-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
        });
        mapChart.setAxis(btn.getAttribute('data-axis'));
      });
    });

    btnRecord.addEventListener('click', () => {
      const pt = sim.recordPoint();
      if (pt) refreshAll(sim.getReadout(), true);
    });

    btnClearPts.addEventListener('click', () => {
      sim.clearPoints();
      refreshAll(sim.getReadout(), true);
    });

    chkReynolds.addEventListener('change', () => {
      sim.setCalcOptions({ useReynoldsCorr: chkReynolds.checked });
      refreshAll(sim.getReadout(), true);
    });

    chkBalCorr.addEventListener('change', () => {
      sim.setCalcOptions({ useBalanceLeakCorr: chkBalCorr.checked });
      refreshAll(sim.getReadout(), true);
    });

    chkMatchP2.addEventListener('change', () => {
      sim.setCalcOptions({ matchDischPressureSpeed: chkMatchP2.checked });
      refreshAll(sim.getReadout(), true);
    });

    chkShowRotor.addEventListener('change', () => {
      legRotor.hidden = !chkShowRotor.checked;
      mapChart.setShowRotor(chkShowRotor.checked);
    });

    // Wire Operator Control Desk
    rngSpeed.addEventListener('input', () => sim.setSpeed(Number(rngSpeed.value)));
    document.querySelectorAll('[data-speed-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = Math.max(5000, Math.min(9500, sim.state.speedSet + Number(btn.getAttribute('data-speed-step'))));
        sim.setSpeed(next);
        rngSpeed.value = String(Math.round(next));
      });
    });

    btnAutoSpeed.addEventListener('click', () => {
      const ro = sim.getReadout();
      // Match design Mach number Ma_c = u_c / a_1c -> N_t = N_c * (a_1t / a_1c)
      const a1Test = ro.ptc.test.a1_ms;
      const uTipC = (0.5 * simData.machine.D_m * simData.machine.speed_design_rpm * 2 * Math.PI) / 60.0;
      const machDesign = simData.guarantee.mach;
      const uTipTarget = machDesign * a1Test * 0.968; // slight volume-ratio centering factor for real-gas k_v
      const rpmTarget = Math.round((uTipTarget / (0.5 * simData.machine.D_m)) * (60.0 / (2 * Math.PI)));
      const clamped = Math.max(5000, Math.min(9500, rpmTarget));
      sim.setSpeed(clamped);
      rngSpeed.value = String(clamped);
    });

    rngValve.addEventListener('input', () => sim.setValve(Number(rngValve.value)));
    document.querySelectorAll('[data-valve-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = Math.max(20, Math.min(95, sim.state.valveSet + Number(btn.getAttribute('data-valve-step'))));
        sim.setValve(next);
        rngValve.value = next.toFixed(1);
      });
    });

    document.querySelectorAll('.desk-card .gas-btn').forEach((btn) => {
      bindGasButton(btn, btn.getAttribute('data-gas'));
    });

    rngCooler.addEventListener('input', () => sim.setCooler(Number(rngCooler.value)));

    // Strip chart ripple zoom button
    btnZoomDp.addEventListener('click', () => {
      const next = !stripChart.getMagnify();
      stripChart.setMagnify(next);
      btnZoomDp.classList.toggle('active', next);
      stripChart.render();
    });

    // Notebook Tabs
    document.querySelectorAll('#nbTabs .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-nbtab');
        document.querySelectorAll('#nbTabs .seg-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
        });
        $('paneGuide').hidden = tab !== 'guide';
        $('paneSim').hidden = tab !== 'sim';
        $('panePts').hidden = tab !== 'pts';
      });
    });

    // Keyboard shortcuts (Space = Play/Pause, 1/2/3 = 1x/10x/100x, P = Record Point, R = Reset)
    document.addEventListener('keydown', (ev) => {
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        btnPlay.click();
      } else if (ev.key === '1') {
        setTimeRate(1);
      } else if (ev.key === '2') {
        setTimeRate(10);
      } else if (ev.key === '3') {
        setTimeRate(100);
      } else if (ev.key === 'p' || ev.key === 'P') {
        ev.preventDefault();
        btnRecord.click();
      } else if (ev.key === 'r' || ev.key === 'R') {
        ev.preventDefault();
        btnReset.click();
      }
    });

    // Resize redraw
    root.addEventListener('resize', () => {
      mapChart.render(sim.getReadout(), sim.getRecordedPoints());
      stripChart.render();
    });

    // Render PTC 10 Similarity Gauges
    function renderSimilarityPane(ro) {
      const s = ro.ptc.similarity;
      const t = ro.ptc.test;

      function gaugeRow(title, valStr, ok, val, minScale, maxScale, loOk, hiOk) {
        const pct = (v) => Math.max(0, Math.min(100, ((v - minScale) / (maxScale - minScale)) * 100));
        const leftOk = pct(loOk);
        const widthOk = Math.max(1, pct(hiOk) - leftOk);
        const markerPos = pct(val);
        const badgeCls = ok ? 'pill pill-ok' : 'pill pill-bad';
        return `
          <div class="sim-row">
            <div class="sim-row-head">
              <span><b>${title}</b> <small class="muted">[${loOk.toFixed(2)} .. ${hiOk.toFixed(2)}]</small></span>
              <span class="${badgeCls}">${valStr} &middot; ${ok ? 'PASS' : 'FAIL'}</span>
            </div>
            <div class="sim-track">
              <div class="sim-zone-ok" style="left:${leftOk.toFixed(1)}%;width:${widthOk.toFixed(1)}%"></div>
              <div class="sim-marker" style="left:${markerPos.toFixed(1)}%"></div>
            </div>
          </div>`;
      }

      simBars.innerHTML =
        gaugeRow('Volume ratio (v₁/v₂)_t / (v₁/v₂)_c', s.vrRatio.toFixed(3), s.vrOk, s.vrRatio, 0.80, 1.20, 0.95, 1.05) +
        gaugeRow('Mach departure (Ma_t − Ma_c)', (s.machDiff >= 0 ? '+' : '') + s.machDiff.toFixed(3), s.machOk, s.machDiff, -0.22, 0.22, s.machLimits[0], s.machLimits[1]) +
        gaugeRow(
          'Reynolds ratio log₁₀(Re_t / Re_c)',
          `${(s.reRatio * 100).toFixed(1)}%`,
          s.reOk,
          Math.log10(Math.max(0.02, s.reRatio)),
          -1.6,
          0.6,
          Math.log10(Math.max(0.02, s.reLimits[0])),
          Math.min(0.6, Math.log10(s.reLimits[1]))
        );

      simCompare.innerHTML =
        `Test: Ma = <b>${t.mach.toFixed(3)}</b> (ref ${s.refDesign.mach.toFixed(3)}) &middot; ` +
        `v₁/v₂ = <b>${t.vr.toFixed(2)}</b> (ref ${s.refDesign.vr.toFixed(2)}) &middot; ` +
        `Re = <b>${(t.reynolds / 1e6).toFixed(2)}&times;10⁶</b> (ref ${(s.refDesign.reynolds / 1e6).toFixed(2)}&times;10⁶)`;

      const hints = [];
      if (!s.vrOk) {
        if (s.vrRatio < 0.95) hints.push('Volume ratio is too low: increase compressor speed N_t or inject heavier R134a.');
        else hints.push('Volume ratio is too high: lower compressor speed N_t or reduce R134a fraction.');
      }
      if (!s.machOk) {
        if (s.machDiff < s.machLimits[0]) hints.push('Mach number is too low: inject + R134a to lower gas speed of sound or raise speed.');
        else hints.push('Mach number is too high: lower speed N_t or add + CO₂ / + N₂.');
      }
      if (!s.reOk) {
        hints.push('Reynolds number is below PTC 10 Type 2 minimum (10% of design at Re > 5×10⁵): inject + CO₂ / + R134a to raise loop suction pressure p₁!');
      }

      if (hints.length === 0) {
        simAdvice.className = 'sim-advice verdict-pass';
        simAdvice.innerHTML = '<b>All ASME PTC 10 Type 2 similarity limits satisfied.</b> Test power is reduced by ~94% while preserving compressible gas dynamics.';
      } else {
        simAdvice.className = 'sim-advice verdict-fail';
        simAdvice.innerHTML = '<b>Action required:</b> ' + hints.join(' ');
      }
    }

    // Render API 617 Guarantee Verdict & Recorded Points Table
    function renderPointsAndVerdict() {
      const pts = sim.getRecordedPoints();
      ptCount.textContent = String(pts.length);
      nbPtCount.textContent = String(pts.length);

      if (pts.length === 0) {
        ptsTbody.innerHTML = '<tr><td colspan="9" class="empty-row">No points recorded yet. Stabilize bench and click <b>Record test point</b>.</td></tr>';
      } else {
        ptsTbody.innerHTML = pts.map((p) => {
          const t = p.ptc.test;
          const c = p.ptc.converted;
          const ok = p.ptc.similarity.allType2Ok;
          return `
            <tr>
              <td><b>P${p.index}</b></td>
              <td>${Math.round(t.speed_rpm)} / ${t.p1_bara.toFixed(2)}&rarr;${t.p2_bara.toFixed(2)}</td>
              <td>${Math.round(t.Q1_m3h)} <small class="muted">(${t.bal_frac_pct.toFixed(1)}%)</small></td>
              <td><b>${Math.round(c.Q1_m3h)}</b></td>
              <td>${c.Hp_kJkg.toFixed(1)}</td>
              <td>${c.eff_pct.toFixed(1)}%</td>
              <td>${Math.round(c.power_shaft_kW)}</td>
              <td><span class="pill ${ok ? 'pill-ok' : 'pill-bad'}">${ok ? 'OK' : 'OUT'}</span></td>
              <td><button type="button" class="pt-del" data-del="${p.index}" title="Delete P${p.index}">&times;</button></td>
            </tr>`;
        }).join('');

        ptsTbody.querySelectorAll('.pt-del').forEach((btn) => {
          btn.addEventListener('click', () => {
            sim.deletePoint(Number(btn.getAttribute('data-del')));
            refreshAll(sim.getReadout(), true);
          });
        });
      }

      const sum = sim.evaluateGuaranteeSummary();
      if (!sum) {
        verdictBox.className = 'verdict-box verdict-empty';
        verdictBox.innerHTML = 'Record at least 2 test points bracketing <b>9,000 m&sup3;/h</b> converted flow to compute the API 617 guarantee verdict.';
      } else if (!sum.bracketed) {
        verdictBox.className = 'verdict-box verdict-empty';
        verdictBox.innerHTML = `${sum.count} point(s) recorded (${Math.round(sum.qMin)}–${Math.round(sum.qMax)} m&sup3;/h). Capture points on both sides of <b>9,000 m&sup3;/h</b> to evaluate guarantee.`;
      } else {
        const cls = sum.overallPass ? 'verdict-box verdict-pass' : 'verdict-box verdict-fail';
        const title = sum.overallPass
          ? `API 617 GUARANTEE PASS @ 9,000 m³/h (${sum.speed_rpm.toLocaleString('en-US')} RPM)`
          : `API 617 GUARANTEE NON-COMPLIANCE @ 9,000 m³/h (${sum.speed_rpm.toLocaleString('en-US')} RPM)`;
        const sign = (v) => (v >= 0 ? '+' : '') + v.toFixed(2);
        verdictBox.className = cls;
        verdictBox.innerHTML = `
          <div><b>${title}</b> ${!sum.allSimOk ? ' &middot; <i>Warning: point(s) outside PTC 10 Type 2 limits</i>' : ''}</div>
          <div class="verdict-grid">
            <div class="verdict-cell"><span>Head H_p</span><b>${sum.Hp_kJkg.toFixed(1)} kJ/kg</b> (${sign(sum.dHpPct)}%)</div>
            <div class="verdict-cell"><span>Flange η_p</span><b>${sum.eff_pct.toFixed(2)}%</b> (${sign(sum.dEffPts)} pts)</div>
            <div class="verdict-cell"><span>Disch. p₂</span><b>${sum.p2_bara.toFixed(2)} bara</b> (${sign(sum.dP2Pct)}%)</div>
            <div class="verdict-cell"><span>Shaft Power</span><b>${Math.round(sum.power_shaft_kW)} kW</b> (${sign(sum.dPowerPct)}% / +4%)</div>
          </div>`;
      }
    }

    function formatClock(sec) {
      if (sec < 600) {
        const m = Math.floor(sec / 60);
        const s = sec - m * 60;
        return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
      }
      if (sec < 3600) {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec - m * 60);
        return `${m}m ${String(s).padStart(2, '0')}s`;
      }
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec - h * 3600) / 60);
      return `${h}h ${String(m).padStart(2, '0')}m`;
    }

    function refreshAll(ro, forceNotebook) {
      simClock.textContent = formatClock(ro.t);

      // Gas chromatograph
      gcCo2.textContent = `${(ro.gas.yCo2 * 100).toFixed(1)}%`;
      gcR134a.textContent = `${(ro.gas.yR134a * 100).toFixed(1)}%`;
      gcN2.textContent = `${(ro.gas.yN2 * 100).toFixed(1)}%`;
      gcMw.textContent = ro.gas.mw_gmol.toFixed(1);

      // Top status pills
      const simOk = ro.ptc.similarity.allType2Ok;
      pillSimilarity.className = `pill ${simOk ? 'pill-ok' : 'pill-bad'}`;
      pillSimilarity.textContent = simOk ? 'PTC 10 Type 2: Compliant' : 'PTC 10 Type 2: Out of bounds';

      const dyn = ro.dynamics;
      if (dyn.thermallyStable) {
        pillThermal.className = 'pill pill-ok';
        pillThermal.textContent = 'Thermal: Soaked';
      } else {
        const sgn = dyn.dT2dt_Cmin >= 0 ? '+' : '';
        pillThermal.className = 'pill pill-warn';
        pillThermal.textContent = `Thermal soak: ${sgn}${dyn.dT2dt_Cmin.toFixed(2)} °C/min`;
      }

      const reg = dyn.flowRegime;
      if (reg === 'surge') {
        pillRegime.className = 'pill pill-bad';
        pillRegime.textContent = `SURGE (Cycle #${Math.max(1, ro.dynamics.surgeCycles)})`;
      } else if (reg === 'incipient') {
        pillRegime.className = 'pill pill-warn';
        pillRegime.textContent = `Pre-surge ripple (${ro.dynamics.dpOscPct.toFixed(1)}%)`;
      } else {
        pillRegime.className = 'pill pill-ok';
        pillRegime.textContent = 'Flow: Stable';
      }

      pillPowerCompare.textContent =
        `Test Power: ${Math.round(ro.ptc.test.power_shaft_kW)} kW → Conv: ${Math.round(ro.ptc.converted.power_shaft_kW).toLocaleString('en-US')} kW`;

      // Map subtitle & record readiness
      const convSpd = ro.ptc.converted.speed_rpm;
      mapSubtitle.innerHTML =
        `Expected curves @ 18.0 bara, 36.0 &deg;C (MW 22.97) vs test points converted to <b>${convSpd.toLocaleString('en-US')} RPM</b>`;

      btnRecord.disabled = reg === 'surge';
      if (reg === 'surge') {
        stabilityHint.style.color = 'var(--crimson)';
        stabilityHint.textContent = 'In active surge · open HV-101 first';
      } else if (!dyn.thermallyStable) {
        const sgn = dyn.dT2dt_Cmin >= 0 ? '+' : '';
        stabilityHint.style.color = 'var(--warn)';
        stabilityHint.textContent = `Thermal soak (${sgn}${dyn.dT2dt_Cmin.toFixed(2)} °C/min) · use 100× (~15m) to settle`;
      } else if (reg === 'incipient') {
        stabilityHint.style.color = 'var(--warn)';
        stabilityHint.textContent = `Soaked · min-flow ripple (${dyn.dpOscPct.toFixed(1)}%) · recordable`;
      } else {
        stabilityHint.style.color = 'var(--emerald)';
        stabilityHint.textContent = `Thermally soaked · Conv Q₁ = ${Math.round(ro.ptc.converted.Q1_m3h).toLocaleString('en-US')} m³/h`;
      }

      // Desk readouts
      valSpeed.textContent = Math.round(ro.instruments.speed_rpm).toLocaleString('en-US');
      valSpeedSub.innerHTML = `(${((ro.instruments.speed_rpm / simData.machine.speed_design_rpm) * 100).toFixed(1)}% N<sub>c</sub>)`;
      valValve.textContent = ro.controls.valveActual.toFixed(1);
      valInv.textContent = ro.gas.inventory_kg.toFixed(1);
      valCooler.textContent = ro.controls.coolerSetC.toFixed(1);
      valT1Live.textContent = ro.instruments.T1_C.toFixed(1);

      // Strip chart KPIs
      kpiDp1.textContent = ro.instruments.dp1_kPa.toFixed(2);
      kpiOsc.textContent = ro.dynamics.dpOscPct.toFixed(1);
      kpiOscWrap.style.color = reg === 'surge' ? 'var(--crimson)' : (reg === 'incipient' ? 'var(--warn)' : 'var(--emerald)');
      kpiQ1Test.textContent = Math.round(ro.ptc.test.Q1_m3h).toLocaleString('en-US');
      kpiBalFlow.textContent = Math.round(ro.ptc.test.m_bal_kgh).toLocaleString('en-US');
      kpiBalPct.textContent = `(${ro.ptc.test.bal_frac_pct.toFixed(1)}%)`;

      diagram.update(ro);
      mapChart.render(ro, sim.getRecordedPoints());
      stripChart.render();
      renderSimilarityPane(ro);
      if (forceNotebook) renderPointsAndVerdict();
    }

    // Load initial preset
    loadPreset(presets[0].id);

    // 60 fps simulation loop (throttling DOM text updates to ~15 Hz while physics & canvas run smoothly)
    let lastRaf = performance.now();
    let uiAccum = 0;
    function tick(now) {
      const dtWall = Math.min(0.08, Math.max(0.0, (now - lastRaf) / 1000.0));
      lastRaf = now;
      if (running && dtWall > 0) {
        const ro = sim.advance(dtWall * timeRate);
        stripChart.pushSample(ro);
        uiAccum += dtWall;
        if (uiAccum >= 0.065) {
          uiAccum = 0;
          refreshAll(ro, false);
        } else {
          mapChart.render(ro, sim.getRecordedPoints());
          stripChart.render();
        }
      }
      root.requestAnimationFrame(tick);
    }
    root.requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
