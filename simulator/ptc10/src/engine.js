/* ASME PTC 10 Type 2 Performance Test Simulator — Physics & Conversion Engine.
 *
 * DOM-free; runs in the browser (attaches PTC10.engine to globalThis) and in
 * Node (module.exports) for automated thermodynamic & similarity validation.
 *
 * Real-time model:
 *  - Precomputed REFPROP/ccp 2-D (p, T) EOS tables for contract gas and
 *    4-D (y_R134a, r_N2, p, T) ternary mixture tables for the closed loop.
 *  - Mass-conserving closed loop (suction plenum M1 in V1, discharge plenum M2
 *    in V2) + Greitzer compressor duct dm_r/dt = (Ac/Lc)(p_c - p2) with
 *    Moore-Greitzer cubic left-of-surge branch and pre-surge diffuser stall
 *    excitation so flow-orifice dP exhibits realistic small oscillations as
 *    the operator approaches minimum stable flow, transitioning smoothly into
 *    full Greitzer surge cycles if throttled past the surge limit.
 *  - Series balance-piston labyrinth (Martin seal law, matching ccp.k_seal) +
 *    ISO 5167-2 D and D/2 orifice meters on both main suction (FE-101) and
 *    balance return line (FE-102).
 *  - Live and recorded ASME PTC 10 Type 2 point reduction & conversion to
 *    contract conditions (matching ccp.StraightThrough + PTC 10-2022 Reynolds).
 */
