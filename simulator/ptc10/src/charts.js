/* HiDPI Canvas Renderers:
 *  1. Overlaid Compressor Performance Map (Expected Design Curves vs Live & Recorded Converted Test Points)
 *  2. Live Flow Orifice FE-101 dP & Loop Pressures Surge Strip Chart
 */
(function (root) {
  'use strict';
  const PTC10 = root.PTC10 || (root.PTC10 = {});

  const AXIS_META = {
    head: {
      key: 'Hp_kJkg',
      rotorKey: 'Hp_kJkg',
      label: 'Polytropic head H_p (kJ/kg)',
      unit: 'kJ/kg',
      yMin: 60,
      yMax: 245,
      step: 30,
      decimals: 1,
    },
    eff: {
      key: 'eff_pct',
      rotorKey: 'eff_pct',
      label: 'Polytropic efficiency η_p (%)',
      unit: '%',
      yMin: 64,
      yMax: 88,
      step: 4,
      decimals: 1,
    },
    p2: {
      key: 'p2_bara',
      rotorKey: null,
      label: 'Discharge pressure p₂ (bara)',
      unit: 'bara',
      yMin: 35,
      yMax: 110,
      step: 15,
      decimals: 1,
    },
    power: {
      key: 'power_shaft_kW',
      rotorKey: null,
      label: 'Absorbed shaft power P (kW)',
      unit: 'kW',
      yMin: 3000,
      yMax: 13000,
      step: 2000,
      decimals: 0,
    },
  };

  // Read active ccp documentation theme tokens (supports sphinx-book-theme light & dark modes)
  function getThemePalette() {
    const dark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
    return dark
      ? {
          dark: true,
          bg: '#1b2028',
          grid: '#283240',
          frame: '#677384',
          ink: '#ced6dd',
          muted: '#9ca4af',
          blue: '#4da3ff',
          orange: '#ff9233',
          green: '#4ec94e',
          red: '#f05454',
          purple: '#b48ead',
          grayCurve: '#6c7d92',
          grayLabel: '#8b9bb0',
          surgeFill: 'rgba(240, 84, 84, 0.09)',
          crosshair: 'rgba(206, 214, 221, 0.25)',
          markerRim: '#1b2028',
          rotorFill: '#0b2e1b',
        }
      : {
          dark: false,
          bg: '#ffffff',
          grid: '#EBF0F8',     // ccp/plotly_theme.py exact gridcolor
          frame: '#222832',    // ccp/plotly_theme.py mirrored axis frame
          ink: '#2a3f5f',      // ccp/plotly_theme.py exact font.color
          muted: '#48566b',
          blue: '#1f77b4',     // ccp/plotly_theme.py tableau blue
          orange: '#ff7f0e',   // ccp/plotly_theme.py tableau orange
          green: '#2ca02c',    // ccp/plotly_theme.py tableau green
          red: '#d62728',      // ccp/plotly_theme.py tableau red
          purple: '#9467bd',   // ccp/plotly_theme.py tableau purple
          grayCurve: '#a2b1c6',
          grayLabel: '#67788d',
          surgeFill: 'rgba(214, 39, 40, 0.055)',
          crosshair: 'rgba(42, 63, 95, 0.22)',
          markerRim: '#ffffff',
          rotorFill: '#e8f7e8',
        };
  }

  function setupHiDPI(canvas) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(220, Math.floor(rect.width));
    const h = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(2.5, root.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // Monotone piecewise cubic Hermite (PCHIP) sampler for smooth converted test curves
  function sampleMonotoneCurve(pts, nSamples) {
    if (pts.length < 2) return pts;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const n = xs.length;
    if (n === 2) return pts;

    const dx = [], sec = [];
    for (let i = 0; i < n - 1; i++) {
      const h = Math.max(1.0, xs[i + 1] - xs[i]);
      dx.push(h);
      sec.push((ys[i + 1] - ys[i]) / h);
    }
    const m = new Array(n);
    m[0] = sec[0];
    m[n - 1] = sec[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (sec[i - 1] * sec[i] <= 0) m[i] = 0;
      else m[i] = 0.5 * (sec[i - 1] + sec[i]);
    }
    const out = [];
    for (let s = 0; s <= nSamples; s++) {
      const x = xs[0] + (s / nSamples) * (xs[n - 1] - xs[0]);
      let seg = n - 2;
      for (let i = 0; i < n - 1; i++) {
        if (x <= xs[i + 1]) { seg = i; break; }
      }
      const h = dx[seg];
      const t = Math.max(0, Math.min(1, (x - xs[seg]) / h));
      const t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      const y = h00 * ys[seg] + h10 * h * m[seg] + h01 * ys[seg + 1] + h11 * h * m[seg + 1];
      out.push({ x, y });
    }
    return out;
  }

  // ------------------------------------------------------------------ 1. Overlaid Performance Map
  function createMapChart(canvas, tooltipEl, simData) {
    let axisId = 'head';
    let showRotor = false;
    let hitTargets = [];
    let lastArgs = null;

    const xMin = 4200;
    const xMax = 12800;

    function setAxis(newAxis) {
      if (AXIS_META[newAxis]) {
        axisId = newAxis;
        if (lastArgs) render(lastArgs.readout, lastArgs.recordedPoints);
      }
    }

    function setShowRotor(flag) {
      showRotor = !!flag;
      if (lastArgs) render(lastArgs.readout, lastArgs.recordedPoints);
    }

    // Mouse hover tooltip
    canvas.addEventListener('mousemove', (ev) => {
      if (!tooltipEl || !hitTargets.length) return;
      const r = canvas.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const my = ev.clientY - r.top;
      let best = null, bestD = 16;
      for (const h of hitTargets) {
        const d = Math.hypot(mx - h.px, my - h.py);
        if (d < bestD) { bestD = d; best = h; }
      }
      if (best) {
        tooltipEl.innerHTML = best.html;
        tooltipEl.hidden = false;
        const left = Math.min(r.width - 245, Math.max(8, best.px + 12));
        const top = Math.max(8, best.py - 18);
        tooltipEl.style.left = `${left}px`;
        tooltipEl.style.top = `${top}px`;
      } else {
        tooltipEl.hidden = true;
      }
    });

    canvas.addEventListener('mouseleave', () => {
      if (tooltipEl) tooltipEl.hidden = true;
    });

    function render(readout, recordedPoints) {
      lastArgs = { readout, recordedPoints };
      const pal = getThemePalette();
      const { ctx, w, h } = setupHiDPI(canvas);
      const meta = AXIS_META[axisId];
      const pad = { l: 58, r: 22, t: 16, b: 38 };
      const pw = Math.max(80, w - pad.l - pad.r);
      const ph = Math.max(80, h - pad.t - pad.b);

      const xToPx = (q) => pad.l + ((q - xMin) / (xMax - xMin)) * pw;
      const yToPx = (v) => pad.t + (1.0 - (v - meta.yMin) / (meta.yMax - meta.yMin)) * ph;

      ctx.clearRect(0, 0, w, h);
      hitTargets = [];

      // Plot background (ccp plotly_theme paper_bgcolor / plot_bgcolor)
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      // Gridlines & ticks (#EBF0F8 grid, #2a3f5f labels)
      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillStyle = pal.ink;

      ctx.textAlign = 'center';
      for (let q = 5000; q <= 12000; q += 1000) {
        const px = xToPx(q);
        ctx.beginPath();
        ctx.moveTo(px, pad.t);
        ctx.lineTo(px, pad.t + ph);
        ctx.stroke();
        if (q % 2000 === 0 || q === 5000 || q === 9000 || q === 11000) {
          ctx.fillText(q.toLocaleString('en-US'), px, pad.t + ph + 15);
        }
      }

      ctx.textAlign = 'right';
      for (let y = meta.yMin; y <= meta.yMax + 1e-6; y += meta.step) {
        const py = yToPx(y);
        ctx.beginPath();
        ctx.moveTo(pad.l, py);
        ctx.lineTo(pad.l + pw, py);
        ctx.stroke();
        ctx.fillText(meta.decimals === 0 ? String(Math.round(y)) : y.toFixed(0), pad.l - 7, py + 3.5);
      }

      // Axis titles
      ctx.save();
      ctx.font = '500 11.5px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'center';
      ctx.fillText('Contract suction volume flow Q₁ (m³/h)', pad.l + pw * 0.5, h - 6);
      ctx.translate(14, pad.t + ph * 0.5);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(meta.label, 0, 0);
      ctx.restore();

      // Clip inside plot box for curves
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.l, pad.t, pw, ph);
      ctx.clip();

      // 1. Surge envelope shading & dashed Surge Line (tableau red #d62728)
      const sLine = simData.surge_line;
      if (sLine && sLine.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(pad.l, yToPx(sLine[0][meta.key]));
        for (const sp of sLine) {
          ctx.lineTo(xToPx(sp.Q1_m3h), yToPx(sp[meta.key]));
        }
        ctx.lineTo(pad.l, yToPx(sLine[sLine.length - 1][meta.key]));
        ctx.closePath();
        ctx.fillStyle = pal.surgeFill;
        ctx.fill();

        ctx.beginPath();
        sLine.forEach((sp, idx) => {
          const px = xToPx(sp.Q1_m3h), py = yToPx(sp[meta.key]);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = pal.red;
        ctx.lineWidth = 1.7;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 2. Expected Design Speed Curves (tableau blue #1f77b4 for design speed)
      const nDesign = simData.machine.speed_design_rpm;
      for (const curve of simData.design_curves) {
        const isDes = curve.speed_rpm === nDesign;
        ctx.beginPath();
        curve.points.forEach((pt, idx) => {
          const px = xToPx(pt.Q1_m3h);
          const py = yToPx(pt[meta.key]);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = isDes ? pal.blue : pal.grayCurve;
        ctx.lineWidth = isDes ? 2.6 : 1.35;
        ctx.stroke();

        // Direct speed label: on efficiency map, place above each curve's peak so labels never collide;
        // on head / pressure / power maps, place near the right-hand stonewall end.
        let lx, ly;
        if (axisId === 'eff') {
          let pk = curve.points[0];
          for (const p of curve.points) {
            if (p.eff_pct > pk.eff_pct) pk = p;
          }
          lx = xToPx(pk.Q1_m3h) - 14;
          ly = yToPx(pk.eff_pct) - (isDes ? 7 : 5);
        } else {
          const labelPt = curve.points[curve.points.length - 1];
          lx = Math.min(pad.l + pw - 38, xToPx(labelPt.Q1_m3h) + 5);
          ly = yToPx(labelPt[meta.key]) + 3;
        }
        ctx.font = isDes ? '600 10.2px "IBM Plex Mono", monospace' : '9.8px "IBM Plex Mono", monospace';
        ctx.fillStyle = isDes ? pal.blue : pal.grayLabel;
        ctx.textAlign = 'left';
        ctx.fillText(`${curve.speed_rpm}`, lx, ly);
      }

      // If variable-speed matched p2 mode is active, draw expected curve scaled to matched speed
      const convSpd = readout.ptc.converted.speed_rpm;
      if (convSpd !== nDesign) {
        const desCurve = simData.design_curves.find((c) => c.speed_rpm === nDesign);
        if (desCurve) {
          const r = convSpd / nDesign;
          ctx.beginPath();
          desCurve.points.forEach((pt, idx) => {
            const qScaled = pt.Q1_m3h * r;
            let yScaled = pt[meta.key];
            if (axisId === 'head') yScaled = pt.Hp_kJkg * r * r;
            else if (axisId === 'power') yScaled = pt.power_shaft_kW * r * r * r;
            else if (axisId === 'p2') yScaled = 18.0 + (pt.p2_bara - 18.0) * r * r;
            const px = xToPx(qScaled), py = yToPx(yScaled);
            if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = pal.blue;
          ctx.lineWidth = 1.8;
          ctx.setLineDash([6, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 3. Guarantee Target Crosshair & Diamond (9,000 m³/h)
      const g = simData.guarantee;
      const gx = xToPx(g.Q1_m3h);
      const gy = yToPx(g[meta.key]);

      ctx.strokeStyle = pal.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(gx, pad.t);
      ctx.lineTo(gx, pad.t + ph);
      ctx.moveTo(pad.l, gy);
      ctx.lineTo(pad.l + pw, gy);
      ctx.stroke();
      ctx.setLineDash([]);

      // On Shaft Power view, mark API 617 +4% ceiling at guarantee flow
      if (axisId === 'power') {
        const pyLim = yToPx(g.power_shaft_kW * 1.04);
        ctx.strokeStyle = pal.red;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(gx - 22, pyLim);
        ctx.lineTo(gx + 22, pyLim);
        ctx.stroke();
        ctx.font = '600 9.5px "IBM Plex Mono", monospace';
        ctx.fillStyle = pal.red;
        ctx.textAlign = 'left';
        ctx.fillText('+4% API limit', gx + 25, pyLim + 3);
      }

      // Guarantee diamond marker
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = pal.ink;
      ctx.strokeStyle = pal.markerRim;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5.5, -5.5, 11, 11);
      ctx.strokeRect(-5.5, -5.5, 11, 11);
      ctx.restore();

      hitTargets.push({
        px: gx,
        py: gy,
        html: `<b>Contract Guarantee (${nDesign} RPM)</b><br>Q₁ = ${g.Q1_m3h.toFixed(0)} m³/h<br>H_p = ${g.Hp_kJkg.toFixed(1)} kJ/kg · η_p = ${g.eff_pct.toFixed(1)}%<br>p₂ = ${g.p2_bara.toFixed(2)} bara · P = ${g.power_shaft_kW.toFixed(0)} kW`,
      });

      // 4. Internal Rotor Converted Points (tableau green #2ca02c)
      if (showRotor && meta.rotorKey) {
        if (recordedPoints.length >= 2) {
          const rSorted = [...recordedPoints]
            .map((p) => ({ x: p.ptc.converted.rotor.Q1_m3h, y: p.ptc.converted.rotor[meta.rotorKey] }))
            .sort((a, b) => a.x - b.x);
          const rSmooth = sampleMonotoneCurve(rSorted, 36);
          ctx.beginPath();
          rSmooth.forEach((pt, idx) => {
            const px = xToPx(pt.x), py = yToPx(pt.y);
            if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = pal.green;
          ctx.lineWidth = 2.0;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        for (const rp of recordedPoints) {
          const rot = rp.ptc.converted.rotor;
          const rx = xToPx(rot.Q1_m3h);
          const ry = yToPx(rot[meta.rotorKey]);
          ctx.fillStyle = pal.rotorFill;
          ctx.strokeStyle = pal.green;
          ctx.lineWidth = 2;
          ctx.fillRect(rx - 4.5, ry - 4.5, 9, 9);
          ctx.strokeRect(rx - 4.5, ry - 4.5, 9, 9);
          hitTargets.push({
            px: rx,
            py: ry,
            html: `<b>P${rp.index} Internal Rotor (FE-102 separated)</b><br>Q_rotor = ${Math.round(rot.Q1_m3h)} m³/h<br>H_p,r = ${rot.Hp_kJkg.toFixed(1)} kJ/kg · η_p,r = ${rot.eff_pct.toFixed(2)}%`,
          });
        }
        // Live rotor square
        const liveRot = readout.ptc.converted.rotor;
        const lrx = xToPx(liveRot.Q1_m3h), lry = yToPx(liveRot[meta.rotorKey]);
        ctx.strokeStyle = pal.green;
        ctx.lineWidth = 1.8;
        ctx.strokeRect(lrx - 5, lry - 5, 10, 10);
      }

      // 5. Recorded & Converted Flange-to-Flange Test Curve + Markers (tableau orange #ff7f0e)
      if (recordedPoints.length >= 2) {
        const fSorted = [...recordedPoints]
          .map((p) => ({ x: p.ptc.converted.Q1_m3h, y: p.ptc.converted[meta.key] }))
          .sort((a, b) => a.x - b.x);
        const fSmooth = sampleMonotoneCurve(fSorted, 40);
        ctx.beginPath();
        fSmooth.forEach((pt, idx) => {
          const px = xToPx(pt.x), py = yToPx(pt.y);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = pal.orange;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      for (const rp of recordedPoints) {
        const c = rp.ptc.converted;
        const t = rp.ptc.test;
        const simOk = rp.ptc.similarity.allType2Ok;
        const px = xToPx(c.Q1_m3h);
        const py = yToPx(c[meta.key]);

        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = simOk ? pal.orange : pal.bg;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = simOk ? pal.markerRim : pal.red;
        ctx.stroke();

        ctx.font = '700 10px "IBM Plex Mono", monospace';
        ctx.fillStyle = pal.orange;
        ctx.textAlign = 'left';
        ctx.fillText(`P${rp.index}`, px + 7, py - 5);

        hitTargets.push({
          px,
          py,
          html: `<b>Recorded Point P${rp.index} (${c.speed_rpm} RPM)</b><br>` +
            `Converted: Q₁ = ${Math.round(c.Q1_m3h)} m³/h · ${meta.unit === '%' ? c[meta.key].toFixed(2) : c[meta.key].toFixed(1)} ${meta.unit}<br>` +
            `Raw Test: N = ${Math.round(t.speed_rpm)} RPM, Q₁ = ${Math.round(t.Q1_m3h)} m³/h<br>` +
            `p₁→p₂ = ${t.p1_bara.toFixed(2)}→${t.p2_bara.toFixed(2)} bara, T₂ = ${t.T2_C.toFixed(1)} °C<br>` +
            `PTC 10 Type 2: <b>${simOk ? 'PASS' : 'OUT OF BOUNDS'}</b>`,
        });
      }

      // 6. Live Converted Operating Point Cursor
      const liveC = readout.ptc.converted;
      const lx = xToPx(liveC.Q1_m3h);
      const ly = yToPx(liveC[meta.key]);
      const reg = readout.dynamics.flowRegime;
      const ringColor = reg === 'surge' ? pal.red : pal.orange;

      // Outer halo
      ctx.beginPath();
      ctx.arc(lx, ly, 10, 0, Math.PI * 2);
      ctx.fillStyle = reg === 'surge' ? 'rgba(214, 39, 40, 0.20)' : 'rgba(255, 127, 14, 0.20)';
      ctx.fill();

      // Crisp live ring
      ctx.beginPath();
      ctx.arc(lx, ly, 5.8, 0, Math.PI * 2);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = ringColor;
      ctx.stroke();

      hitTargets.push({
        px: lx,
        py: ly,
        html: `<b>Live Converted Operating Point</b><br>` +
          `Q₁,conv = ${Math.round(liveC.Q1_m3h)} m³/h<br>` +
          `H_p = ${liveC.Hp_kJkg.toFixed(1)} kJ/kg · η_p = ${liveC.eff_pct.toFixed(2)}%<br>` +
          `p₂ = ${liveC.p2_bara.toFixed(2)} bara · P = ${Math.round(liveC.power_shaft_kW)} kW`,
      });

      ctx.restore();

      // ccp/plotly_theme.py mirrored axis frame (showline: True, mirror: True, linewidth: 1.5)
      ctx.strokeStyle = pal.frame;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad.l, pad.t, pw, ph);
    }

    return { render, setAxis, setShowRotor, getAxis: () => axisId };
  }

  // ------------------------------------------------------------------ 2. Orifice FE-101 & Surge / Thermal Strip Chart
  function createStripChart(canvas) {
    let windowSec = 20.0;
    const MAX_KEEP_SEC = 1800.0; // retain up to 30 min of shop history
    const history = [];
    let magnifyRipples = true;
    let lastSampleT = -1;

    function reset() {
      history.length = 0;
      lastSampleT = -1;
    }

    function setMagnify(flag) {
      magnifyRipples = !!flag;
    }

    function getMagnify() {
      return magnifyRipples;
    }

    function setWindowSec(sec) {
      windowSec = Math.max(10.0, Math.min(1800.0, sec));
    }

    function pushSample(ro) {
      if (ro.t < lastSampleT) {
        history.length = 0;
      }
      // Sample at ~25 Hz when viewing short 20 s window, ~2-4 Hz when fast-forwarding multi-minute windows
      const minDt = windowSec <= 30 ? 0.038 : (windowSec <= 180 ? 0.20 : 1.0);
      if (ro.t - lastSampleT >= minDt || history.length === 0) {
        lastSampleT = ro.t;
        history.push({
          t: ro.t,
          dp1: ro.instruments.dp1_kPa,
          p1: ro.instruments.p1_bara,
          p2: ro.instruments.p2_bara,
          T2: ro.instruments.T2_C,
          regime: ro.dynamics.flowRegime,
        });
        const cutoff = ro.t - MAX_KEEP_SEC;
        while (history.length > 1600 || (history.length > 2 && history[0].t < cutoff)) {
          history.shift();
        }
      }
    }

    function formatAxisTime(sec) {
      if (windowSec >= 180) {
        const m = Math.floor(sec / 60);
        const s = Math.round(sec - m * 60);
        return s === 0 ? `${m}m` : `${m}m${String(s).padStart(2, '0')}s`;
      }
      return `${sec.toFixed(0)}s`;
    }

    function render() {
      const pal = getThemePalette();
      const { ctx, w, h } = setupHiDPI(canvas);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      const padL = 46, padR = 38, padT = 10, padB = 20, gap = 13;
      const pw = Math.max(80, w - padL - padR);
      const availH = Math.max(90, h - padT - padB - gap);
      const h1 = Math.round(availH * 0.54);
      const h2 = availH - h1;
      const y1Top = padT;
      const y2Top = padT + h1 + gap;

      const tEnd = history.length ? history[history.length - 1].t : 0;
      const tStart = Math.max(0, tEnd - windowSec);
      const tSpan = Math.max(5.0, tEnd - tStart);
      const tToPx = (t) => padL + ((t - tStart) / tSpan) * pw;

      const visible = history.filter((s) => s.t >= tStart - 1.0);

      // ---- Top Panel: FE-101 Orifice dP (kPa) ----
      let dpMin = 0, dpMax = 20;
      if (visible.length >= 2) {
        let lo = Infinity, hi = -Infinity, sum = 0;
        for (const s of visible) {
          if (s.dp1 < lo) lo = s.dp1;
          if (s.dp1 > hi) hi = s.dp1;
          sum += s.dp1;
        }
        const mean = sum / visible.length;
        if (magnifyRipples) {
          const halfSpan = Math.max(1.3, (hi - lo) * 0.68);
          dpMin = Math.min(lo - 0.3, mean - halfSpan);
          dpMax = Math.max(hi + 0.3, mean + halfSpan);
        } else {
          dpMin = Math.min(0, lo - 1.0);
          dpMax = Math.max(22, hi + 2.0);
        }
      }
      if (dpMax - dpMin < 1.0) dpMax = dpMin + 1.0;

      const dpToPy = (v) => y1Top + (1.0 - (v - dpMin) / (dpMax - dpMin)) * h1;

      ctx.fillStyle = pal.bg;
      ctx.fillRect(padL, y1Top, pw, h1);

      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'right';
      for (let i = 0; i <= 3; i++) {
        const val = dpMin + (i / 3) * (dpMax - dpMin);
        const py = dpToPy(val);
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + pw, py);
        ctx.stroke();
        ctx.fillText(val.toFixed(1), padL - 5, py + 3);
      }

      if (dpMin < 0 && dpMax > 0) {
        const py0 = dpToPy(0);
        ctx.strokeStyle = pal.red;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, py0);
        ctx.lineTo(padL + pw, py0);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (visible.length >= 2) {
        const lastReg = visible[visible.length - 1].regime;
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, y1Top, pw, h1);
        ctx.clip();

        ctx.beginPath();
        visible.forEach((s, idx) => {
          const px = tToPx(s.t), py = dpToPy(s.dp1);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = lastReg === 'surge' ? pal.red : (lastReg === 'incipient' ? pal.orange : pal.blue);
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.restore();
      }

      ctx.strokeStyle = pal.frame;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(padL, y1Top, pw, h1);
      ctx.font = '600 10.2px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'left';
      ctx.fillText('FE-101 Orifice ΔP (kPa)', padL + 6, y1Top + 13);

      // ---- Bottom Panel: Loop Pressures p2/p1 (left axis, bara) & Discharge Temp T2 (right axis, °C) ----
      let pMax = 11.0;
      let tLo = Infinity, tHi = -Infinity;
      for (const s of visible) {
        if (s.p2 + 1.0 > pMax) pMax = Math.ceil(s.p2 + 1.0);
        if (s.T2 < tLo) tLo = s.T2;
        if (s.T2 > tHi) tHi = s.T2;
      }
      if (!Number.isFinite(tLo)) { tLo = 110; tHi = 135; }
      const tMid = 0.5 * (tLo + tHi);
      const tHalf = Math.max(4.0, (tHi - tLo) * 0.65);
      const T2Min = tMid - tHalf;
      const T2Max = tMid + tHalf;

      const pMin = 0.0;
      const pToPy = (v) => y2Top + (1.0 - (v - pMin) / (pMax - pMin)) * h2;
      const t2ToPy = (v) => y2Top + (1.0 - (v - T2Min) / (T2Max - T2Min)) * h2;

      ctx.fillStyle = pal.bg;
      ctx.fillRect(padL, y2Top, pw, h2);

      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.font = '10px "IBM Plex Mono", monospace';
      for (let i = 0; i <= 2; i++) {
        const valP = pMin + (i / 2) * (pMax - pMin);
        const valT = T2Min + (i / 2) * (T2Max - T2Min);
        const py = pToPy(valP);
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + pw, py);
        ctx.stroke();
        ctx.fillStyle = pal.ink;
        ctx.textAlign = 'right';
        ctx.fillText(valP.toFixed(1), padL - 5, py + 3);
        ctx.fillStyle = pal.purple;
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.round(valT)}°`, padL + pw + 4, py + 3);
      }

      if (visible.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, y2Top, pw, h2);
        ctx.clip();

        // p2 discharge trace (tableau orange #ff7f0e)
        ctx.beginPath();
        visible.forEach((s, idx) => {
          const px = tToPx(s.t), py = pToPy(s.p2);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = pal.orange;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // p1 suction trace (tableau blue #1f77b4)
        ctx.beginPath();
        visible.forEach((s, idx) => {
          const px = tToPx(s.t), py = pToPy(s.p1);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = pal.blue;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // T2 discharge RTD thermal-soak curve (tableau purple #9467bd)
        ctx.beginPath();
        visible.forEach((s, idx) => {
          const px = tToPx(s.t), py = t2ToPy(s.T2);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = pal.purple;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        ctx.restore();
      }

      ctx.strokeStyle = pal.frame;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(padL, y2Top, pw, h2);
      ctx.font = '600 9.8px "IBM Plex Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = pal.orange;
      ctx.fillText('p₂ (bara)', padL + 6, y2Top + 12);
      ctx.fillStyle = pal.blue;
      ctx.fillText('p₁', padL + 58, y2Top + 12);
      ctx.fillStyle = pal.purple;
      ctx.fillText('T₂ RTD (°C)', padL + 78, y2Top + 12);

      // Time axis ticks
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'center';
      const nTicks = 4;
      for (let i = 0; i <= nTicks; i++) {
        const tv = tStart + (i / nTicks) * tSpan;
        const px = padL + (i / nTicks) * pw;
        ctx.fillText(formatAxisTime(tv), px, y2Top + h2 + 13);
      }
    }

    return { pushSample, render, reset, setMagnify, getMagnify, setWindowSec };
  }

  PTC10.charts = { createMapChart, createStripChart };
})(typeof globalThis !== 'undefined' ? globalThis : window);
