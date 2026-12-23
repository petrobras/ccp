/* Automated validation of simulator/ptc10/src/engine.js against ccp reference data.
 *
 * Run:
 *   node simulator/ptc10/test/validate.cjs
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dataPath = path.join(__dirname, '..', 'data', 'sim_data.json');
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const engine = require('../src/engine.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Validating ASME PTC 10 Simulator Physics & Conversion Engine...');

// 1. Baseline 5-point sweep in CO2/R134a closed loop vs expected design curve
check('Healthy baseline: 5-point Type 2 sweep converts onto expected 11800 RPM design curve within 0.6%', () => {
  const sim = engine.createSimulator(data);
  sim.initAtConditions({
    faultId: 'baseline',
    speedRpm: data.test_bench.nominal_test_speed_rpm,
    valvePct: 68.0,
    p1Bara: 2.15,
    T1C: 30.0,
    yCo2: 0.78,
    yR134a: 0.22,
    yN2: 0.0,
  });

  const valves = [70.0, 62.0, 55.5, 50.5, 47.5];
  for (const v of valves) {
    sim.setValve(v);
    sim.advance(960.0); // 16 min shop thermal stabilization hold
    const pt = sim.recordPoint();
    assert.ok(pt, `Point at valve ${v}% should record`);
    assert.equal(pt.ptc.similarity.allType2Ok, true, `Point at valve ${v}% should pass PTC 10 Type 2 similarity: ${JSON.stringify(pt.ptc.similarity)}`);
  }

  const sum = sim.evaluateGuaranteeSummary();
  assert.ok(sum && sum.bracketed, 'Recorded points should bracket guarantee flow 9000 m3/h');
  console.log(`        Baseline @ 9000 m3/h: Hp=${sum.Hp_kJkg.toFixed(2)} kJ/kg (${sum.dHpPct.toFixed(2)}%), eff=${sum.eff_pct.toFixed(2)}% (${sum.dEffPts.toFixed(2)} pts), p2=${sum.p2_bara.toFixed(2)} bara, P=${sum.power_shaft_kW.toFixed(0)} kW (${sum.dPowerPct.toFixed(2)}%)`);
  assert.ok(Math.abs(sum.dHpPct) < 0.8, `Baseline head deviation ${sum.dHpPct}% should be < 0.8%`);
  assert.ok(Math.abs(sum.dEffPts) < 0.6, `Baseline eff deviation ${sum.dEffPts} pts should be < 0.6 pts`);
  assert.equal(sum.overallPass, true, 'Healthy baseline must pass guarantee');
});

// 2. Closed-loop mass conservation when no gas is injected or vented
check('Closed-loop inventory is strictly conserved during valve & speed transients', () => {
  const sim = engine.createSimulator(data);
  const r0 = sim.initAtConditions({ faultId: 'baseline', valvePct: 55.0, p1Bara: 2.0 });
  const m0 = r0.gas.inventory_kg;
  sim.setValve(48.5);
  sim.setSpeed(7600);
  const r1 = sim.advance(6.0);
  const relErr = Math.abs(r1.gas.inventory_kg - m0) / m0;
  assert.ok(relErr < 1e-12, `Inventory drift ${relErr} must be zero`);
  // Closing throttle valve in constant-mass loop transfers gas from V1 to V2: p2 rises, p1 drops!
  assert.ok(r1.instruments.p1_bara < r0.instruments.p1_bara, 'Suction pressure drops when discharge is throttled in constant-mass loop');
  assert.ok(r1.instruments.p2_bara > r0.instruments.p2_bara, 'Discharge pressure rises when throttled');
});

// 3. Lower efficiency scenario (roughness + eye labyrinth clearance)
check('Scenario 2 (low-eff): efficiency ~4.4 pts lower, shaft power exceeds +4% limit, balance flow normal', () => {
  const sim = engine.createSimulator(data);
  sim.initAtConditions({ faultId: 'low-eff', speedRpm: 7244, valvePct: 64.0, p1Bara: 2.10, T1C: 30.0 });
  for (const v of [66.0, 55.5, 49.0]) {
    sim.setValve(v);
    sim.advance(960.0);
    sim.recordPoint();
  }
  const sum = sim.evaluateGuaranteeSummary();
  console.log(`        Low-Eff  @ 9000 m3/h: eff=${sum.eff_pct.toFixed(2)}% (${sum.dEffPts.toFixed(2)} pts), P=${sum.power_shaft_kW.toFixed(0)} kW (+${sum.dPowerPct.toFixed(2)}%), m_bal=${sum.m_bal_kgh.toFixed(0)} kg/h`);
  assert.ok(sum.dEffPts < -3.5 && sum.dEffPts > -6.0, `Expected ~ -4.4 pts efficiency drop, got ${sum.dEffPts}`);
  assert.ok(sum.dPowerPct > 4.0, `Expected shaft power > +4% guarantee limit, got ${sum.dPowerPct}%`);
  assert.equal(sum.powerPass, false, 'Low-eff machine should fail API 617 power tolerance');
  assert.ok(sum.m_bal_kgh < 3800, 'Balance line flow remains normal in internal roughness/eye-seal scenario');
});

// 4. Higher head scenario (+5% head, variable-speed speed match recovery)
check('Scenario 3 (high-head): +5% head at 11800 RPM; matching guarantee p2 lowers speed and passes power', () => {
  const sim = engine.createSimulator(data);
  sim.initAtConditions({ faultId: 'high-head', speedRpm: 7160, valvePct: 64.0, p1Bara: 2.10, T1C: 30.0 });
  for (const v of [66.0, 56.0, 49.5]) {
    sim.setValve(v);
    sim.advance(960.0);
    sim.recordPoint();
  }
  const sumFixed = sim.evaluateGuaranteeSummary();
  console.log(`        HighHead @ 11800 RPM: Hp=${sumFixed.Hp_kJkg.toFixed(1)} (+${sumFixed.dHpPct.toFixed(2)}%), p2=${sumFixed.p2_bara.toFixed(2)} bara, P=+${sumFixed.dPowerPct.toFixed(2)}%`);
  assert.ok(sumFixed.dHpPct > 3.8, `Expected > +3.8% head excess, got ${sumFixed.dHpPct}%`);
  assert.ok(sumFixed.dPowerPct > 4.0, `Fixed-speed power exceeds +4%`);

  sim.setCalcOptions({ matchDischPressureSpeed: true });
  const sumMatched = sim.evaluateGuaranteeSummary();
  console.log(`        HighHead @ ${sumMatched.speed_rpm} RPM (matched p2): p2=${sumMatched.p2_bara.toFixed(2)} bara, P=${sumMatched.dPowerPct.toFixed(2)}%`);
  assert.ok(sumMatched.speed_rpm < 11800, 'Matched contract speed should be < 11800 RPM');
  assert.ok(Math.abs(sumMatched.p2_bara - data.guarantee.p2_bara) < 0.4, 'Matched p2 hits guarantee p2');
  assert.equal(sumMatched.overallPass, true, 'Variable-speed matched p2 evaluation passes API 617');
});

// 5. High balance piston leakage scenario (3.4x balance labyrinth clearance)
check('Scenario 4 (high-bal-leak): 3.4x balance line flow, low flange eff (~78%), healthy rotor eff (~83.7%)', () => {
  const sim = engine.createSimulator(data);
  sim.initAtConditions({ faultId: 'high-bal-leak', speedRpm: 7244, valvePct: 64.0, p1Bara: 2.15, T1C: 30.0 });
  for (const v of [66.0, 55.5, 49.0]) {
    sim.setValve(v);
    sim.advance(960.0);
    sim.recordPoint();
  }
  const sum = sim.evaluateGuaranteeSummary();
  console.log(`        HighBal  @ 9000 m3/h: flange eff=${sum.eff_pct.toFixed(2)}% (${sum.dEffPts.toFixed(2)} pts), rotor eff=${sum.eff_rotor_pct.toFixed(2)}%, m_bal=${sum.m_bal_kgh.toFixed(0)} kg/h`);
  assert.ok(sum.m_bal_kgh > 8000, `Converted balance flow (${sum.m_bal_kgh} kg/h) should be >3x nominal (3045 kg/h)`);
  assert.ok(sum.dEffPts < -3.8, `Flange efficiency should drop >3.8 pts, got ${sum.dEffPts}`);
  assert.ok(sum.eff_rotor_pct > 82.8, `Internal rotor efficiency (${sum.eff_rotor_pct}%) should remain healthy!`);
});

// 6. Surge search: incipient dP oscillations near surge, then full Greitzer surge cycles below surge
check('Surge search: FE-101 dP develops incipient oscillations near surge and Greitzer limit cycles past surge', () => {
  const sim = engine.createSimulator(data);
  const rStable = sim.initAtConditions({ faultId: 'baseline', speedRpm: 7244, valvePct: 50.0, p1Bara: 2.0 });
  sim.advance(2.5);
  const oscStable = sim.getReadout().dynamics.dpOscPct;

  // Move into pre-surge incipient stall band
  let oscIncipient = 0;
  for (const v of [49.0, 48.0, 47.2, 46.6]) {
    sim.setValve(v);
    const r = sim.advance(3.0);
    if (r.dynamics.flowRegime === 'incipient' && r.dynamics.dpOscPct > oscIncipient) {
      oscIncipient = r.dynamics.dpOscPct;
    }
  }
  // Pinch past surge peak
  sim.setValve(31.0);
  const rSurge = sim.advance(5.0);
  console.log(`        Surge check: stable osc=${oscStable.toFixed(2)}% -> incipient osc=${oscIncipient.toFixed(2)}% -> surge cycles=${rSurge.dynamics.surgeCycles}`);
  assert.ok(oscStable < 1.0, `Stable point dP osc (${oscStable}%) should be < 1%`);
  assert.ok(oscIncipient > 1.8, `Incipient stall zone should show small dP oscillations > 1.8%, got ${oscIncipient}%`);
  assert.ok(rSurge.dynamics.surgeCycles >= 1, 'Pinching HV-101 to 31% must trigger Greitzer surge cycles');

  // Open HV-101 to recover
  sim.setValve(55.0);
  const rRec = sim.advance(4.0);
  assert.equal(rRec.dynamics.flowRegime, 'stable', 'Opening HV-101 recovers stable operation');
});

// 7. Gas injection & venting dynamically change loop MW, pressure, and PTC 10 similarity compliance
check('Gas manifold: N2 dilution breaks similarity; injecting R134a + CO2 restores PTC 10 compliance', () => {
  const sim = engine.createSimulator(data);
  const rBad = sim.initAtConditions({
    faultId: 'baseline',
    speedRpm: 7900,
    valvePct: 56.0,
    p1Bara: 1.15,
    T1C: 30.0,
    yCo2: 0.72,
    yR134a: 0.04,
    yN2: 0.24,
  });
  assert.equal(rBad.ptc.similarity.allType2Ok, false, 'N2-diluted low-pressure setup must fail Type 2 similarity');

  sim.setGasValve('r134a', true);
  sim.advance(11.5);
  sim.setGasValve('r134a', false);
  sim.setGasValve('co2', true);
  sim.advance(3.5);
  sim.setGasValve('co2', false);
  sim.setSpeed(7250);
  const rGood = sim.advance(300.0);
  console.log(`        Gas tuning: MW ${rBad.gas.mw_gmol.toFixed(1)} -> ${rGood.gas.mw_gmol.toFixed(1)} g/mol, p1 ${rBad.instruments.p1_bara.toFixed(2)} -> ${rGood.instruments.p1_bara.toFixed(2)} bara, simOK=${rGood.ptc.similarity.allType2Ok}`);
  assert.ok(rGood.gas.mw_gmol > rBad.gas.mw_gmol + 12.0, 'R134a injection increases gas MW');
  assert.ok(rGood.instruments.p1_bara > 1.55, 'Gas injection raises loop pressure');
  assert.equal(rGood.ptc.similarity.allType2Ok, true, 'Injecting R134a + CO2 and trimming speed restores full Type 2 similarity');
});

// 8. Real-world thermal soak: fast pressure step (~3 s) vs ~15 min steel diaphragm soak & unsoaked efficiency bias
check('Thermal soak dynamics: premature unsoaked point biases apparent efficiency; 16-min soak converges accurately', () => {
  const sim = engine.createSimulator(data);
  sim.initAtConditions({ faultId: 'baseline', speedRpm: 7244, valvePct: 70.0, p1Bara: 2.15, T1C: 30.0 });
  sim.setValve(55.5);

  const rEarly = sim.advance(45.0); // 45 s: pressures settled, but cold steel bundle still absorbing ~14 kW!
  assert.equal(rEarly.dynamics.thermallyStable, false, 'At 45 s after load step, compressor steel is not thermally soaked');
  assert.ok(rEarly.dynamics.qSoakKW > 8.0, `Expected >8 kW steel heat absorption, got ${rEarly.dynamics.qSoakKW}`);
  assert.ok(rEarly.ptc.converted.eff_pct > 84.8, `Unsoaked cold steel biases apparent efficiency high (${rEarly.ptc.converted.eff_pct.toFixed(2)}%)`);

  const rSoaked = sim.advance(960.0); // +16 min thermal soak
  console.log(`        Thermal soak: 45s eff=${rEarly.ptc.converted.eff_pct.toFixed(2)}% (qSoak=${rEarly.dynamics.qSoakKW.toFixed(1)} kW) -> 16.7m eff=${rSoaked.ptc.converted.eff_pct.toFixed(2)}% (qSoak=${rSoaked.dynamics.qSoakKW.toFixed(1)} kW, soaked=${rSoaked.dynamics.thermallyStable})`);
  assert.equal(rSoaked.dynamics.thermallyStable, true, 'After ~16 min hold, compressor reaches ASME PTC 10 thermal stability');
  assert.ok(Math.abs(rSoaked.ptc.converted.eff_pct - 83.5) < 0.35, 'Thermally soaked efficiency converges to true 83.5%');
});

console.log(`All ${passed} validation checks PASSED.`);
