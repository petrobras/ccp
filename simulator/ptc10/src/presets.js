/* Guided Scenarios & Tutorial Scripts for the ASME PTC 10 Type 2 Test Bench. */
(function (root) {
  'use strict';
  const PTC10 = root.PTC10 || (root.PTC10 = {});

  const PRESETS = [
    {
      id: 'baseline-test',
      group: 'Machine Conditions',
      title: '1 · Healthy compressor — Standard 5-point Type 2 test',
      short: 'Healthy baseline',
      faultId: 'baseline',
      init: { speedRpm: 7244, valvePct: 55.5, p1Bara: 2.00, T1C: 30.0, yCo2: 0.78, yR134a: 0.22, yN2: 0.00 },
      summary: 'Nominal STC-380 unit charged with 78% CO₂ / 22% R134a at 2.0 bara. Sweep HV-101 from overflow to minimum stable flow and record 5 points.',
      guideHtml: `
        <p class="lead"><b>Objective:</b> Run an ASME PTC 10 Type 2 closed-loop acceptance test on a healthy 6-stage straight-through compressor and verify API 617 guarantee compliance.</p>
        <ol class="steps">
          <li><b>Verify Type 2 similitude:</b> The loop is charged with <code>78% CO₂ + 22% R134a</code> (MW ≈ 56.8 g/mol) at <code>7,244 RPM</code>. Check the <b>Similarity</b> tab: Volume ratio, Mach departure, and Reynolds ratio are all inside ASME PTC 10 envelopes (while test power is only ~610 kW vs 9,555 kW in the field!).</li>
          <li><b>Acquire 5 test points from overflow to surge (with real thermal soak!):</b>
            <ul>
              <li>Open <b>HV-101</b> to ~<code>70%</code> (overflow). Notice pressures jump in ~2 s, while <code>T₂</code> lags behind due to the 16 s thermowell and <b>~15-minute internal steel diaphragm thermal soak</b>! Click <b>100&times;</b> in the top bar for ~9 s until <i>Thermal: Soaked</i> turns green, then click <b>Record test point</b>. <i>(Tip: try recording unsoaked first to see how heat exchange with the steel biases apparent efficiency!)</i></li>
              <li>Step <b>HV-101</b> down through ~<code>62%</code>, <code>55.5%</code> (near guarantee flow, 9,000 m³/h converted), and <code>50.5%</code>, soaking at <b>100&times;</b> before recording each plateau.</li>
              <li>Switch back to <b>1&times;</b> and pinch slowly toward ~<code>47.5%</code> while watching the <b>FE-101 ΔP</b> trace until small pre-surge ripples appear, soak briefly, and record Point 5 at minimum stable flow.</li>
            </ul>
          </li>
          <li><b>Inspect overlay:</b> Switch the map Y-axis across <i>Polytropic head</i>, <i>Efficiency</i>, <i>Discharge pressure</i>, and <i>Shaft power</i>. Your converted points overlay directly onto the <code>11,800 RPM</code> expected contract curve.</li>
        </ol>`,
    },
    {
      id: 'low-efficiency',
      group: 'Machine Conditions',
      title: '2 · Lower efficiency — Rough passages & oversized eye labyrinths',
      short: 'Lower efficiency',
      faultId: 'low-eff',
      init: { speedRpm: 7244, valvePct: 55.5, p1Bara: 2.00, T1C: 30.0, yCo2: 0.78, yR134a: 0.22, yN2: 0.00 },
      summary: 'Unpolished diffuser/return channels (12 µm vs 1 µm) and 2× impeller-eye shroud seal clearances degrade efficiency by ~5.0 percentage points.',
      guideHtml: `
        <p class="lead"><b>Hypothesis:</b> Diffuser and return-channel surfaces were left at <code>12 µm</code> roughness (instead of <code>1.0 µm</code>) and impeller-eye labyrinth clearances are <code>2×</code> nominal.</p>
        <ol class="steps">
          <li><b>Run a 3-to-5 point sweep:</b> Record points across <b>HV-101</b> = <code>66%</code>, <code>55.5%</code>, and <code>49%</code>.</li>
          <li><b>Check Efficiency & Power maps:</b> Polytropic efficiency sits ~<b>5.0 pts below</b> expected (~78.3% vs 83.5%), pushing converted shaft power <b>+4.9% above guarantee</b> — exceeding API 617's <code>+4.0%</code> maximum power tolerance.</li>
          <li><b>Diagnostic clue — check FE-102:</b> Look at the balance-piston return meter <b>FE-102</b> on the schematic: balance flow is normal (~2.0% of main flow). Even if you toggle <i>Show rotor (internal) points</i> on the map, efficiency remains low — proving the loss is <b>internal to the stage passages and eye seals</b>, not the balance piston!</li>
        </ol>`,
    },
    {
      id: 'higher-head',
      group: 'Machine Conditions',
      title: '3 · Higher head than expected — Blade exit angle trim (+5% head)',
      short: 'Higher head',
      faultId: 'high-head',
      init: { speedRpm: 7160, valvePct: 56.0, p1Bara: 2.00, T1C: 30.0, yCo2: 0.78, yR134a: 0.22, yN2: 0.00 },
      summary: 'Impeller exit blade angle (+2.5°) produces ~5.5% higher head. Fails power at 100% speed, but passes when evaluated at variable-speed matched p₂!',
      guideHtml: `
        <p class="lead"><b>Hypothesis:</b> Manufacturing positive tolerance on impeller blade exit angle increases Euler work input and polytropic head by <code>+5%</code>.</p>
        <ol class="steps">
          <li><b>Match volume ratio first:</b> Because the machine produces more head per RPM, notice we trimmed test speed slightly to <code>7,160 RPM</code> so test volume ratio <i>(v<sub>1</sub>/v<sub>2</sub>)<sub>t</sub></i> stays centered near design <i>(v<sub>1</sub>/v<sub>2</sub>)<sub>c</sub></i>.</li>
          <li><b>Record points across guarantee flow:</b> Capture points at <b>HV-101</b> = <code>66%</code>, <code>56%</code>, and <code>49.5%</code>.</li>
          <li><b>Evaluate at 11,800 RPM vs Variable Speed:</b> At fixed <code>11,800 RPM</code>, converted discharge pressure is ~<code>85.1 bara</code> (vs <code>79.2 bara</code> required) and shaft power exceeds guarantee by ~<code>+6.0%</code>.</li>
          <li><b>Apply API 617 variable-speed rule:</b> Enable <b>Match guarantee p₂ speed</b> below the map! Since STC-380 has a variable-speed driver, lowering contract speed by ~2.1% (to ~<code>11,557 RPM</code>) hits <code>79.2 bara</code> at <code>9,000 m³/h</code> and brings shaft power right back within guarantee (+0.4%)!</li>
        </ol>`,
    },
    {
      id: 'balance-leakage',
      group: 'Machine Conditions',
      title: '4 · High balance-piston leakage — Worn balance drum labyrinth (3.4×)',
      short: 'High balance leak',
      faultId: 'high-bal-leak',
      init: { speedRpm: 7340, valvePct: 55.5, p1Bara: 2.05, T1C: 30.0, yCo2: 0.78, yR134a: 0.22, yN2: 0.00 },
      summary: 'Healthy impellers, but 3.4× balance-piston labyrinth clearance recirculates hot discharge gas to suction, crushing flange-to-flange efficiency.',
      guideHtml: `
        <p class="lead"><b>Hypothesis:</b> Impellers are aerodynamically healthy, but a rubbed balance-piston labyrinth has <code>3.4×</code> nominal clearance.</p>
        <ol class="steps">
          <li><b>Spot the elevated balance flow:</b> Check <b>FE-102 (Balance line)</b> on the schematic — leakage jumped from ~<code>520 kg/h</code> (~2.0%) to ~<code>1,600 kg/h</code> (~<b>6.1% of flange flow</b>, and over 7.5% near surge!).</li>
          <li><b>Record 3–5 points & inspect Flange-to-Flange Efficiency:</b> Record points across <b>HV-101</b> = <code>66%</code>, <code>55.5%</code>, and <code>49%</code>. Because hot discharge gas throttles through the balance line and mixes into the 1st-stage eye <i>downstream</i> of suction probe <code>T1</code>, discharge temperature <code>T2</code> runs hotter. Flange-to-flange efficiency drops by <b>~4.1 percentage points</b> and the curve shifts left in flow.</li>
          <li><b>Prove the diagnosis:</b> Check <b>Show rotor (internal) points</b> below the map! Because <b>FE-102</b> measured the balance flow, subtracting its mixing heat reveals the internal rotor efficiency is still ~<b>84%</b> — proving only the balance labyrinth seal needs replacement!</li>
        </ol>`,
    },
    {
      id: 'surge-search',
      group: 'Guided Tutorials',
      title: '5 · Tutorial — Hunting for the surge point via FE-101 ΔP oscillations',
      short: 'Surge search',
      faultId: 'baseline',
      init: { speedRpm: 7244, valvePct: 50.5, p1Bara: 2.00, T1C: 30.0, yCo2: 0.78, yR134a: 0.22, yN2: 0.00 },
      summary: 'Starts just left of guarantee flow. Pinch HV-101 in −0.5% steps to observe incipient stall ripples on FE-101 ΔP before full Greitzer surge.',
      guideHtml: `
        <p class="lead"><b>Procedure §3.2.10 (Surge check):</b> <i>"Suction gas capacity will be slowly reduced until indications of unstable flow and/or pressure pulsation appear."</i></p>
        <ol class="steps">
          <li><b>Watch the FE-101 Orifice ΔP strip chart:</b> At <b>HV-101</b> = <code>50.5%</code>, the flow trace is flat and steady (pulsation &lt; 0.5%).</li>
          <li><b>Approach minimum stable flow:</b> Click the fine <b>−1%</b> and <b>−0.2%</b> throttle buttons down toward <code>48.0% – 46.8%</code>. As the head-curve slope flattens toward zero, diffuser stall cells excite the loop's Helmholtz mode — small <b>2–8% oscillations</b> appear on <b>FE-101 ΔP</b>! Record your <i>Close to Surge</i> point right before pulsations exceed 6%.</li>
          <li><b>Trigger & recover from full surge:</b> Pinch <b>HV-101</b> below <code>45.5%</code>. The compressor crosses the surge peak into full <b>Greitzer limit-cycle surge</b> (deep ΔP collapse and flow reversal!). Click <b>+5%</b> (or drag HV-101 open to <code>55%</code>) to immediately damp surge and recover.</li>
        </ol>`,
    },
    {
      id: 'gas-tuning',
      group: 'Guided Tutorials',
      title: '6 · Tutorial — Tuning loop gas mixture (CO₂ / R134a / N₂) & pressure for PTC 10',
      short: 'Gas & similarity tuning',
      faultId: 'baseline',
      init: { speedRpm: 7900, valvePct: 56.0, p1Bara: 1.15, T1C: 30.0, yCo2: 0.72, yR134a: 0.04, yN2: 0.24 },
      summary: 'Loop starts N₂-diluted (MW = 42.5) at low pressure (1.15 bara) — failing Volume Ratio, Mach, and Reynolds limits. Fix the gas charge live!',
      guideHtml: `
        <p class="lead"><b>Challenge:</b> After nitrogen purging, the loop holds <code>72% CO₂ + 24% N₂ + 4% R134a</code> at only <code>1.15 bara</code>. Check the <b>Similarity</b> gauges — Volume Ratio and Reynolds Ratio are <b>RED (FAIL)</b>!</p>
        <ol class="steps">
          <li><b>Why it fails:</b> Light N₂-rich gas has high speed of sound (<i>a<sub>1</sub></i> &approx; 268 m/s), so Mach number and volume ratio <i>(v<sub>1</sub>/v<sub>2</sub>)<sub>t</sub></i> are too low; and low suction pressure makes gas density too low, dropping <i>Re<sub>t</sub> / Re<sub>c</sub></i> &lt; 10%!</li>
          <li><b>Inject heavy R134a &amp; CO₂:</b> Hold or toggle <b>+ R134a</b> on the gas manifold until R134a reaches ~<code>20–25%</code> (MW rises toward ~<code>56–58 g/mol</code>), and add <b>+ CO₂</b> (or use <b>Vent loop</b> if pressure gets too high) until suction pressure <i>p<sub>1</sub></i> is ~<code>1.6 – 2.2 bara</code>.</li>
          <li><b>Trim compressor speed:</b> Adjust <b>Speed</b> to ~<code>7,200 – 7,350 RPM</code> until Volume Ratio sits near <code>1.00</code> (green band <code>0.95–1.05</code>) and Mach diff is near <code>0.00</code>. Now your test point is ASME PTC 10 Type 2 compliant!</li>
        </ol>`,
    },
  ];

  PTC10.presets = { PRESETS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PTC10.presets;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