(function (root) {
  'use strict';

  const PTC10 = root.PTC10 || (root.PTC10 = {});
  const R_U = 8.314462618; // J/(mol*K)
  const DT_SUB = 0.005;    // 5 ms fixed RK2 physics substep

  const clamp = (x, lo, hi) => (x < lo ? lo : (x > hi ? hi : x));

  function findBracket(grid, x) {
    const n = grid.length;
    if (x <= grid[0]) return { i: 0, t: 0 };
    if (x >= grid[n - 1]) return { i: n - 2, t: 1 };
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (grid[mid] <= x) lo = mid; else hi = mid;
    }
    const span = grid[lo + 1] - grid[lo];
    return { i: lo, t: span > 0 ? (x - grid[lo]) / span : 0 };
  }

  // ------------------------------------------------------------------ 2-D Real-Gas Slice
  function bilerp(arr, nT, ip, tp, it, tt) {
    const r0 = ip * nT + it;
    const r1 = (ip + 1) * nT + it;
    const v00 = arr[r0], v01 = arr[r0 + 1];
    const v10 = arr[r1], v11 = arr[r1 + 1];
    const a0 = v00 + tt * (v01 - v00);
    const a1 = v10 + tt * (v11 - v10);
    return a0 + tp * (a1 - a0);
  }

  function makeGas2D(pGrid, TGrid, slice, exactMwKgMol) {
    const nT = TGrid.length;
    const mw = exactMwKgMol || slice.mw_kgmol;
    const pMin = pGrid[0], pMax = pGrid[pGrid.length - 1];
    const TMin = TGrid[0], TMax = TGrid[TGrid.length - 1];

    function evalPT(pBara, TC) {
      const pUse = Math.max(0.15, pBara);
      const TUse = clamp(TC, -20, 320);
      const bp = findBracket(pGrid, pUse);
      const bt = findBracket(TGrid, TUse);
      const z = bilerp(slice.z, nT, bp.i, bp.t, bt.i, bt.t);
      let h = bilerp(slice.h, nT, bp.i, bp.t, bt.i, bt.t);
      let s = bilerp(slice.s, nT, bp.i, bp.t, bt.i, bt.t);
      // Smooth ideal-Cp continuation if T exceeds table bounds
      if (TUse > TMax) {
        const cpApprox = (bilerp(slice.h, nT, bp.i, bp.t, nT - 2, 1) - bilerp(slice.h, nT, bp.i, bp.t, nT - 2, 0)) /
          (TGrid[nT - 1] - TGrid[nT - 2]);
        h += cpApprox * (TUse - TMax);
        s += cpApprox * Math.log((TUse + 273.15) / (TMax + 273.15));
      } else if (TUse < TMin) {
        const cpApprox = (bilerp(slice.h, nT, bp.i, bp.t, 0, 1) - bilerp(slice.h, nT, bp.i, bp.t, 0, 0)) /
          (TGrid[1] - TGrid[0]);
        h += cpApprox * (TUse - TMin);
        s += cpApprox * Math.log((TUse + 273.15) / (TMin + 273.15));
      }
      if (pUse < pMin || pUse > pMax) {
        const pClamp = clamp(pUse, pMin, pMax);
        s -= (R_U / (mw * 1000)) * Math.log(pUse / pClamp);
      }
      const aTbl = bilerp(slice.a, nT, bp.i, bp.t, bt.i, bt.t);
      const TClamp = clamp(TUse, TMin, TMax);
      const a = aTbl * Math.sqrt((TUse + 273.15) / (TClamp + 273.15));
      const mu = bilerp(slice.mu, nT, bp.i, bp.t, bt.i, bt.t) * 1e-6; // Pa*s
      const pPa = pUse * 1e5;
      const TK = TUse + 273.15;
      const rho = (pPa * mw) / (z * R_U * TK);
      const v = 1.0 / rho;
      const kv = clamp((rho * a * a) / pPa, 1.05, 1.68);
      return { pBara: pUse, pPa, TC: TUse, TK, mw, z, h, s, a, mu, rho, v, kv };
    }

    function pFromRhoT(rho, TC, pGuessBara) {
      const TK = TC + 273.15;
      let pB = pGuessBara > 0.1 ? pGuessBara : Math.max(0.3, (rho * R_U * TK) / (mw * 1e5));
      for (let k = 0; k < 3; k++) {
        const bp = findBracket(pGrid, pB);
        const bt = findBracket(TGrid, TC);
        const z = bilerp(slice.z, nT, bp.i, bp.t, bt.i, bt.t);
        pB = (rho * z * R_U * TK) / (mw * 1e5);
      }
      return Math.max(0.15, pB);
    }

    function TAtPS(pBara, sTarget) {
      let lo = TMin - 15, hi = TMax + 80;
      for (let k = 0; k < 22; k++) {
        const mid = 0.5 * (lo + hi);
        if (evalPT(pBara, mid).s < sTarget) lo = mid; else hi = mid;
      }
      return 0.5 * (lo + hi);
    }

    function TAtPH(pBara, hTarget) {
      let lo = TMin - 15, hi = TMax + 80;
      for (let k = 0; k < 22; k++) {
        const mid = 0.5 * (lo + hi);
        if (evalPT(pBara, mid).h < hTarget) lo = mid; else hi = mid;
      }
      return 0.5 * (lo + hi);
    }

    return { mw, pGrid, TGrid, evalPT, pFromRhoT, TAtPS, TAtPH };
  }

  function buildTernarySlice(testEos, mwComp, yCo2, yR134a, yN2) {
    const sum = Math.max(1e-12, yCo2 + yR134a + yN2);
    const yc = yCo2 / sum, yr = yR134a / sum, yn = yN2 / sum;
    const exactMw = yc * mwComp.co2 + yr * mwComp.r134a + yn * mwComp.n2;

    const yrClamped = clamp(yr, testEos.y_r134a[0], testEos.y_r134a[testEos.y_r134a.length - 1]);
    const rem = Math.max(1e-9, 1.0 - yr);
    const rn = clamp(yn / rem, testEos.r_n2[0], testEos.r_n2[testEos.r_n2.length - 1]);

    const br = findBracket(testEos.y_r134a, yrClamped);
    const bn = findBracket(testEos.r_n2, rn);
    const nN = testEos.r_n2.length;

    const s00 = testEos.slices[br.i * nN + bn.i];
    const s01 = testEos.slices[br.i * nN + bn.i + 1];
    const s10 = testEos.slices[(br.i + 1) * nN + bn.i];
    const s11 = testEos.slices[(br.i + 1) * nN + bn.i + 1];

    const w00 = (1 - br.t) * (1 - bn.t);
    const w01 = (1 - br.t) * bn.t;
    const w10 = br.t * (1 - bn.t);
    const w11 = br.t * bn.t;

    const len = s00.z.length;
    const z = new Float64Array(len);
    const h = new Float64Array(len);
    const s = new Float64Array(len);
    const a = new Float64Array(len);
    const mu = new Float64Array(len);

    // Note: h and s are per-unit-mass (kJ/kg); weight by mass contribution of each slice
    // so enthalpy differences (h2 - h1) and entropy differences (s2 - s1) remain exact!
    const m00 = w00 * s00.mw_kgmol;
    const m01 = w01 * s01.mw_kgmol;
    const m10 = w10 * s10.mw_kgmol;
    const m11 = w11 * s11.mw_kgmol;
    const mSum = m00 + m01 + m10 + m11;
    const hm00 = m00 / mSum, hm01 = m01 / mSum, hm10 = m10 / mSum, hm11 = m11 / mSum;

    for (let i = 0; i < len; i++) {
      z[i] = w00 * s00.z[i] + w01 * s01.z[i] + w10 * s10.z[i] + w11 * s11.z[i];
      h[i] = hm00 * s00.h[i] + hm01 * s01.h[i] + hm10 * s10.h[i] + hm11 * s11.h[i];
      s[i] = hm00 * s00.s[i] + hm01 * s01.s[i] + hm10 * s10.s[i] + hm11 * s11.s[i];
      // speed of sound a ~ 1/sqrt(MW): interpolate a^2 * MW linearly for smooth exact acoustic speed
      const kA = w00 * s00.a[i] * s00.a[i] * s00.mw_kgmol +
                 w01 * s01.a[i] * s01.a[i] * s01.mw_kgmol +
                 w10 * s10.a[i] * s10.a[i] * s10.mw_kgmol +
                 w11 * s11.a[i] * s11.a[i] * s11.mw_kgmol;
      a[i] = Math.sqrt(kA / exactMw);
      mu[i] = w00 * s00.mu[i] + w01 * s01.mu[i] + w10 * s10.mu[i] + w11 * s11.mu[i];
    }

    return makeGas2D(testEos.p_bara, testEos.T_C, { z, h, s, a, mu, mw_kgmol: exactMw }, exactMw);
  }

  // ------------------------------------------------------------------ Schultz Polytropic Thermodynamics
  function schultzFromStates(gas, st1, st2, casingHeatLossKW, massFlowKgs) {
    const p1 = st1.pPa, p2 = st2.pPa;
    const v1 = st1.v, v2 = st2.v;
    if (p2 <= p1 * 1.0005) {
      return { Hp_Jkg: 0, eff: 0.8, dh_Jkg: 0, f: 1.0, n: 1.25, vr: 1.0 };
    }
    const T2s = gas.TAtPS(st2.pBara, st1.s);
    const st2s = gas.evalPT(st2.pBara, T2s);
    const dhs_Jkg = (st2s.h - st1.h) * 1000.0;
    const ns = Math.log(p2 / p1) / Math.log(v1 / st2s.v);
    const denomS = (ns / (ns - 1.0)) * (p2 * st2s.v - p1 * v1);
    const f = denomS > 1e-6 ? clamp(dhs_Jkg / denomS, 0.92, 1.08) : 1.0;

    const lv = Math.log(v1 / v2);
    const n = Math.abs(lv) > 1e-7 ? Math.log(p2 / p1) / lv : ns;
    const Hp_Jkg = f * (n / (n - 1.0)) * (p2 * v2 - p1 * v1);
    const qCas_Jkg = (casingHeatLossKW && massFlowKgs > 0.05) ? (casingHeatLossKW * 1000.0) / massFlowKgs : 0.0;
    const dhTot_Jkg = Math.max(1.0, (st2.h - st1.h) * 1000.0 + qCas_Jkg);
    const eff = clamp(Hp_Jkg / dhTot_Jkg, 0.10, 0.98);
    return { Hp_Jkg, eff, dh_Jkg: dhTot_Jkg, f, n, vr: v1 / v2 };
  }

  function solveDischargeFromHeadEff(gas, st1, Hp_Jkg, eff) {
    if (Hp_Jkg <= 10.0) return st1;
    const h2_kJkg = st1.h + (Hp_Jkg / Math.max(0.15, eff)) / 1000.0;
    const p1B = st1.pBara;
    const pMax = Math.min(220.0, gas.pGrid[gas.pGrid.length - 1] * 1.25);

    const kv = st1.kv;
    const npEst = 1.0 / (1.0 - ((kv - 1.0) / kv) / Math.max(0.3, eff));
    const prEst = Math.pow(
      Math.max(1.001, 1.0 + ((npEst - 1.0) / npEst) * Hp_Jkg / (st1.pPa * st1.v)),
      npEst / (npEst - 1.0)
    );

    function headAtP2(p2B) {
      const T2 = gas.TAtPH(p2B, h2_kJkg);
      const st2 = gas.evalPT(p2B, T2);
      return schultzFromStates(gas, st1, st2, 0, 1).Hp_Jkg;
    }

    // Fast secant iteration from polytropic pressure estimate (typically converges in 3 steps)
    let p0 = clamp(p1B * prEst, p1B * 1.002, pMax * 0.98);
    let f0 = headAtP2(p0) - Hp_Jkg;
    if (Math.abs(f0) < 0.05) {
      const T2 = gas.TAtPH(p0, h2_kJkg);
      return gas.evalPT(p0, T2);
    }
    let p1 = clamp(p0 * (f0 < 0 ? 1.02 : 0.98), p1B * 1.001, pMax);
    for (let k = 0; k < 6; k++) {
      const f1 = headAtP2(p1) - Hp_Jkg;
      if (Math.abs(f1) < 0.05) {
        p0 = p1;
        break;
      }
      const df = f1 - f0;
      if (Math.abs(df) < 1e-6) break;
      const pNext = clamp(p1 - f1 * ((p1 - p0) / df), p1B * 1.0005, pMax);
      p0 = p1;
      f0 = f1;
      p1 = pNext;
    }
    const T2 = gas.TAtPH(p1, h2_kJkg);
    return gas.evalPT(p1, T2);
  }

  // ------------------------------------------------------------------ ASME PTC 10-2022 Colebrook & Similarity
  function colebrookLambda(re, roughnessM, bM) {
    const reSafe = Math.max(2e4, re);
    const rel = (2.0 * roughnessM) / bM;
    const invSqrtInf = 1.74 - 2.0 * Math.log10(rel);
    const lamInf = 1.0 / (invSqrtInf * invSqrtInf);
    let lam = lamInf;
    for (let i = 0; i < 10; i++) {
      const sq = Math.sqrt(lam);
      const c = (18.7 * bM) / (reSafe * 2.0 * roughnessM);
      const arg = 1.0 + c / sq;
      const f = 1.0 / sq + 2.0 * Math.log10(arg) - invSqrtInf;
      const dInvSq = -0.5 / (lam * sq);
      const dArg = -c / (2.0 * lam * sq);
      const df = dInvSq + (2.0 / Math.LN10) * (dArg / arg);
      const step = f / df;
      lam = Math.max(1e-6, lam - step);
      if (Math.abs(step) < 1e-11) break;
    }
    return { lam, lamInf };
  }

  function reynoldsCorrection2022(effOrig, reOrig, reConv, roughnessM, bM) {
    const cT = colebrookLambda(reOrig, roughnessM, bM);
    const cSp = colebrookLambda(reConv, roughnessM, bM);
    const ratio = (0.3 + 0.7 * (cSp.lam / cT.lamInf)) / (0.3 + 0.7 * (cT.lam / cT.lamInf));
    const remCorrEff = (1.0 / effOrig + (1.0 - 1.0 / effOrig) * ratio) * effOrig;
    // Wait: in ccp/point.py lines 3595-3597:
    // Note: 1/eff_conv = 1 + (1/eff_orig - 1) * ratio  ==> eff_conv = 1 / (1 + (1/eff_orig - 1)*ratio)
    const invEffConv = 1.0 + (1.0 / effOrig - 1.0) * ratio;
    const effConv = 1.0 / invEffConv;
    const corrEff = effConv / effOrig;
    const corrPsi = 0.5 + 0.5 * corrEff;
    const corrPhi = Math.sqrt(corrPsi);
    return { corrEff, corrPsi, corrPhi };
  }

  function machAllowableDiff(machSp) {
    if (machSp < 0.215) return { lo: -machSp, hi: 0.286 - 0.25 * machSp };
    if (machSp <= 0.86) return { lo: 0.266 * machSp - 0.271, hi: 0.286 - 0.25 * machSp };
    return { lo: -0.042, hi: 0.070 };
  }

  function reynoldsAllowableRatio(reSp) {
    const logRe = Math.log10(Math.max(9.01e4, reSp));
    const upper = reSp < 8e5
      ? Math.pow(10, 68.205 + 16.13 * logRe - 64.008 * Math.sqrt(logRe))
      : reSp * 100.0;
    const lower = reSp < 5e5
      ? Math.pow(10, -22.733 - 4.247 * logRe + 21.63 * Math.sqrt(logRe))
      : reSp * 0.10;
    return { lo: lower / reSp, hi: upper / reSp };
  }

  // ------------------------------------------------------------------ ISO 5167-2 Orifice Meter (D and D/2)
  function orificeMassFlowFromDp(stUp, dpPa, D, d, tappings) {
    if (!(dpPa > 0.1)) return 0.0;
    const p1 = stUp.pPa;
    const dpSafe = Math.min(dpPa, 0.72 * p1);
    const p2 = p1 - dpSafe;
    const beta = d / D;
    const b2 = beta * beta, b4 = b2 * b2, b8 = b4 * b4;
    const e = 1.0 - (0.351 + 0.256 * b4 + 0.93 * b8) * (1.0 - Math.pow(p2 / p1, 1.0 / stUp.kv));
    let L1 = 1.0, L2 = 0.47;
    if (tappings === 'corner') { L1 = 0; L2 = 0; }
    else if (tappings === 'flange') { L1 = 0.0254 / D; L2 = L1; }
    const M2 = (2.0 * L2) / (1.0 - beta);

    const flowFactor = (1.0 / Math.sqrt(1.0 - b4)) * e * (0.25 * Math.PI * d * d) * Math.sqrt(2.0 * dpSafe * stUp.rho);
    let Cgeom = 0.5961 + 0.0261 * b2 - 0.216 * b8 - 0.031 * (M2 - 0.8 * Math.pow(M2, 1.1)) * Math.pow(beta, 1.3);
    if (D < 0.07112) {
      Cgeom += 0.011 * (0.75 - beta) * (2.8 - D / 0.0254);
    }
    const Ctap = 0.043 + 0.080 * Math.exp(-10.0 * L1) - 0.123 * Math.exp(-7.0 * L1);

    let reyn = 5e5;
    let qm = Cgeom * flowFactor;
    for (let k = 0; k < 6; k++) {
      const C = Cgeom +
        0.000521 * Math.pow((1e6 * beta) / reyn, 0.7) +
        (0.0188 + 0.0063 * Math.pow((19000 * beta) / reyn, 0.8)) * Math.pow(beta, 3.5) * Math.pow(1e6 / reyn, 0.3) +
        Ctap * (1.0 - 0.11 * Math.pow((19000 * beta) / reyn, 0.8)) * (b4 / (1.0 - b4));
      qm = C * flowFactor;
      reyn = Math.max(2000.0, (4.0 * qm) / (stUp.mu * Math.PI * D));
    }
    return qm;
  }

  function orificeDpFromMassFlow(stUp, qmSigned, D, d, tappings) {
    const qm = Math.abs(qmSigned);
    if (qm < 1e-6) return 0.0;
    const sign = qmSigned < 0 ? -1.0 : 1.0;
    const areaOri = 0.25 * Math.PI * d * d;
    const dpGuess = Math.min(0.5 * stUp.pPa, (qm / (0.61 * areaOri)) ** 2 / (2.0 * stUp.rho));
    let lo = 0.0, hi = Math.max(50.0, Math.min(0.70 * stUp.pPa, dpGuess * 2.4));
    while (orificeMassFlowFromDp(stUp, hi, D, d, tappings) < qm && hi < 0.70 * stUp.pPa) {
      hi = Math.min(0.71 * stUp.pPa, hi * 1.8);
      if (hi >= 0.70 * stUp.pPa) break;
    }
    for (let k = 0; k < 16; k++) {
      const mid = 0.5 * (lo + hi);
      if (orificeMassFlowFromDp(stUp, mid, D, d, tappings) < qm) lo = mid; else hi = mid;
    }
    return sign * 0.5 * (lo + hi);
  }

  // ------------------------------------------------------------------ Martin Labyrinth Seal Law (ccp.k_seal)
  function sealFlowFromK(kSealSI, stUp, pDownPa) {
    if (kSealSI <= 0 || stUp.pPa <= pDownPa + 5.0) return 0.0;
    const ratio = pDownPa / stUp.pPa;
    const term = Math.sqrt(Math.max(0.0, 1.0 - ratio * ratio));
    return (kSealSI * stUp.pPa * term) / Math.sqrt((stUp.z * stUp.TK) / stUp.mw);
  }

  function kSealFromFlow(flowKgs, stUp, pDownPa) {
    if (flowKgs <= 1e-7 || stUp.pPa <= pDownPa + 10.0) return 0.0;
    const ratio = pDownPa / stUp.pPa;
    const denom = stUp.pPa * Math.sqrt(Math.max(1e-8, 1.0 - ratio * ratio));
    return (flowKgs * Math.sqrt((stUp.z * stUp.TK) / stUp.mw)) / denom;
  }

  // Solve intermediate pressure p_bup between balance piston labyrinth (p2 -> p_bup)
  // and balance line flow orifice FE-102 (p_bup -> p1)
  function solveBalanceLineSeries(gas, stDisch, p1Bara, kBalSI, balOri) {
    if (kBalSI <= 0 || stDisch.pBara <= p1Bara + 0.01) {
      return { mBalKgs: 0, pBupBara: p1Bara, TBupC: stDisch.TC, bdpPa: 0 };
    }
    // Balance labyrinth is isenthalpic: enthalpy at balance orifice inlet equals stDisch.h
    let lo = p1Bara + 1e-4, hi = stDisch.pBara - 1e-4;
    let mLaby = 0, TBup = stDisch.TC, stBup = stDisch;
    for (let k = 0; k < 16; k++) {
      const mid = 0.5 * (lo + hi);
      mLaby = sealFlowFromK(kBalSI, stDisch, mid * 1e5);
      TBup = gas.TAtPH(mid, stDisch.h);
      stBup = gas.evalPT(mid, TBup);
      // Permanent loss across beta=0.37 orifice is ~0.87 * dP; p_bup - p1 = 0.87 * dP ==> dP = (p_bup - p1)/0.87
      const beta = balOri.d_m / balOri.D_m;
      const lossFrac = 1.0 - beta * beta;
      const dpOriPa = ((mid - p1Bara) * 1e5) / lossFrac;
      const mOri = orificeMassFlowFromDp(stBup, dpOriPa, balOri.D_m, balOri.d_m, balOri.tappings);
      if (mLaby > mOri) lo = mid; else hi = mid;
    }
    const pBupBara = 0.5 * (lo + hi);
    TBup = gas.TAtPH(pBupBara, stDisch.h);
    stBup = gas.evalPT(pBupBara, TBup);
    const mBalKgs = sealFlowFromK(kBalSI, stDisch, pBupBara * 1e5);
    const bdpPa = orificeDpFromMassFlow(stBup, mBalKgs, balOri.D_m, balOri.d_m, balOri.tappings);
    return { mBalKgs, pBupBara, TBupC: TBup, bdpPa };
  }

  // ------------------------------------------------------------------ IEC 60534-2-1 Gas Throttle Valve
  function throttleValveFlow(stUp, pDownPa, openPct, CvMax, xT) {
    const u = clamp(openPct / 100.0, 0.0, 1.0);
    if (u <= 1e-5 || stUp.pPa <= pDownPa + 5.0) return 0.0;
    // Equal-percentage / modified characteristic for fine low-flow surge control
    const Cv = CvMax * (0.04 * u + 0.96 * Math.pow(u, 1.65));
    const p1Bar = stUp.pBara;
    const dpBar = (stUp.pPa - pDownPa) / 1e5;
    const x = dpBar / p1Bar;
    const Fk = stUp.kv / 1.40;
    const xChoke = Fk * xT;
    const xEff = Math.min(x, xChoke);
    const Y = 1.0 - xEff / (3.0 * xChoke);
    // IEC 60534-2-1: W [kg/h] = 27.3 * Cv * Y * sqrt(xEff * p1[bar] * rho1[kg/m3])
    const wKgh = 27.3 * Cv * Y * Math.sqrt(Math.max(0.0, xEff * p1Bar * stUp.rho));
    return wKgh / 3600.0;
  }

  // ------------------------------------------------------------------ Rotor Characteristic (Right + Left of Surge)
  function evalRotorCharacteristic(phiR, maR, reR, data, fault) {
    const aero = data.rotor_aero;
    const cal = data.calibration;
    const m = data.machine;

    const dma = maR - aero.mach_ref;
    const phiSurge = aero.phi_surge_base * (1.0 + 0.12 * dma);
    const phiSw = aero.phi_stonewall_base * (1.0 - 0.22 * dma);
    const phiPk = aero.phi_peak_eff * (1.0 - 0.05 * dma);

    const spanHi = Math.max(1e-4, phiSw - phiPk);
    const spanLo = Math.max(1e-4, phiPk - phiSurge);

    function baseAtPhi(phiVal) {
      let psiShape, effShape;
      if (phiVal <= phiPk) {
        const x = (phiPk - phiVal) / spanLo;
        const xc = Math.min(x, 1.05);
        psiShape = 1.0 + cal.c_surge_rise * (2.1 * xc - xc * xc) / 1.1025;
        effShape = 1.0 - cal.e_left_drop * (x * x);
      } else {
        const y = (phiVal - phiPk) / spanHi;
        if (y <= 1.0) {
          psiShape = 1.0 - cal.c_choke_drop * (0.42 * y + 0.58 * Math.pow(y, 2.35));
        } else {
          // Steep stonewall droop beyond y = 1
          const y1 = 1.0 - cal.c_choke_drop;
          const slope1 = -cal.c_choke_drop * (0.42 + 0.58 * 2.35);
          psiShape = Math.max(0.08, y1 + 1.8 * slope1 * (y - 1.0));
        }
        const yc = Math.min(y, 1.35);
        effShape = 1.0 - cal.e_right_drop * (0.25 * Math.pow(yc, 1.8) + 0.75 * Math.pow(yc, 3.4));
      }

      const machEffFac = 1.0 - aero.mach_eff_penalty * Math.pow(Math.max(0.0, dma), 2) -
        0.008 * dma * Math.pow((phiVal - phiPk) / spanHi, 2);
      const psiBase = cal.psi_0 * psiShape * fault.head_mult;
      let effBase = clamp(cal.eff_0 * effShape * machEffFac, 0.30, 0.90);

      // Apply Colebrook surface-roughness & Reynolds model (affects both eff & psi per PTC 10-2022)
      // plus internal impeller-eye shroud seal recirculation (parasitic enthalpy rise into eye -> lowers eff)
      const cActual = colebrookLambda(reR, fault.roughness_m, m.b_m);
      const cRef = colebrookLambda(cal.re_ref, cal.roughness_ref, m.b_m);
      const lossRatio = (0.3 + 0.7 * (cActual.lam / cRef.lamInf)) / (0.3 + 0.7 * (cRef.lam / cRef.lamInf));
      const effRough = clamp(1.0 / (1.0 + (1.0 / effBase - 1.0) * lossRatio), 0.25, 0.90);
      const psiR = psiBase * (0.5 + 0.5 * (effRough / effBase));
      const effR = clamp(1.0 / (1.0 / effRough + fault.eye_leak_loss), 0.25, 0.90);
      return { psiR, effR };
    }

    const atSurge = baseAtPhi(phiSurge);
    if (phiR >= phiSurge) {
      const b = baseAtPhi(phiR);
      return {
        psiR: b.psiR,
        effR: b.effR,
        phiSurge,
        phiSw,
        region: phiR > phiSw ? 'choke' : 'normal',
      };
    }

    // Moore-Greitzer cubic left of surge (0 <= phi/phiSurge < 1) & reverse branch (< 0)
    const ratio = phiR / phiSurge;
    const psiShutoff = 0.80 * atSurge.psiR;
    if (ratio >= 0.0) {
      const z = 2.0 * ratio - 1.0; // -1 at shutoff, +1 at surge (zero slope at both!)
      const psiMG = psiShutoff + 0.5 * (atSurge.psiR - psiShutoff) * (1.0 + 1.5 * z - 0.5 * z * z * z);
      const effStall = clamp(atSurge.effR * (0.55 + 0.45 * ratio), 0.22, atSurge.effR);
      return { psiR: psiMG, effR: effStall, phiSurge, phiSw, region: 'stall' };
    }
    // Reverse flow (ratio < 0)
    const a = -ratio;
    const psiRev = psiShutoff + 0.45 * atSurge.psiR * (a < 0.1 ? (a * a) / 0.2 : a - 0.05);
    return { psiR: psiRev, effR: 0.25, phiSurge, phiSw, region: 'reverse' };
  }

  // ------------------------------------------------------------------ Simulator Instance
  const FAULTS = {
    baseline: {
      id: 'baseline',
      label: 'Healthy baseline (as-designed)',
      roughness_m: 1.0e-6,
      eye_leak_loss: 0.0,
      head_mult: 1.000,
      k_bal_mult: 1.00,
    },
    'low-eff': {
      id: 'low-eff',
      label: 'Lower efficiency (roughness 12 µm + 2× eye clearances)',
      roughness_m: 12.0e-6,
      eye_leak_loss: 0.025,
      head_mult: 1.004,
      k_bal_mult: 1.00,
    },
    'high-head': {
      id: 'high-head',
      label: 'Higher head (+2.5° impeller exit blade angle trim)',
      roughness_m: 1.0e-6,
      eye_leak_loss: 0.004,
      head_mult: 1.050,
      k_bal_mult: 1.00,
    },
    'high-bal-leak': {
      id: 'high-bal-leak',
      label: 'High balance-piston leakage (3.4× labyrinth clearance)',
      roughness_m: 1.0e-6,
      eye_leak_loss: 0.0,
      head_mult: 1.000,
      k_bal_mult: 3.40,
    },
  };

  function createSimulator(data) {
    const m = data.machine;
    const tb = data.test_bench;
    const contractGas = makeGas2D(data.contract_eos.p_bara, data.contract_eos.T_C, data.contract_eos);
    const areaD2 = 0.25 * Math.PI * m.D_m * m.D_m;

    let fault = FAULTS.baseline;
    let loopGas = null;

    const state = {
      t: 0.0,
      // Operator setpoints
      speedSet: tb.nominal_test_speed_rpm,
      valveSet: 55.5,      // HV-101 %
      coolerSetC: 30.0,    // Suction temperature target C
      injectCo2: false,
      injectR134a: false,
      injectN2: false,
      ventOpen: false,
      // PTC 10 calculation toggles
      useReynoldsCorr: true,
      useBalanceLeakCorr: true,
      matchDischPressureSpeed: false,
      // Dynamic physical states
      yCo2: 0.78,
      yR134a: 0.22,
      yN2: 0.00,
      M1: 30.0,            // kg in suction volume V1
      M2: 60.0,            // kg in discharge volume V2
      p1Bara: 2.00,
      p2Bara: 8.10,
      T1C: 30.0,           // Suction thermowell RTD temperature (C)
      coolerCap: 680.0,    // E-101 cooling-water valve PI heat-rejection state
      T2GasC: 126.0,       // Instantaneous barotropic plenum gas temperature (C)
      T2FluidC: 126.0,     // Actual gas temperature exiting stage 6 after metal soak (C)
      T2C: 126.0,          // Discharge thermowell RTD readout (16 s thermowell lag, C)
      TbundleC: 97.0,      // Internal steel diaphragm & diffuser bundle temperature (C)
      TcasC: 58.0,         // Outer forged barrel casing skin temperature (C)
      qSoakKW: 0.0,        // Instantaneous gas -> internal steel heat soak rate (kW)
      dT2dt_Cmin: 0.0,     // Filtered discharge RTD drift rate (C/min)
      dT1dt_Cmin: 0.0,     // Filtered suction RTD drift rate (C/min)
      balBpFrac: 0.025,    // Cached FE-102 fractional backpressure (p_bup - p1)/(p2 - p1)
      speedRpm: tb.nominal_test_speed_rpm,
      valvePct: 55.5,
      mRotorKgs: 7.15,
      psiLag: 6.8,
      surgeCycles: 0,
      inRev: false,
    };

    // Short rolling window (last ~2 s = 40 samples at 50 ms) for dP oscillation RMS & 3-reading average
    const dpWindow = [];
    const sampleAvgBuf = [];
    let lastWinSampleT = -1.0;
    let recordedPoints = [];
    let events = [];
    let currentReadout = null;

    function logEvent(kind, text) {
      events.unshift({ t: state.t, kind, text });
      if (events.length > 120) events.length = 120;
    }

    function rebuildGas() {
      const s = Math.max(1e-12, state.yCo2 + state.yR134a + state.yN2);
      state.yCo2 /= s;
      state.yR134a /= s;
      state.yN2 /= s;
      loopGas = buildTernarySlice(data.test_eos, tb.mw_components_kgmol, state.yCo2, state.yR134a, state.yN2);
    }

    function setFaultMode(faultId) {
      fault = FAULTS[faultId] || FAULTS.baseline;
    }

    function getFaultMode() {
      return fault;
    }

    // Instantaneous barotropic discharge-plenum gas temperature (decouples acoustic plenum EOS from RTD sensor lag)
    function barotropicPlenumTempC(p1Bara, p2Bara, T1C) {
      const pr = clamp(p2Bara / Math.max(0.2, p1Bara), 1.0, 12.0);
      return (T1C + 273.15) * Math.pow(pr, 0.205) - 273.15;
    }

    function solvePlenumP2Bara(rho2, p1Bara, T1C, p2Guess) {
      let p2 = clamp(p2Guess || p1Bara * 3.0, 0.3, 40.0);
      for (let k = 0; k < 3; k++) {
        const Tbaro = barotropicPlenumTempC(p1Bara, p2, T1C);
        p2 = loopGas.pFromRhoT(rho2, Tbaro, p2);
      }
      return p2;
    }

    // Initialize steady state at given (p1Bara, T1C, speedRpm, valvePct, gas, fault)
    function initAtConditions(opts) {
      opts = opts || {};
      state.t = 0.0;
      if (opts.faultId) setFaultMode(opts.faultId);
      state.yCo2 = opts.yCo2 !== undefined ? opts.yCo2 : 0.78;
      state.yR134a = opts.yR134a !== undefined ? opts.yR134a : 0.22;
      state.yN2 = opts.yN2 !== undefined ? opts.yN2 : 0.00;
      rebuildGas();

      state.speedSet = opts.speedRpm !== undefined ? opts.speedRpm : tb.nominal_test_speed_rpm;
      state.speedRpm = state.speedSet;
      state.valveSet = opts.valvePct !== undefined ? opts.valvePct : 55.5;
      state.valvePct = state.valveSet;
      state.coolerSetC = opts.T1C !== undefined ? opts.T1C : 30.0;
      state.T1C = state.coolerSetC;
      state.injectCo2 = false;
      state.injectR134a = false;
      state.injectN2 = false;
      state.ventOpen = false;
      state.surgeCycles = 0;
      state.inRev = false;

      const p1Init = opts.p1Bara !== undefined ? opts.p1Bara : 2.00;
      state.p1Bara = p1Init;

      // Solve initial steady equilibrium between compressor and throttle valve at p1Init
      const omega = (state.speedRpm * 2.0 * Math.PI) / 60.0;
      const uTip = 0.5 * m.D_m * omega;
      const st1 = loopGas.evalPT(p1Init, state.T1C);
      const maEst = uTip / st1.a;
      const reEst = (uTip * m.b_m * st1.rho) / st1.mu;
      const chMid = evalRotorCharacteristic(data.rotor_aero.phi_peak_eff, maEst, reEst, data, fault);

      // Bisect rotor flow m_r to match m_flange = throttleValveFlow(p2, p_up1)
      let mLo = chMid.phiSurge * 0.90 * areaD2 * uTip * st1.rho;
      let mHi = chMid.phiSw * 1.15 * areaD2 * uTip * st1.rho;
      let st2Best = loopGas.evalPT(p1Init * 3.5, state.T1C + 85);
      let mBalBest = 0.14;

      for (let it = 0; it < 20; it++) {
        const mTry = 0.5 * (mLo + mHi);
        const bal = solveBalanceLineSeries(
          loopGas, st2Best, p1Init, data.calibration.k_bal_nom_SI * fault.k_bal_mult, tb.balance_orifice
        );
        mBalBest = bal.mBalKgs;
        const mFlange = Math.max(0.05, mTry - mBalBest);
        const Tbal = loopGas.TAtPH(p1Init, st2Best.h);
        const T1rK = (mFlange * st1.TK + mBalBest * (Tbal + 273.15)) / (mFlange + mBalBest);
        const st1r = loopGas.evalPT(p1Init, T1rK - 273.15);
        const phiR = (mTry * st1r.v) / (areaD2 * uTip);
        const maR = uTip / st1r.a;
        const reR = (uTip * m.b_m * st1r.rho) / st1r.mu;
        const ch = evalRotorCharacteristic(phiR, maR, reR, data, fault);
        const HpJ = ch.psiR * 0.5 * uTip * uTip;
        st2Best = solveDischargeFromHeadEff(loopGas, st1r, HpJ, ch.effR);

        // Main orifice permanent pressure drop ~ (1 - beta^2)*dP
        const beta1 = tb.main_orifice.d_m / tb.main_orifice.D_m;
        const dp1Est = orificeDpFromMassFlow(st1, mFlange, tb.main_orifice.D_m, tb.main_orifice.d_m, tb.main_orifice.tappings);
        const pUp1Pa = st1.pPa + (1.0 - beta1 * beta1) * dp1Est;
        const mValve = throttleValveFlow(st2Best, pUp1Pa, state.valvePct, tb.throttle_valve.Cv_max, tb.throttle_valve.xT);
        if (mFlange < mValve) mLo = mTry; else mHi = mTry;
      }

      state.mRotorKgs = 0.5 * (mLo + mHi);
      state.p2Bara = st2Best.pBara;
      const balInit = solveBalanceLineSeries(
        loopGas, st2Best, p1Init, data.calibration.k_bal_nom_SI * fault.k_bal_mult, tb.balance_orifice
      );
      state.balBpFrac = clamp((balInit.pBupBara - p1Init) / Math.max(0.05, st2Best.pBara - p1Init), 0.0, 0.85);
      const mFlangeInit = Math.max(0.05, state.mRotorKgs - balInit.mBalKgs);
      const h1rInit = (mFlangeInit * st1.h + balInit.mBalKgs * st2Best.h) / (mFlangeInit + balInit.mBalKgs);
      const T1rInitC = loopGas.TAtPH(p1Init, h1rInit);

      // Start thermally soaked at the initial operating point
      state.TbundleC = 0.30 * T1rInitC + 0.70 * st2Best.TC;
      state.TcasC = 0.42 * (state.T1C + st2Best.TC) - 8.0;
      const qCasInitKW = Math.max(0.0, m.casing_htc_kW_m2K * m.casing_area_m2 * (state.TcasC - tb.T_amb_C));
      const h2FlangeInit = st2Best.h - qCasInitKW / Math.max(0.8, Math.abs(state.mRotorKgs));
      state.T2FluidC = loopGas.TAtPH(st2Best.pBara, h2FlangeInit);
      state.T2C = state.T2FluidC;
      state.qSoakKW = 0.0;
      state.dT2dt_Cmin = 0.0;
      state.dT1dt_Cmin = 0.0;
      state.coolerCap = mFlangeInit * Math.max(0.0, state.T2FluidC - state.coolerSetC);

      state.T2GasC = barotropicPlenumTempC(p1Init, st2Best.pBara, state.T1C);
      const st2PlenumInit = loopGas.evalPT(st2Best.pBara, state.T2GasC);
      state.M1 = st1.rho * tb.V1_m3;
      state.M2 = st2PlenumInit.rho * tb.V2_m3;

      dpWindow.length = 0;
      sampleAvgBuf.length = 0;
      lastWinSampleT = -1.0;
      if (!opts.keepPoints) recordedPoints = [];
      events = [];
      logEvent('info', `Bench initialized (thermally soaked): ${fault.label} · N = ${Math.round(state.speedRpm)} RPM, p1 = ${state.p1Bara.toFixed(2)} bara.`);

      // Settle acoustic / plenum mass states for 1.5 s while holding thermal states soaked
      for (let k = 0; k < 100; k++) substep(0.015, true, 0.04);
      state.qSoakKW = 0.0;
      state.dT2dt_Cmin = 0.0;
      state.dT1dt_Cmin = 0.0;
      state.T2C = state.T2FluidC;
      state.T1C = state.coolerSetC;
      state.t = 0.0;
      dpWindow.length = 0;
      sampleAvgBuf.length = 0;
      lastWinSampleT = -1.0;
      currentReadout = computeReadout();
      return currentReadout;
    }

    // Evaluate instantaneous plant algebraic variables
    // Note: Discharge plenum pressure p2Bara uses a barotropic EOS p2(rho2, p1, T1) so RTD sensor
    // lag never injects spurious phase-delayed pressure feedback into V2, while compressor discharge
    // flange & balance-piston inlet state st2Disch uses the actual compressor exit temperature T2DischC.
    function evalInstant(M1, M2, mRotor, speedRpm, valvePct, T1C, T2DischC, quiet) {
      const rho1 = Math.max(0.25, M1 / tb.V1_m3);
      const rho2 = Math.max(0.25, M2 / tb.V2_m3);
      const p1Bara = loopGas.pFromRhoT(rho1, T1C, state.p1Bara);
      const p2Bara = solvePlenumP2Bara(rho2, p1Bara, T1C, state.p2Bara);
      const T2PlenumC = barotropicPlenumTempC(p1Bara, p2Bara, T1C);

      const st1 = loopGas.evalPT(p1Bara, T1C);
      const st2Plenum = loopGas.evalPT(p2Bara, T2PlenumC);
      const st2 = loopGas.evalPT(p2Bara, T2DischC);

      // Balance piston return flow (compressor discharge behind last stage -> FE-102 -> suction eye)
      // Uses cached FE-102 fractional backpressure (refreshed continuously in computeReadout) for O(1) speed
      const kBal = data.calibration.k_bal_nom_SI * fault.k_bal_mult;
      const pBupPa = (p1Bara + state.balBpFrac * Math.max(0.0, p2Bara - p1Bara)) * 1e5;
      const mBal = sealFlowFromK(kBal, st2, pBupPa);
      const mFlange = mRotor - mBal;

      // Rotor inlet mixing enthalpy (isenthalpic balance labyrinth discharge mixes with suction flange stream)
      let T1rC;
      if (mFlange >= 0.05) {
        const h1r = (mFlange * st1.h + mBal * st2.h) / (mFlange + mBal);
        T1rC = loopGas.TAtPH(p1Bara, h1r);
      } else {
        const TbalC = st2.pBara > st1.pBara + 0.02 ? loopGas.TAtPH(p1Bara, st2.h) : T1C;
        const wRev = clamp(-mFlange / 1.5, 0.0, 0.65);
        T1rC = (1.0 - wRev) * (0.85 * T1C + 0.15 * TbalC) + wRev * T2DischC;
      }
      const st1r = loopGas.evalPT(p1Bara, T1rC);

      const omega = Math.max(10.0, (speedRpm * 2.0 * Math.PI) / 60.0);
      const uTip = 0.5 * m.D_m * omega;
      const phiR = (mRotor * st1r.v) / (areaD2 * uTip);
      const maR = uTip / st1r.a;
      const reR = (uTip * m.b_m * st1r.rho) / st1r.mu;

      const ch = evalRotorCharacteristic(phiR, maR, reR, data, fault);
      const HpSteadyJ = ch.psiR * 0.5 * uTip * uTip;
      const st2Char = solveDischargeFromHeadEff(loopGas, st1r, HpSteadyJ, ch.effR);
      let pcPa = st2Char.pPa;

      // Pre-surge incipient stall pressure ripple (1.00 <= phiR / phiSurge <= 1.085)
      const surgeRatio = phiR / Math.max(1e-5, ch.phiSurge);
      let stallProx = 0.0;
      if (!quiet && surgeRatio < 1.085 && surgeRatio >= 0.995) {
        const w = clamp((1.085 - surgeRatio) / 0.085, 0.0, 1.0);
        stallProx = w * w;
        const dpRise = Math.max(1e4, pcPa - st1.pPa);
        const ripple = stallProx * 0.011 * dpRise * (
          0.62 * Math.sin(2.0 * Math.PI * 1.85 * state.t) +
          0.38 * Math.sin(2.0 * Math.PI * 3.20 * state.t + 1.15)
        );
        pcPa += ripple;
      }

      // Orifice permanent loss upstream of suction plenum
      const beta1 = tb.main_orifice.d_m / tb.main_orifice.D_m;
      const dp1Fast = (mFlange * Math.abs(mFlange)) / (2.0 * st1.rho * Math.pow(0.61 * 0.25 * Math.PI * tb.main_orifice.d_m ** 2, 2));
      const pUp1Pa = Math.max(0.2e5, st1.pPa + (1.0 - beta1 * beta1) * dp1Fast);

      const mValve = throttleValveFlow(st2Plenum, pUp1Pa, valvePct, tb.throttle_valve.Cv_max, tb.throttle_valve.xT);

      return {
        p1Bara, p2Bara, T2PlenumC, st1, st2, st2Plenum, st1r, st2Char,
        mBal, mFlange, mValve, pcPa,
        phiR, maR, reR, uTip, ch, surgeRatio, stallProx,
      };
    }

    // Physical thermal constants for STC-380 shop loop:
    // - Internal alloy-steel diaphragm/diffuser bundle mass ~1,920 kg (C_bundle = 920 kJ/K),
    //   wetted convective conductance UA_int ~ 2.1 kW/K at nominal test flow (~9 min time constant -> ~15-20 min soak)
    // - Outer forged barrel casing time constant ~ 540 s (9 min)
    // - High-pressure tapered thermowell PT100 RTD lag ~ 16 s (discharge) / 26 s (suction + cooler bundle)
    // - Water cooler E-101 cooling-water control valve PI reset time ~ 65 s
    const C_BUNDLE_KJK = 920.0;
    const UA_BUNDLE_NOM_KWK = 2.10;
    const TAU_CASING_S = 540.0;
    const TAU_RTD_T2_S = 16.0;
    const TAU_COOLER_T1_S = 26.0;
    const TAU_COOLER_PI_S = 65.0;

    function substep(dt, quiet, winSampleInterval) {
      // 1. Ramp speed, throttle valve actuator, and gas injection / venting
      const maxSpdStep = 550.0 * dt;
      state.speedRpm += clamp(state.speedSet - state.speedRpm, -maxSpdStep, maxSpdStep);
      state.valvePct += (state.valveSet - state.valvePct) * (1.0 - Math.exp(-dt / 0.22));

      let mInjCo2 = state.injectCo2 ? tb.supply_rates_kgs.co2 : 0.0;
      let mInjR134a = state.injectR134a ? tb.supply_rates_kgs.r134a : 0.0;
      let mInjN2 = state.injectN2 ? tb.supply_rates_kgs.n2 : 0.0;
      // Safety cap so loop pressure doesn't exceed 15 bara
      if (state.p2Bara > 15.0) {
        mInjCo2 = 0; mInjR134a = 0; mInjN2 = 0;
      }
      const mInjTot = mInjCo2 + mInjR134a + mInjN2;

      // Update molar composition if pure gas is injected
      if (mInjTot > 0.0) {
        const Mtot = Math.max(1.0, state.M1 + state.M2);
        const nLoop = Mtot / loopGas.mw;
        const dnCo2 = (mInjCo2 * dt) / tb.mw_components_kgmol.co2;
        const dnR = (mInjR134a * dt) / tb.mw_components_kgmol.r134a;
        const dnN2 = (mInjN2 * dt) / tb.mw_components_kgmol.n2;
        const nNew = nLoop + dnCo2 + dnR + dnN2;
        state.yCo2 = (nLoop * state.yCo2 + dnCo2) / nNew;
        state.yR134a = (nLoop * state.yR134a + dnR) / nNew;
        state.yN2 = (nLoop * state.yN2 + dnN2) / nNew;
        rebuildGas();
      }

      // 2. Semi-implicit Heun / Rosenbrock integration on (M1, M2, mRotor)
      const invTauDuct = tb.Ac_m2 / tb.Lc_m;
      const e1 = evalInstant(state.M1, state.M2, state.mRotorKgs, state.speedRpm, state.valvePct, state.T1C, state.T2FluidC, quiet);
      const dmEps = 0.02;
      const e1Plus = evalInstant(state.M1, state.M2, state.mRotorKgs + dmEps, state.speedRpm, state.valvePct, state.T1C, state.T2FluidC, true);
      const dpcDm = (e1Plus.pcPa - e1.st2Char.pPa) / dmEps;
      // Only stabilize negative (damped) slopes implicitly so positive-slope Greitzer surge is unattenuated!
      const impDenom = 1.0 - 0.5 * dt * invTauDuct * Math.min(0.0, dpcDm);

      let mVent1 = 0.0;
      if (state.ventOpen && e1.st1.pBara > tb.p_amb_bara + 0.03) {
        mVent1 = throttleValveFlow(e1.st1, tb.p_amb_bara * 1e5, 100.0, tb.supply_rates_kgs.vent_Cv, 0.70);
      }

      const dM1_1 = e1.mValve + mInjTot - mVent1 - e1.mFlange;
      const dM2_1 = e1.mFlange - e1.mValve;
      const dmR_1 = (invTauDuct * (e1.pcPa - e1.st2.pPa)) / impDenom;

      const M1p = Math.max(1.2, state.M1 + dt * dM1_1);
      const M2p = Math.max(0.8, state.M2 + dt * dM2_1);
      const mRp = clamp(state.mRotorKgs + dt * dmR_1, -12.0, 45.0);

      const e2 = evalInstant(M1p, M2p, mRp, state.speedRpm, state.valvePct, state.T1C, state.T2FluidC, quiet);
      let mVent2 = 0.0;
      if (state.ventOpen && e2.st1.pBara > tb.p_amb_bara + 0.03) {
        mVent2 = throttleValveFlow(e2.st1, tb.p_amb_bara * 1e5, 100.0, tb.supply_rates_kgs.vent_Cv, 0.70);
      }

      const dM1_2 = e2.mValve + mInjTot - mVent2 - e2.mFlange;
      const dM2_2 = e2.mFlange - e2.mValve;
      const dmR_2 = (invTauDuct * (e2.pcPa - e2.st2.pPa)) / impDenom;

      state.M1 = Math.max(1.2, state.M1 + 0.5 * dt * (dM1_1 + dM1_2));
      state.M2 = Math.max(0.8, state.M2 + 0.5 * dt * (dM2_1 + dM2_2));
      state.mRotorKgs = clamp(state.mRotorKgs + 0.5 * dt * (dmR_1 + dmR_2), -12.0, 45.0);

      // 3. Realistic Conjugate Metal Thermal Soak + Cooler E-101 PI + Thermowell RTD Lags
      const TgasEff = 0.30 * e2.st1r.TC + 0.70 * e2.st2Char.TC;
      if (quiet) {
        state.TbundleC = TgasEff;
      }
      const uaBundle = UA_BUNDLE_NOM_KWK * Math.pow(Math.max(0.15, Math.abs(state.mRotorKgs) / 7.0), 0.8);
      const qSoakKW = quiet ? 0.0 : clamp(uaBundle * (TgasEff - state.TbundleC), -65.0, 65.0);
      if (!quiet) {
        state.TbundleC += (dt * qSoakKW) / C_BUNDLE_KJK;
      }
      state.qSoakKW = qSoakKW;

      const qCasKW = Math.max(0.0, m.casing_htc_kW_m2K * m.casing_area_m2 * (state.TcasC - tb.T_amb_C));
      const h2Actual = e2.st2Char.h - (qCasKW + qSoakKW) / Math.max(1.0, Math.abs(state.mRotorKgs));
      const T2FluidTarget = clamp(loopGas.TAtPH(e2.p2Bara, h2Actual), state.T1C + 1.0, 240.0);
      state.T2FluidC = quiet
        ? T2FluidTarget
        : state.T2FluidC + (T2FluidTarget - state.T2FluidC) * (1.0 - Math.exp(-dt / 1.2));

      // Discharge thermowell PT100 RTD lag (~16 s)
      const prevT2C = state.T2C;
      state.T2C = quiet
        ? state.T2FluidC
        : state.T2C + (state.T2FluidC - state.T2C) * (1.0 - Math.exp(-dt / TAU_RTD_T2_S));

      // Water cooler E-101 heat load disturbance + cooling-water PI reset + suction thermowell lag
      const qCoolerLoad = Math.max(0.0, e2.mValve) * Math.max(0.0, state.T2FluidC - state.coolerSetC);
      if (quiet) {
        state.coolerCap = qCoolerLoad;
      } else {
        state.coolerCap += (qCoolerLoad - state.coolerCap) * (1.0 - Math.exp(-dt / TAU_COOLER_PI_S));
      }
      const dTcoolerLoad = clamp((qCoolerLoad - state.coolerCap) * 0.0040, -3.0, 4.0);
      const T1FluidTarget = state.coolerSetC + dTcoolerLoad + (e2.surgeRatio < 0.95 ? 2.5 : 0.0);
      const prevT1C = state.T1C;
      state.T1C = quiet
        ? state.coolerSetC
        : state.T1C + (T1FluidTarget - state.T1C) * (1.0 - Math.exp(-dt / TAU_COOLER_T1_S));

      // Outer barrel casing skin thermal mass (~9 min)
      const TcasTarget = 0.42 * (state.T1C + state.T2FluidC) - 8.0;
      state.TcasC = quiet
        ? TcasTarget
        : state.TcasC + (TcasTarget - state.TcasC) * (1.0 - Math.exp(-dt / TAU_CASING_S));

      if (!quiet && dt > 1e-6) {
        const instDT2Min = ((state.T2C - prevT2C) / dt) * 60.0;
        const instDT1Min = ((state.T1C - prevT1C) / dt) * 60.0;
        const aFilt = 1.0 - Math.exp(-dt / 4.0);
        state.dT2dt_Cmin += (instDT2Min - state.dT2dt_Cmin) * aFilt;
        state.dT1dt_Cmin += (instDT1Min - state.dT1dt_Cmin) * aFilt;
      }

      state.T2GasC = e2.T2PlenumC;
      state.p1Bara = e2.p1Bara;
      state.p2Bara = e2.p2Bara;

      // Surge reversal counter
      if (!quiet) {
        state.t += dt;
        const mS = e2.ch.phiSurge * areaD2 * e2.uTip * e2.st1r.rho;
        if (!state.inRev && state.mRotorKgs < 0.35 * mS) {
          state.inRev = true;
          state.surgeCycles += 1;
          logEvent('surge', `Surge cycle #${state.surgeCycles} detected! Open throttle valve HV-101 to recover.`);
        } else if (state.inRev && state.mRotorKgs > 0.75 * mS) {
          state.inRev = false;
        }
      }

      // Sample rolling window for dP pulsation RMS and 3-reading average
      const sampleDt = winSampleInterval || 0.04;
      if (!quiet && state.t - lastWinSampleT >= sampleDt) {
        lastWinSampleT = state.t;
        const ro = computeReadout();
        currentReadout = ro;
        dpWindow.push({ t: state.t, dp: ro.instruments.dp1_kPa });
        while (dpWindow.length > 32 || (dpWindow.length > 2 && dpWindow[0].t < state.t - 1.15)) {
          dpWindow.shift();
        }
        sampleAvgBuf.push(ro);
        if (sampleAvgBuf.length > 30) sampleAvgBuf.shift();
      }
    }

    // Interpolate expected design point at a given flow coefficient phi on the 11800 RPM design curve
    function designRefAtPhi(phiTest) {
      const designCurve = data.design_curves.find((c) => c.speed_rpm === m.speed_design_rpm) || data.design_curves[3];
      const pts = designCurve.points;
      // pts are ordered from surge (low phi) to stonewall (high phi)
      if (phiTest <= pts[0].phi) return pts[0];
      const last = pts[pts.length - 1];
      if (phiTest >= last.phi) return last;
      for (let i = 0; i < pts.length - 1; i++) {
        if (phiTest >= pts[i].phi && phiTest <= pts[i + 1].phi) {
          const t = (phiTest - pts[i].phi) / Math.max(1e-9, pts[i + 1].phi - pts[i].phi);
          return {
            phi: phiTest,
            vr: pts[i].vr + t * (pts[i + 1].vr - pts[i].vr),
            mach: pts[i].mach + t * (pts[i + 1].mach - pts[i].mach),
            reynolds: pts[i].reynolds + t * (pts[i + 1].reynolds - pts[i].reynolds),
            Hp_kJkg: pts[i].Hp_kJkg + t * (pts[i + 1].Hp_kJkg - pts[i].Hp_kJkg),
            eff_pct: pts[i].eff_pct + t * (pts[i + 1].eff_pct - pts[i].eff_pct),
            p2_bara: pts[i].p2_bara + t * (pts[i + 1].p2_bara - pts[i].p2_bara),
            power_shaft_kW: pts[i].power_shaft_kW + t * (pts[i + 1].power_shaft_kW - pts[i].power_shaft_kW),
          };
        }
      }
      return data.guarantee;
    }

    // Full ASME PTC 10 reduction & conversion to contract conditions (for both live cursor and recorded points)
    function reduceAndConvert(inst, targetContractSpeedRpm) {
      const N_c = targetContractSpeedRpm || m.speed_design_rpm;
      const st1 = loopGas.evalPT(inst.p1_bara, inst.T1_C);
      const st2 = loopGas.evalPT(inst.p2_bara, inst.T2_C);
      const stUp1 = loopGas.evalPT(inst.up1_bara, inst.ut1_C);
      const stBup = loopGas.evalPT(inst.bup_bara, inst.but_C);

      // 1. ISO 5167-2 measured flows from differential pressure transmitters
      const dp1Pa = Math.max(0.0, inst.dp1_kPa * 1000.0);
      const bdpPa = Math.max(0.0, inst.bdp_kPa * 1000.0);
      const mFlangeT = inst.dp1_kPa >= 0
        ? orificeMassFlowFromDp(stUp1, dp1Pa, tb.main_orifice.D_m, tb.main_orifice.d_m, tb.main_orifice.tappings)
        : -orificeMassFlowFromDp(stUp1, Math.abs(inst.dp1_kPa) * 1000.0, tb.main_orifice.D_m, tb.main_orifice.d_m, tb.main_orifice.tappings);
      const mBalT = orificeMassFlowFromDp(stBup, bdpPa, tb.balance_orifice.D_m, tb.balance_orifice.d_m, tb.balance_orifice.tappings);

      const q1T_m3s = Math.max(0.01, mFlangeT * st1.v);
      const q1T_m3h = q1T_m3s * 3600.0;
      const qCasKW = Math.max(0.0, m.casing_htc_kW_m2K * m.casing_area_m2 * (inst.Tcas_C - tb.T_amb_C));
      const pLossT_kW = m.mech_loss_design_kW * Math.pow(inst.speed_rpm / m.speed_design_rpm, m.mech_loss_exp);

      const schFlangeT = schultzFromStates(loopGas, st1, st2, qCasKW, Math.max(0.1, mFlangeT));
      const omegaT = (inst.speed_rpm * 2.0 * Math.PI) / 60.0;
      const uTipT = 0.5 * m.D_m * omegaT;
      const phiFlangeT = q1T_m3s / (areaD2 * uTipT);
      const psiFlangeT = schFlangeT.Hp_Jkg / (0.5 * uTipT * uTipT);
      const machT = uTipT / st1.a;
      const reT = (uTipT * m.b_m * st1.rho) / st1.mu;
      const powerGasT_kW = (Math.max(0.01, mFlangeT) * schFlangeT.dh_Jkg) / 1000.0;
      const powerShaftT_kW = powerGasT_kW + pLossT_kW;

      // 2. Rotor-level test point (ccp.StraightThrough balance-line separation)
      const useBal = state.useBalanceLeakCorr;
      const mBalUsed = useBal ? mBalT : 0.0;
      const mRotorT = Math.max(0.05, mFlangeT + mBalUsed);
      const h1rT = (Math.max(0.05, mFlangeT) * st1.h + mBalUsed * st2.h) / mRotorT;
      const T1rT_C = loopGas.TAtPH(st1.pBara, h1rT);
      const st1rT = loopGas.evalPT(st1.pBara, T1rT_C);
      const schRotorT = schultzFromStates(loopGas, st1rT, st2, qCasKW, mRotorT);
      const phiRotorT = (mRotorT * st1rT.v) / (areaD2 * uTipT);
      const psiRotorT = schRotorT.Hp_Jkg / (0.5 * uTipT * uTipT);
      const reRotorT = (uTipT * m.b_m * st1rT.rho) / st1rT.mu;
      const kSealMeas = useBal ? kSealFromFlow(mBalT, st2, st1.pPa) : 0.0;

      // 3. Convert rotor point to Contract Suction Conditions (p1_c = 18.0 bara, T1_c = 36.0 C) at N_c
      const p1cBara = data.contract.p1_bara;
      const T1cC = data.contract.T1_C;
      const st1cFlange = contractGas.evalPT(p1cBara, T1cC);
      const omegaC = (N_c * 2.0 * Math.PI) / 60.0;
      const uTipC = 0.5 * m.D_m * omegaC;

      let T1rcC = T1cC;
      let st2c = st1cFlange;
      let mRotorC = 10.0, mBalC = 0.0, mFlangeC = 10.0;
      let phiRotorC = phiRotorT, psiRotorC = psiRotorT, effRotorC = schRotorT.eff;

      for (let it = 0; it < 4; it++) {
        const st1rc = contractGas.evalPT(p1cBara, T1rcC);
        const reRotorC = (uTipC * m.b_m * st1rc.rho) / st1rc.mu;
        if (state.useReynoldsCorr) {
          // PTC 10 conversion uses the specified datasheet roughness (m.roughness_m = 1.0 um)
          const rc = reynoldsCorrection2022(schRotorT.eff, reRotorT, reRotorC, m.roughness_m, m.b_m);
          effRotorC = clamp(schRotorT.eff * rc.corrEff, 0.20, 0.95);
          psiRotorC = psiRotorT * rc.corrPsi;
          phiRotorC = phiRotorT * rc.corrPhi;
        } else {
          effRotorC = schRotorT.eff;
          psiRotorC = psiRotorT;
          phiRotorC = phiRotorT;
        }
        const qvRotorC = phiRotorC * areaD2 * uTipC;
        mRotorC = qvRotorC / st1rc.v;
        const HpRotorC_J = psiRotorC * 0.5 * uTipC * uTipC;
        st2c = solveDischargeFromHeadEff(contractGas, st1rc, HpRotorC_J, effRotorC);

        mBalC = useBal ? sealFlowFromK(kSealMeas, st2c, st1cFlange.pPa) : 0.0;
        mFlangeC = Math.max(0.1, mRotorC - mBalC);
        const h1rc = (mFlangeC * st1cFlange.h + mBalC * st2c.h) / (mFlangeC + mBalC);
        T1rcC = contractGas.TAtPH(p1cBara, h1rc);
      }

      // 4. Evaluate Converted Flange-to-Flange Point at Contract Conditions
      const schFlangeC = schultzFromStates(contractGas, st1cFlange, st2c, 0, mFlangeC);
      const q1C_m3h = mFlangeC * st1cFlange.v * 3600.0;
      const pLossC_kW = m.mech_loss_design_kW * Math.pow(N_c / m.speed_design_rpm, m.mech_loss_exp);
      const powerGasC_kW = (mFlangeC * (st2c.h - st1cFlange.h) * 1000.0) / 1000.0;
      const powerShaftC_kW = powerGasC_kW + pLossC_kW;

      // 5. ASME PTC 10 Type 2 Similarity Compliance Checks
      const refDes = designRefAtPhi(phiFlangeT);
      const vrRatio = schFlangeT.vr / refDes.vr;
      const machDiff = machT - refDes.mach;
      const reRatio = reT / refDes.reynolds;
      const machLim = machAllowableDiff(refDes.mach);
      const reLim = reynoldsAllowableRatio(refDes.reynolds);
      const phiGuarRatio = phiFlangeT / data.guarantee.phi;

      const vrOk = vrRatio >= 0.95 && vrRatio <= 1.05;
      const machOk = machDiff >= machLim.lo && machDiff <= machLim.hi;
      const reOk = reRatio >= reLim.lo && reRatio <= reLim.hi;

      return {
        test: {
          speed_rpm: inst.speed_rpm,
          p1_bara: inst.p1_bara,
          T1_C: inst.T1_C,
          p2_bara: inst.p2_bara,
          T2_C: inst.T2_C,
          Q1_m3h: q1T_m3h,
          m1_kgh: mFlangeT * 3600.0,
          m_bal_kgh: mBalT * 3600.0,
          bal_frac_pct: mFlangeT > 0.1 ? (mBalT / mFlangeT) * 100.0 : 0.0,
          Hp_kJkg: schFlangeT.Hp_Jkg / 1000.0,
          eff_pct: schFlangeT.eff * 100.0,
          power_shaft_kW: powerShaftT_kW,
          pr: inst.p2_bara / inst.p1_bara,
          vr: schFlangeT.vr,
          phi: phiFlangeT,
          psi: psiFlangeT,
          mach: machT,
          reynolds: reT,
          mw_gmol: loopGas.mw * 1000.0,
          a1_ms: st1.a,
        },
        converted: {
          speed_rpm: N_c,
          Q1_m3h: q1C_m3h,
          m1_kgh: mFlangeC * 3600.0,
          m_bal_kgh: mBalC * 3600.0,
          Hp_kJkg: schFlangeC.Hp_Jkg / 1000.0,
          eff_pct: schFlangeC.eff * 100.0,
          p2_bara: st2c.pBara,
          T2_C: st2c.TC,
          power_shaft_kW: powerShaftC_kW,
          pr: st2c.pBara / p1cBara,
          rotor: {
            Q1_m3h: phiRotorC * areaD2 * uTipC * 3600.0,
            Hp_kJkg: (psiRotorC * 0.5 * uTipC * uTipC) / 1000.0,
            eff_pct: effRotorC * 100.0,
            Ts_C: T1rcC,
          },
        },
        similarity: {
          vrRatio,
          vrLimits: [0.95, 1.05],
          vrOk,
          machDiff,
          machLimits: [machLim.lo, machLim.hi],
          machOk,
          reRatio,
          reLimits: [reLim.lo, reLim.hi],
          reOk,
          phiGuarRatio,
          allType2Ok: vrOk && machOk && reOk,
          refDesign: refDes,
        },
      };
    }

    function computeReadout() {
      const e = evalInstant(state.M1, state.M2, state.mRotorKgs, state.speedRpm, state.valvePct, state.T1C, state.T2FluidC, false);
      const beta1 = tb.main_orifice.d_m / tb.main_orifice.D_m;
      const dp1Pa = orificeDpFromMassFlow(e.st1, e.mFlange, tb.main_orifice.D_m, tb.main_orifice.d_m, tb.main_orifice.tappings);
      const pUp1Bara = e.p1Bara + ((1.0 - beta1 * beta1) * Math.max(0.0, dp1Pa)) / 1e5;
      const ut1C = state.T1C + 0.3;
      const stUp1 = loopGas.evalPT(pUp1Bara, ut1C);
      // Re-evaluate exact dP at upstream state stUp1
      const dp1ExactPa = orificeDpFromMassFlow(stUp1, e.mFlange, tb.main_orifice.D_m, tb.main_orifice.d_m, tb.main_orifice.tappings);

      // Small realistic transmitter noise (~0.12% on dP)
      const noise = 0.0012 * Math.sin(state.t * 37.7 + 0.4) + 0.0008 * Math.cos(state.t * 61.3);
      const dp1MeasKPa = (dp1ExactPa / 1000.0) * (1.0 + noise);

      const bal = solveBalanceLineSeries(
        loopGas, e.st2, e.p1Bara, data.calibration.k_bal_nom_SI * fault.k_bal_mult, tb.balance_orifice
      );
      if (e.p2Bara > e.p1Bara + 0.05) {
        state.balBpFrac = clamp((bal.pBupBara - e.p1Bara) / (e.p2Bara - e.p1Bara), 0.0, 0.85);
      }

      // Compute detrended dP pulsation peak-to-peak % over rolling window
      // (removing linear drift so smooth valve/speed ramps do not trigger false pulsation alerts)
      let dpOscPct = 0.0;
      const nW = dpWindow.length;
      if (nW >= 6) {
        let sumT = 0, sumY = 0;
        for (let i = 0; i < nW; i++) {
          sumT += dpWindow[i].t;
          sumY += dpWindow[i].dp;
        }
        const tMean = sumT / nW;
        const yMean = sumY / nW;
        let sumTT = 0, sumTY = 0;
        for (let i = 0; i < nW; i++) {
          const dtW = dpWindow[i].t - tMean;
          sumTT += dtW * dtW;
          sumTY += dtW * (dpWindow[i].dp - yMean);
        }
        const slope = sumTT > 1e-9 ? sumTY / sumTT : 0;
        let rMin = Infinity, rMax = -Infinity;
        for (let i = 0; i < nW; i++) {
          const res = dpWindow[i].dp - (yMean + slope * (dpWindow[i].t - tMean));
          if (res < rMin) rMin = res;
          if (res > rMax) rMax = res;
        }
        dpOscPct = yMean > 0.2 ? ((rMax - rMin) / yMean) * 100.0 : 100.0;
      }

      const inst = {
        speed_rpm: state.speedRpm,
        p1_bara: e.p1Bara,
        T1_C: state.T1C,
        p2_bara: e.p2Bara,
        T2_C: state.T2C,
        up1_bara: pUp1Bara,
        ut1_C: ut1C,
        dp1_kPa: dp1MeasKPa,
        bup_bara: bal.pBupBara,
        but_C: bal.TBupC,
        bdp_kPa: bal.bdpPa / 1000.0,
        Tcas_C: state.TcasC,
      };

      const targetSpd = getEffectiveContractSpeed();
      const ptc = reduceAndConvert(inst, targetSpd);

      let flowRegime = 'stable';
      if (e.ch.region === 'stall' || e.ch.region === 'reverse' || state.inRev) {
        flowRegime = 'surge';
      } else if (e.surgeRatio < 1.085 || (e.surgeRatio < 1.18 && dpOscPct > 2.2)) {
        flowRegime = 'incipient';
      }

      return {
        t: state.t,
        faultId: fault.id,
        faultLabel: fault.label,
        gas: {
          yCo2: state.yCo2,
          yR134a: state.yR134a,
          yN2: state.yN2,
          mw_gmol: loopGas.mw * 1000.0,
          inventory_kg: state.M1 + state.M2,
        },
        controls: {
          speedSet: state.speedSet,
          valveSet: state.valveSet,
          valveActual: state.valvePct,
          coolerSetC: state.coolerSetC,
          injectCo2: state.injectCo2,
          injectR134a: state.injectR134a,
          injectN2: state.injectN2,
          ventOpen: state.ventOpen,
          useReynoldsCorr: state.useReynoldsCorr,
          useBalanceLeakCorr: state.useBalanceLeakCorr,
          matchDischPressureSpeed: state.matchDischPressureSpeed,
        },
        instruments: inst,
        dynamics: {
          surgeRatio: e.surgeRatio,
          stallProx: e.stallProx,
          dpOscPct,
          flowRegime,
          surgeCycles: state.surgeCycles,
          dT2dt_Cmin: state.dT2dt_Cmin,
          dT1dt_Cmin: state.dT1dt_Cmin,
          qSoakKW: state.qSoakKW,
          TbundleC: state.TbundleC,
          T2FluidC: state.T2FluidC,
          thermallyStable:
            Math.abs(state.dT2dt_Cmin) < 0.08 &&
            Math.abs(state.qSoakKW) < 2.4 &&
            Math.abs(state.T1C - state.coolerSetC) < 0.25,
          stableForPt:
            flowRegime !== 'surge' &&
            dpOscPct < 6.0 &&
            Math.abs(state.speedSet - state.speedRpm) < 15 &&
            Math.abs(state.dT2dt_Cmin) < 0.08 &&
            Math.abs(state.qSoakKW) < 2.4,
        },
        ptc,
      };
    }

    // Calculate contract speed that matches guarantee discharge pressure across recorded points
    // (mirrors ccp.StraightThrough.calculate_speed_to_match_discharge_pressure)
    function findMatchedContractSpeed() {
      if (recordedPoints.length < 2) return m.speed_design_rpm;
      const qGuar = data.guarantee.Q1_m3h;
      const p2Guar = data.guarantee.p2_bara;

      function interpP2AtSpeed(N_try) {
        const convs = recordedPoints.map((rp) => reduceAndConvert(rp.rawInst, N_try).converted)
          .sort((a, b) => a.Q1_m3h - b.Q1_m3h);
        if (qGuar <= convs[0].Q1_m3h) return convs[0].p2_bara;
        if (qGuar >= convs[convs.length - 1].Q1_m3h) return convs[convs.length - 1].p2_bara;
        for (let i = 0; i < convs.length - 1; i++) {
          if (qGuar >= convs[i].Q1_m3h && qGuar <= convs[i + 1].Q1_m3h) {
            const t = (qGuar - convs[i].Q1_m3h) / Math.max(1e-6, convs[i + 1].Q1_m3h - convs[i].Q1_m3h);
            return convs[i].p2_bara + t * (convs[i + 1].p2_bara - convs[i].p2_bara);
          }
        }
        return convs[0].p2_bara;
      }

      let lo = m.speed_design_rpm * 0.85, hi = m.speed_design_rpm * 1.15;
      for (let k = 0; k < 16; k++) {
        const mid = 0.5 * (lo + hi);
        if (interpP2AtSpeed(mid) < p2Guar) lo = mid; else hi = mid;
      }
      return Math.round(0.5 * (lo + hi));
    }

    function getEffectiveContractSpeed() {
      return state.matchDischPressureSpeed ? findMatchedContractSpeed() : m.speed_design_rpm;
    }

    function recomputeRecordedPoints() {
      if (!loopGas) rebuildGas();
      const targetSpd = getEffectiveContractSpeed();
      recordedPoints = recordedPoints.map((rp, idx) => {
        const ptc = reduceAndConvert(rp.rawInst, targetSpd);
        return { ...rp, index: idx + 1, ptc };
      });
      currentReadout = computeReadout();
    }

    function recordPoint() {
      // Average the last up to 15 samples (~0.6 s) to mimic 3-reading shop acquisition
      const n = Math.min(15, sampleAvgBuf.length);
      let inst;
      if (n >= 3) {
        const slice = sampleAvgBuf.slice(sampleAvgBuf.length - n);
        const keys = Object.keys(slice[0].instruments);
        inst = {};
        for (const k of keys) {
          let s = 0;
          for (let i = 0; i < slice.length; i++) s += slice[i].instruments[k];
          inst[k] = s / slice.length;
        }
      } else {
        inst = { ...(currentReadout || computeReadout()).instruments };
      }

      const ro = currentReadout || computeReadout();
      if (ro.dynamics.flowRegime === 'surge') {
        logEvent('warn', 'Cannot record valid PTC 10 point during active surge! Open HV-101 first.');
        return null;
      }

      const targetSpd = getEffectiveContractSpeed();
      const ptc = reduceAndConvert(inst, targetSpd);
      const pt = {
        index: recordedPoints.length + 1,
        t: state.t,
        faultId: fault.id,
        gas: { ...ro.gas },
        dpOscPct: ro.dynamics.dpOscPct,
        flowRegime: ro.dynamics.flowRegime,
        rawInst: inst,
        ptc,
      };
      recordedPoints.push(pt);
      if (state.matchDischPressureSpeed && recordedPoints.length >= 2) {
        recomputeRecordedPoints();
      }
      const simTag = ptc.similarity.allType2Ok ? 'PTC 10 Type 2 OK' : 'OUTSIDE PTC 10 SIMILARITY';
      logEvent(
        ptc.similarity.allType2Ok ? 'ok' : 'warn',
        `Recorded P${pt.index}: Q_conv = ${Math.round(ptc.converted.Q1_m3h)} m³/h, Hp = ${ptc.converted.Hp_kJkg.toFixed(1)} kJ/kg, eff = ${ptc.converted.eff_pct.toFixed(1)}% (${simTag}).`
      );
      return recordedPoints[recordedPoints.length - 1];
    }

    function clearPoints() {
      recordedPoints = [];
      currentReadout = computeReadout();
      logEvent('info', 'Cleared recorded test points.');
    }

    function deletePoint(idx1Based) {
      recordedPoints = recordedPoints.filter((_, i) => i + 1 !== idx1Based);
      recomputeRecordedPoints();
    }

    function advance(dtSec) {
      const dtClamped = clamp(dtSec, 0.0, 3600.0);
      // Adaptive step: 8 ms at 1x real-time, 16 ms at 10x, 35 ms at 100x fast-forward / batch soak
      const dtTarget = dtClamped <= 0.12 ? 0.008 : (dtClamped <= 0.65 ? 0.016 : 0.035);
      const winSampleInterval = dtClamped <= 0.30 ? 0.04 : clamp(dtClamped / 34.0, 0.04, 4.0);
      let rem = dtClamped;
      while (rem > 1e-6) {
        const h = Math.min(dtTarget, rem);
        substep(h, false, winSampleInterval);
        rem -= h;
      }
      currentReadout = computeReadout();
      return currentReadout;
    }

    // Evaluate guarantee summary when >= 2 points bracket or sit near guarantee flow (9000 m3/h)
    function evaluateGuaranteeSummary() {
      if (recordedPoints.length < 2) return null;
      const sorted = [...recordedPoints].sort((a, b) => a.ptc.converted.Q1_m3h - b.ptc.converted.Q1_m3h);
      const qG = data.guarantee.Q1_m3h;
      const qMin = sorted[0].ptc.converted.Q1_m3h;
      const qMax = sorted[sorted.length - 1].ptc.converted.Q1_m3h;
      const bracketed = qG >= qMin * 0.96 && qG <= qMax * 1.04;
      if (!bracketed) {
        return { bracketed: false, qMin, qMax, count: sorted.length };
      }

      // Natural piecewise-quadratic or monotone PCHIP interpolation at qG
      function interpKey(getter) {
        if (qG <= sorted[0].ptc.converted.Q1_m3h) return getter(sorted[0].ptc.converted);
        const last = sorted[sorted.length - 1];
        if (qG >= last.ptc.converted.Q1_m3h) return getter(last.ptc.converted);
        // If >= 3 points, use 3-point Lagrange quadratic around the nearest interior node
        if (sorted.length >= 3) {
          let best = 1;
          let bestDist = Infinity;
          for (let i = 1; i < sorted.length - 1; i++) {
            const d = Math.abs(sorted[i].ptc.converted.Q1_m3h - qG);
            if (d < bestDist) { bestDist = d; best = i; }
          }
          const x0 = sorted[best - 1].ptc.converted.Q1_m3h, y0 = getter(sorted[best - 1].ptc.converted);
          const x1 = sorted[best].ptc.converted.Q1_m3h, y1 = getter(sorted[best].ptc.converted);
          const x2 = sorted[best + 1].ptc.converted.Q1_m3h, y2 = getter(sorted[best + 1].ptc.converted);
          if (Math.abs(x1 - x0) > 20 && Math.abs(x2 - x1) > 20 && Math.abs(x2 - x0) > 40) {
            const l0 = ((qG - x1) * (qG - x2)) / ((x0 - x1) * (x0 - x2));
            const l1 = ((qG - x0) * (qG - x2)) / ((x1 - x0) * (x1 - x2));
            const l2 = ((qG - x0) * (qG - x1)) / ((x2 - x0) * (x2 - x1));
            return y0 * l0 + y1 * l1 + y2 * l2;
          }
        }
        for (let i = 0; i < sorted.length - 1; i++) {
          const x0 = sorted[i].ptc.converted.Q1_m3h, x1 = sorted[i + 1].ptc.converted.Q1_m3h;
          if (qG >= x0 && qG <= x1) {
            const t = (qG - x0) / Math.max(1e-6, x1 - x0);
            return getter(sorted[i].ptc.converted) + t * (getter(sorted[i + 1].ptc.converted) - getter(sorted[i].ptc.converted));
          }
        }
        return getter(sorted[0].ptc.converted);
      }

      const Hp = interpKey((c) => c.Hp_kJkg);
      const eff = interpKey((c) => c.eff_pct);
      const p2 = interpKey((c) => c.p2_bara);
      const power = interpKey((c) => c.power_shaft_kW);
      const mBal = interpKey((c) => c.m_bal_kgh);
      const effRotor = interpKey((c) => c.rotor.eff_pct);

      const dHpPct = ((Hp - data.guarantee.Hp_kJkg) / data.guarantee.Hp_kJkg) * 100.0;
      const dEffPts = eff - data.guarantee.eff_pct;
      const dP2Pct = ((p2 - data.guarantee.p2_bara) / data.guarantee.p2_bara) * 100.0;
      const dPowerPct = ((power - data.guarantee.power_shaft_kW) / data.guarantee.power_shaft_kW) * 100.0;
      const allSimOk = sorted.every((p) => p.ptc.similarity.allType2Ok);

      // API 617 7th/8th ed. acceptance tolerances:
      // Head / Pressure at guarantee capacity: 0% negative tolerance (or speed adjusted for variable speed)
      // Absorbed shaft power at guarantee point: <= +4.0%
      const headPass = dHpPct >= -0.5;
      const powerPass = dPowerPct <= 4.0;

      return {
        bracketed: true,
        count: sorted.length,
        speed_rpm: sorted[0].ptc.converted.speed_rpm,
        Hp_kJkg: Hp,
        eff_pct: eff,
        eff_rotor_pct: effRotor,
        p2_bara: p2,
        power_shaft_kW: power,
        m_bal_kgh: mBal,
        dHpPct,
        dEffPts,
        dP2Pct,
        dPowerPct,
        allSimOk,
        headPass,
        powerPass,
        overallPass: headPass && powerPass && allSimOk,
      };
    }

    return {
      FAULTS,
      state,
      initAtConditions,
      advance,
      setFaultMode,
      getFaultMode,
      recordPoint,
      clearPoints,
      deletePoint,
      recomputeRecordedPoints,
      evaluateGuaranteeSummary,
      getReadout: () => currentReadout || computeReadout(),
      getRecordedPoints: () => recordedPoints,
      getEvents: () => events,
      setSpeed: (rpm) => { state.speedSet = clamp(rpm, 3500, 10500); },
      setValve: (pct) => { state.valveSet = clamp(pct, 5.0, 100.0); },
      setCooler: (degC) => { state.coolerSetC = clamp(degC, 15.0, 50.0); },
      setGasValve: (which, open) => {
        if (which === 'co2') state.injectCo2 = !!open;
        else if (which === 'r134a') state.injectR134a = !!open;
        else if (which === 'n2') state.injectN2 = !!open;
        else if (which === 'vent') state.ventOpen = !!open;
      },
      setCalcOptions: (opts) => {
        if (opts.useReynoldsCorr !== undefined) state.useReynoldsCorr = !!opts.useReynoldsCorr;
        if (opts.useBalanceLeakCorr !== undefined) state.useBalanceLeakCorr = !!opts.useBalanceLeakCorr;
        if (opts.matchDischPressureSpeed !== undefined) state.matchDischPressureSpeed = !!opts.matchDischPressureSpeed;
        recomputeRecordedPoints();
      },
    };
  }

  PTC10.engine = {
    FAULTS,
    createSimulator,
    orificeMassFlowFromDp,
    orificeDpFromMassFlow,
    colebrookLambda,
    reynoldsCorrection2022,
    machAllowableDiff,
    reynoldsAllowableRatio,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PTC10.engine;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
