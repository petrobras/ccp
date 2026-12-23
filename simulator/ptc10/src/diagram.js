/* Interactive SVG Closed-Loop Test Stand Schematic (ccp Documentation Theme — Light & Dark). */
(function (root) {
  'use strict';
  const PTC10 = root.PTC10 || (root.PTC10 = {});

  function createDiagram(hostEl, handlers) {
    handlers = handlers || {};

    hostEl.innerHTML = `
      <svg viewBox="0 0 760 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="ASME PTC 10 closed-loop test bench P&amp;ID">
        <defs>
          <linearGradient id="compBodyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#3380aa"/>
            <stop offset="55%" stop-color="#235b7a"/>
            <stop offset="100%" stop-color="#173e54"/>
          </linearGradient>
          <linearGradient id="coolerGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--pst-color-primary-bg)"/>
            <stop offset="100%" stop-color="var(--surface-tint)"/>
          </linearGradient>
          <marker id="arrHot" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--ccp-orange)"/>
          </marker>
          <marker id="arrCold" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--ccp-blue)"/>
          </marker>
          <marker id="arrBal" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--ccp-purple)"/>
          </marker>
        </defs>

        <!-- ccp Plotly-style subtle grid (#EBF0F8 light / #232b36 dark) -->
        <g stroke="var(--svg-grid)" stroke-width="1">
          <line x1="0" y1="80" x2="760" y2="80"/>
          <line x1="0" y1="160" x2="760" y2="160"/>
          <line x1="0" y1="240" x2="760" y2="240"/>
          <line x1="0" y1="320" x2="760" y2="320"/>
          <line x1="152" y1="0" x2="152" y2="400"/>
          <line x1="304" y1="0" x2="304" y2="400"/>
          <line x1="456" y1="0" x2="456" y2="400"/>
          <line x1="608" y1="0" x2="608" y2="400"/>
        </g>

        <!-- ==================== MAIN CLOSED-LOOP PIPING ==================== -->
        <path d="M 322 128 L 322 68 L 470 68" fill="none" stroke="var(--svg-pipe-track)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
        <path id="pipeDisch" d="M 322 128 L 322 68 L 470 68" fill="none" stroke="var(--ccp-orange)" stroke-width="4" class="flow-anim" marker-end="url(#arrHot)"/>

        <path d="M 526 68 L 672 68 L 672 138" fill="none" stroke="var(--svg-pipe-track)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
        <path id="pipeThrot" d="M 526 68 L 672 68 L 672 138" fill="none" stroke="var(--ccp-orange)" stroke-opacity="0.78" stroke-width="3.5" class="flow-anim"/>

        <path d="M 672 226 L 672 292 L 188 292 L 188 206" fill="none" stroke="var(--svg-pipe-track)" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
        <path id="pipeSuct" d="M 672 226 L 672 292 L 188 292 L 188 206" fill="none" stroke="var(--ccp-blue)" stroke-width="4" class="flow-anim" marker-end="url(#arrCold)"/>

        <!-- External Balance-Piston Return Line (tableau purple #9467bd) -->
        <path d="M 348 176 L 372 176 L 372 236 L 188 236" fill="none" stroke="var(--svg-pipe-track)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path id="pipeBal" d="M 348 176 L 372 176 L 372 236 L 194 236" fill="none" stroke="var(--ccp-purple)" stroke-width="2.8" class="flow-anim" marker-end="url(#arrBal)"/>
        <circle cx="188" cy="236" r="4.5" fill="var(--ccp-purple)" stroke="var(--svg-card-bg)" stroke-width="1.5"/>

        <!-- ==================== VARIABLE SPEED DRIVER & SHAFT ==================== -->
        <rect x="20" y="142" width="76" height="52" rx="5" fill="#234963" stroke="#173e54" stroke-width="1.5"/>
        <text x="58" y="162" text-anchor="middle" fill="#cfe6f5" font-size="9.5" font-weight="600">VFD DRIVER</text>
        <text id="svgPower" x="58" y="179" text-anchor="middle" fill="#ffffff" font-family="IBM Plex Mono, monospace" font-size="11.5" font-weight="600">610 kW</text>
        <rect x="96" y="164" width="66" height="8" fill="#64748b"/>
        <rect x="122" y="159" width="10" height="18" rx="2" fill="#334155"/>
        <g transform="translate(86, 110)">
          <rect x="0" y="0" width="90" height="36" rx="4" fill="var(--svg-card-bg)" stroke="var(--border)" stroke-width="1.2"/>
          <text x="45" y="13" text-anchor="middle" fill="var(--muted)" font-size="9.2" font-weight="600">SPEED N_t</text>
          <text id="svgSpeed" x="45" y="28" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="12" font-weight="600">7,244 RPM</text>
        </g>

        <!-- ==================== STC-380 6-STAGE BARREL COMPRESSOR (ccp steel-blue) ==================== -->
        <g transform="translate(160, 126)">
          <rect x="16" y="72" width="24" height="8" rx="2" fill="#235b7a"/>
          <rect x="150" y="-6" width="24" height="8" rx="2" fill="#235b7a"/>
          <path d="M 4 14 L 166 6 L 166 78 L 4 70 Z" fill="url(#compBodyGrad)" stroke="#133246" stroke-width="1.8"/>
          <g stroke="#5aa5cf" stroke-width="2" opacity="0.72">
            <line x1="34" y1="16" x2="34" y2="68"/>
            <line x1="54" y1="15" x2="54" y2="69"/>
            <line x1="74" y1="14" x2="74" y2="70"/>
            <line x1="94" y1="13" x2="94" y2="71"/>
            <line x1="114" y1="12" x2="114" y2="72"/>
            <line x1="134" y1="11" x2="134" y2="73"/>
          </g>
          <rect x="166" y="20" width="24" height="44" rx="3" fill="#3a2859" stroke="var(--ccp-purple)" stroke-width="1.4"/>
          <path d="M 170 25 L 174 31 L 178 25 L 182 31 L 186 25" fill="none" stroke="#d8b4fe" stroke-width="1.3"/>
          <path d="M 170 59 L 174 53 L 178 59 L 182 53 L 186 59" fill="none" stroke="#d8b4fe" stroke-width="1.3"/>
          <text x="178" y="45" text-anchor="middle" fill="#f3e8ff" font-size="7.8" font-weight="600">BAL</text>
          <text x="80" y="31" text-anchor="middle" fill="#ffffff" font-size="11.8" font-weight="700" letter-spacing="0.04em">STC-380</text>
          <text x="80" y="43" text-anchor="middle" fill="#d9eef9" font-size="8.4">6-Stage Barrel</text>
          <text id="svgBundleT" x="80" y="55" text-anchor="middle" fill="#e2e8f0" font-family="IBM Plex Mono, monospace" font-size="8.2">Steel: 98.3 °C</text>
        </g>

        <!-- Rotor Eye Mixed Temp micro-badge -->
        <g transform="translate(104, 218)">
          <rect x="0" y="0" width="76" height="22" rx="4" fill="var(--svg-card-bg)" stroke="var(--ccp-purple)" stroke-width="1.1"/>
          <text id="svgT1r" x="38" y="14.5" text-anchor="middle" fill="var(--ccp-purple)" font-family="IBM Plex Mono, monospace" font-size="9.6" font-weight="600">Eye: 31.8°C</text>
        </g>

        <!-- ==================== DISCHARGE TRANSMITTERS (P2, T2) ==================== -->
        <g transform="translate(340, 82)">
          <rect id="svgDischBox" x="0" y="0" width="132" height="45" rx="4" fill="var(--svg-card-bg)" stroke="var(--ccp-orange)" stroke-width="1.3"/>
          <text x="8" y="13.5" fill="var(--ccp-orange)" font-size="9.1" font-weight="700">DISCHARGE P2 / T2</text>
          <text id="svgP2" x="8" y="27.5" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="11.2" font-weight="600">8.07 bara</text>
          <text id="svgT2" x="8" y="40" fill="var(--emerald)" font-family="IBM Plex Mono, monospace" font-size="10.0">126.9°C (soaked)</text>
        </g>

        <!-- ==================== THROTTLE VALVE HV-101 ==================== -->
        <g id="svgHv101" class="svg-clickable" transform="translate(498, 68)">
          <title>Main discharge throttle valve HV-101 (click to pinch -1%, Shift+click to open +2%)</title>
          <rect class="valve-hit" x="-34" y="-36" width="68" height="76" rx="5" fill="transparent"/>
          <path d="M -14 -24 C -14 -34, 14 -34, 14 -24 Z" fill="#3380aa" stroke="var(--ink)" stroke-width="1.3"/>
          <line x1="0" y1="-24" x2="0" y2="0" stroke="var(--ink)" stroke-width="2"/>
          <polygon points="-22,-13 0,0 -22,13" fill="var(--svg-card-bg)" stroke="var(--ink)" stroke-width="1.8"/>
          <polygon points="22,-13 0,0 22,13" fill="var(--svg-card-bg)" stroke="var(--ink)" stroke-width="1.8"/>
          <circle cx="0" cy="0" r="3.5" fill="var(--ccp-orange)"/>
          <rect x="-36" y="18" width="72" height="30" rx="4" fill="var(--svg-card-bg)" stroke="var(--border)" stroke-width="1.2"/>
          <text id="svgValveTxt" x="0" y="31" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="10.5" font-weight="600">HV-101 55.5%</text>
          <rect x="-30" y="36" width="60" height="5" rx="2.5" fill="var(--svg-pipe-track)"/>
          <rect id="svgValveBar" x="-30" y="36" width="33" height="5" rx="2.5" fill="var(--ccp-blue)"/>
        </g>

        <!-- ==================== WATER COOLER E-101 ==================== -->
        <g transform="translate(634, 138)">
          <rect x="0" y="0" width="76" height="88" rx="6" fill="url(#coolerGrad)" stroke="var(--ccp-blue)" stroke-width="1.6"/>
          <polyline points="12,18 64,28 12,40 64,52 12,64 64,72" fill="none" stroke="var(--ccp-blue)" stroke-width="2"/>
          <text x="38" y="-6" text-anchor="middle" fill="var(--ink)" font-size="10" font-weight="700">COOLER E-101</text>
          <text id="svgCoolerTxt" x="38" y="102" text-anchor="middle" fill="var(--muted)" font-family="IBM Plex Mono, monospace" font-size="10">Set 30.0 °C</text>
        </g>

        <!-- ==================== BALANCE LINE ORIFICE FE-102 ==================== -->
        <g transform="translate(278, 236)">
          <line x1="-4" y1="-11" x2="-4" y2="11" stroke="var(--ccp-purple)" stroke-width="2.2"/>
          <line x1="4" y1="-11" x2="4" y2="11" stroke="var(--ccp-purple)" stroke-width="2.2"/>
          <rect id="svgBalBox" x="-66" y="-44" width="144" height="31" rx="4" fill="var(--svg-card-bg)" stroke="var(--ccp-purple)" stroke-width="1.3"/>
          <text x="6" y="-31.5" text-anchor="middle" fill="var(--ccp-purple)" font-size="8.9" font-weight="700">BALANCE ORIFICE FE-102</text>
          <text id="svgBalTxt" x="6" y="-18.5" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="10.2" font-weight="600">522 kg/h (2.0%)</text>
        </g>

        <!-- ==================== MAIN FLOW ORIFICE FE-101 ==================== -->
        <g transform="translate(490, 292)">
          <rect x="-6" y="-17" width="12" height="34" rx="2" fill="var(--svg-card-bg)" stroke="var(--ink)" stroke-width="1.8"/>
          <line x1="0" y1="-17" x2="0" y2="-6" stroke="var(--ink)" stroke-width="2.4"/>
          <line x1="0" y1="6" x2="0" y2="17" stroke="var(--ink)" stroke-width="2.4"/>
          <line x1="-4" y1="17" x2="-4" y2="28" stroke="var(--ink)" stroke-width="1.3"/>
          <line x1="4" y1="17" x2="4" y2="28" stroke="var(--ink)" stroke-width="1.3"/>
          <rect id="svgFe101Box" x="-84" y="28" width="168" height="48" rx="4" fill="var(--svg-card-bg)" stroke="var(--ccp-blue)" stroke-width="1.5"/>
          <circle id="svgFe101Dot" cx="-70" cy="41" r="4.5" fill="var(--emerald)"/>
          <text x="-59" y="44" fill="var(--ccp-blue)" font-size="9.5" font-weight="700">MAIN ORIFICE FE-101</text>
          <text id="svgFe101Dp" x="-74" y="60" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="11.2" font-weight="600">ΔP 11.4 kPa</text>
          <text id="svgFe101Q" x="76" y="60" text-anchor="end" fill="var(--ink-2)" font-family="IBM Plex Mono, monospace" font-size="10.8">5,540 m³/h</text>
          <text id="svgFe101Osc" x="0" y="72" text-anchor="middle" fill="var(--muted)" font-family="IBM Plex Mono, monospace" font-size="9.3">Pulsation: 0.3% (steady)</text>
        </g>

        <!-- ==================== SUCTION TRANSMITTERS (P1, T1) ==================== -->
        <g transform="translate(216, 308)">
          <rect x="0" y="0" width="122" height="44" rx="4" fill="var(--svg-card-bg)" stroke="var(--ccp-blue)" stroke-width="1.3"/>
          <text x="8" y="14" fill="var(--ccp-blue)" font-size="9.2" font-weight="700">SUCTION P1 / T1</text>
          <text id="svgP1" x="8" y="28" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="11.3" font-weight="600">2.00 bara</text>
          <text id="svgT1" x="8" y="40" fill="var(--muted)" font-family="IBM Plex Mono, monospace" font-size="10.5">30.0 °C</text>
        </g>

        <!-- ==================== GAS CHARGING & VENT MANIFOLD ==================== -->
        <g transform="translate(18, 266)">
          <line x1="140" y1="26" x2="170" y2="26" stroke="var(--border-strong)" stroke-width="4"/>
          <line id="svgGasStream" x1="138" y1="26" x2="170" y2="26" stroke="var(--ccp-blue)" stroke-width="3" class="flow-anim-fast" visibility="hidden"/>
          <rect x="0" y="0" width="144" height="114" rx="5" fill="var(--svg-card-bg)" stroke="var(--border)" stroke-width="1.3"/>
          <text x="72" y="15" text-anchor="middle" fill="var(--muted)" font-size="9.3" font-weight="700">LOOP GAS MANIFOLD</text>

          <g class="svg-clickable svg-gas-btn" data-gas="co2" transform="translate(8, 23)">
            <rect class="gas-pill" x="0" y="0" width="61" height="38" rx="4" fill="var(--svg-card-sub)" stroke="var(--border)"/>
            <text class="gas-lbl" x="30.5" y="16" text-anchor="middle" fill="var(--ink)" font-size="10.2" font-weight="700">+ CO₂</text>
            <text class="gas-sub" x="30.5" y="30" text-anchor="middle" fill="var(--muted)" font-size="8.5">MW 44</text>
          </g>
          <g class="svg-clickable svg-gas-btn" data-gas="r134a" transform="translate(75, 23)">
            <rect class="gas-pill" x="0" y="0" width="61" height="38" rx="4" fill="var(--svg-card-sub)" stroke="var(--border)"/>
            <text class="gas-lbl" x="30.5" y="16" text-anchor="middle" fill="var(--ink)" font-size="10.2" font-weight="700">+ R134a</text>
            <text class="gas-sub" x="30.5" y="30" text-anchor="middle" fill="var(--muted)" font-size="8.5">MW 102</text>
          </g>
          <g class="svg-clickable svg-gas-btn" data-gas="n2" transform="translate(8, 67)">
            <rect class="gas-pill" x="0" y="0" width="61" height="38" rx="4" fill="var(--svg-card-sub)" stroke="var(--border)"/>
            <text class="gas-lbl" x="30.5" y="16" text-anchor="middle" fill="var(--ink)" font-size="10.2" font-weight="700">+ N₂</text>
            <text class="gas-sub" x="30.5" y="30" text-anchor="middle" fill="var(--muted)" font-size="8.5">MW 28</text>
          </g>
          <g class="svg-clickable svg-gas-btn" data-gas="vent" transform="translate(75, 67)">
            <rect class="gas-pill" x="0" y="0" width="61" height="38" rx="4" fill="var(--warn-soft)" stroke="var(--warn-border)"/>
            <text class="gas-lbl" x="30.5" y="16" text-anchor="middle" fill="var(--warn)" font-size="10.2" font-weight="700">Vent</text>
            <text class="gas-sub" x="30.5" y="30" text-anchor="middle" fill="var(--warn)" font-size="8.5">Drop P</text>
          </g>
        </g>

        <!-- ==================== PRE-SURGE / SURGE OVERLAY BANNER ==================== -->
        <g id="svgAlert" transform="translate(155, 8)" visibility="hidden">
          <rect id="svgAlertBg" x="0" y="0" width="450" height="26" rx="4" fill="var(--warn-soft)" stroke="var(--warn)" stroke-width="1.5"/>
          <text id="svgAlertTxt" x="225" y="17" text-anchor="middle" fill="var(--warn)" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="700">
            PRE-SURGE FLOW OSCILLATIONS ON FE-101
          </text>
        </g>
      </svg>
    `;

    const el = (id) => hostEl.querySelector('#' + id);
    const refs = {
      power: el('svgPower'),
      speed: el('svgSpeed'),
      bundleT: el('svgBundleT'),
      dischBox: el('svgDischBox'),
      t1r: el('svgT1r'),
      p2: el('svgP2'),
      t2: el('svgT2'),
      valveTxt: el('svgValveTxt'),
      valveBar: el('svgValveBar'),
      coolerTxt: el('svgCoolerTxt'),
      balBox: el('svgBalBox'),
      balTxt: el('svgBalTxt'),
      pipeBal: el('pipeBal'),
      fe101Box: el('svgFe101Box'),
      fe101Dot: el('svgFe101Dot'),
      fe101Dp: el('svgFe101Dp'),
      fe101Q: el('svgFe101Q'),
      fe101Osc: el('svgFe101Osc'),
      p1: el('svgP1'),
      t1: el('svgT1'),
      gasStream: el('svgGasStream'),
      alert: el('svgAlert'),
      alertBg: el('svgAlertBg'),
      alertTxt: el('svgAlertTxt'),
      gasBtns: Array.from(hostEl.querySelectorAll('.svg-gas-btn')),
    };

    const hvGroup = el('svgHv101');
    if (hvGroup && handlers.onNudgeValve) {
      hvGroup.addEventListener('click', (ev) => {
        handlers.onNudgeValve(ev.shiftKey ? 2.0 : -1.0);
      });
    }

    for (const gBtn of refs.gasBtns) {
      const which = gBtn.getAttribute('data-gas');
      if (handlers.onBindGasButton) {
        handlers.onBindGasButton(gBtn, which);
      }
    }

    function update(ro) {
      const inst = ro.instruments;
      const t = ro.ptc.test;
      const dyn = ro.dynamics;
      const ctrl = ro.controls;

      refs.power.textContent = `${Math.round(t.power_shaft_kW)} kW`;
      refs.speed.textContent = `${Math.round(inst.speed_rpm).toLocaleString('en-US')} RPM`;
      refs.bundleT.textContent = `Steel: ${dyn.TbundleC.toFixed(1)} °C`;
      refs.p2.textContent = `${inst.p2_bara.toFixed(2)} bara`;
      if (dyn.thermallyStable) {
        refs.t2.textContent = `${inst.T2_C.toFixed(1)}°C (soaked)`;
        refs.t2.setAttribute('fill', 'var(--emerald)');
        refs.dischBox.setAttribute('stroke', 'var(--ccp-orange)');
      } else {
        const sgn = dyn.dT2dt_Cmin >= 0 ? '+' : '';
        refs.t2.textContent = `${inst.T2_C.toFixed(1)}°C (${sgn}${dyn.dT2dt_Cmin.toFixed(1)}°/m)`;
        refs.t2.setAttribute('fill', 'var(--warn)');
        refs.dischBox.setAttribute('stroke', 'var(--warn)');
      }
      refs.p1.textContent = `${inst.p1_bara.toFixed(2)} bara`;
      refs.t1.textContent = `${inst.T1_C.toFixed(1)} °C`;
      refs.coolerTxt.textContent = `Set ${ctrl.coolerSetC.toFixed(1)} °C`;

      const dTeye = (t.bal_frac_pct / 100.0) * Math.max(0, inst.T2_C - inst.T1_C - 8.0);
      refs.t1r.textContent = `Eye: ${(inst.T1_C + dTeye).toFixed(1)}°C`;

      refs.valveTxt.textContent = `HV-101 ${ctrl.valveActual.toFixed(1)}%`;
      refs.valveBar.setAttribute('width', String(Math.max(2, Math.min(60, 0.6 * ctrl.valveActual))));

      const highBal = t.bal_frac_pct > 3.5;
      refs.balTxt.textContent = `${Math.round(t.m_bal_kgh)} kg/h (${t.bal_frac_pct.toFixed(1)}%)`;
      refs.balBox.setAttribute('stroke', highBal ? 'var(--ccp-orange)' : 'var(--ccp-purple)');
      refs.balBox.setAttribute('fill', highBal ? 'var(--warn-soft)' : 'var(--svg-card-bg)');
      refs.pipeBal.setAttribute('stroke', highBal ? 'var(--ccp-orange)' : 'var(--ccp-purple)');
      refs.pipeBal.setAttribute('stroke-width', highBal ? '3.6' : '2.8');

      refs.fe101Dp.textContent = `ΔP ${inst.dp1_kPa.toFixed(2)} kPa`;
      refs.fe101Q.textContent = `${Math.round(t.Q1_m3h).toLocaleString('en-US')} m³/h`;

      if (dyn.flowRegime === 'surge') {
        refs.fe101Dot.setAttribute('fill', 'var(--crimson)');
        refs.fe101Box.setAttribute('stroke', 'var(--crimson)');
        refs.fe101Box.setAttribute('fill', 'var(--crimson-soft)');
        refs.fe101Osc.textContent = `SURGE REVERSAL · Osc ${Math.min(999, Math.round(dyn.dpOscPct))}%`;
        refs.fe101Osc.setAttribute('fill', 'var(--crimson)');

        refs.alert.setAttribute('visibility', 'visible');
        refs.alertBg.setAttribute('fill', 'var(--crimson-soft)');
        refs.alertBg.setAttribute('stroke', 'var(--crimson)');
        refs.alertTxt.setAttribute('fill', 'var(--crimson)');
        refs.alertTxt.textContent = `SURGE CYCLE #${Math.max(1, dyn.surgeCycles)} — OPEN HV-101 TO RECOVER`;
      } else if (dyn.flowRegime === 'incipient') {
        refs.fe101Dot.setAttribute('fill', 'var(--warn)');
        refs.fe101Box.setAttribute('stroke', 'var(--warn)');
        refs.fe101Box.setAttribute('fill', 'var(--warn-soft)');
        refs.fe101Osc.textContent = `Pre-surge ripple: ${dyn.dpOscPct.toFixed(1)}% p-p`;
        refs.fe101Osc.setAttribute('fill', 'var(--warn)');

        refs.alert.setAttribute('visibility', 'visible');
        refs.alertBg.setAttribute('fill', 'var(--warn-soft)');
        refs.alertBg.setAttribute('stroke', 'var(--warn)');
        refs.alertTxt.setAttribute('fill', 'var(--warn)');
        refs.alertTxt.textContent = `PRE-SURGE FLOW OSCILLATIONS ON FE-101 (${dyn.dpOscPct.toFixed(1)}%)`;
      } else {
        refs.fe101Dot.setAttribute('fill', 'var(--emerald)');
        refs.fe101Box.setAttribute('stroke', 'var(--ccp-blue)');
        refs.fe101Box.setAttribute('fill', 'var(--svg-card-bg)');
        refs.fe101Osc.textContent = `Pulsation: ${dyn.dpOscPct.toFixed(1)}% (steady)`;
        refs.fe101Osc.setAttribute('fill', 'var(--muted)');
        refs.alert.setAttribute('visibility', 'hidden');
      }

      const activeMap = {
        co2: ctrl.injectCo2,
        r134a: ctrl.injectR134a,
        n2: ctrl.injectN2,
        vent: ctrl.ventOpen,
      };
      const anyGas = ctrl.injectCo2 || ctrl.injectR134a || ctrl.injectN2 || ctrl.ventOpen;
      refs.gasStream.setAttribute('visibility', anyGas ? 'visible' : 'hidden');
      refs.gasStream.setAttribute('stroke', ctrl.ventOpen ? 'var(--ccp-orange)' : 'var(--ccp-blue)');

      for (const gBtn of refs.gasBtns) {
        const which = gBtn.getAttribute('data-gas');
        const isOn = !!activeMap[which];
        const pill = gBtn.querySelector('.gas-pill');
        const lbl = gBtn.querySelector('.gas-lbl');
        const sub = gBtn.querySelector('.gas-sub');
        if (isOn) {
          pill.setAttribute('fill', which === 'vent' ? 'var(--ccp-orange)' : 'var(--ccp-blue)');
          pill.setAttribute('stroke', which === 'vent' ? 'var(--ccp-orange)' : 'var(--ccp-blue)');
          lbl.setAttribute('fill', '#ffffff');
          sub.setAttribute('fill', '#e2e8f0');
        } else if (which === 'vent') {
          pill.setAttribute('fill', 'var(--warn-soft)');
          pill.setAttribute('stroke', 'var(--warn-border)');
          lbl.setAttribute('fill', 'var(--warn)');
          sub.setAttribute('fill', 'var(--warn)');
        } else {
          pill.setAttribute('fill', 'var(--svg-card-sub)');
          pill.setAttribute('stroke', 'var(--border)');
          lbl.setAttribute('fill', 'var(--ink)');
          sub.setAttribute('fill', 'var(--muted)');
        }
      }
    }

    return { update };
  }

  PTC10.diagram = { createDiagram };
})(typeof globalThis !== 'undefined' ? globalThis : window);
