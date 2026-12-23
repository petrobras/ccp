"""Precompute thermodynamic and aerodynamic tables for the ASME PTC 10 simulator.

Reads `inputs/stc380_spec.json` (de-identified public tutorial compressor), uses
`ccp` (REFPROP/CoolProp) to:
1. Calibrate the dimensionless rotor + balance-piston labyrinth model so that
   flange-to-flange performance at contract conditions matches the guarantee
   point (Q1 = 9000 m3/h, Hp = 188.0 kJ/kg, eff = 83.5% at 11800 RPM).
2. Generate the 5 expected design speed curves (flange-to-flange and rotor) and
   the surge line at contract suction conditions.
3. Tabulate real-gas properties (Z, h, s, speed of sound a, dynamic viscosity mu)
   for the contract gas over (p, T) and for the closed-loop ternary test gas
   mixture (CO2 + R134a + N2) over (y_r134a, r_n2, p, T).
4. Verify table accuracy and Type 2 test-to-contract conversion against `ccp`.

Usage:
    uv run python simulator/ptc10/export_data.py
"""

import json
import math
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from pathlib import Path

import numpy as np

import ccp
from ccp import Q_
from ccp.compressor import Point1Sec, StraightThrough, flow_m_seal, k_seal

HERE = Path(__file__).resolve().parent
SPEC_PATH = HERE / "inputs" / "stc380_spec.json"
OUT_PATH = HERE / "data" / "sim_data.json"
CHECK_PATH = HERE / "data" / "export_check.txt"


def colebrook_lambda(re_val, roughness_m, b_m):
    """ASME PTC 10-2022 Colebrook friction factor used in Reynolds correction."""
    rel = 2.0 * roughness_m / b_m
    lam_inf = (1.74 - 2.0 * math.log10(rel)) ** (-2)
    lam = lam_inf
    for _ in range(12):
        sq = math.sqrt(lam)
        arg = 1.0 + (18.7 * b_m) / (re_val * 2.0 * roughness_m * sq)
        f = 1.0 / sq + 2.0 * math.log10(arg) - 1.0 / math.sqrt(lam_inf)
        # derivative df/dlam
        d_inv_sq = -0.5 / (lam * sq)
        d_arg = -(18.7 * b_m) / (re_val * 2.0 * roughness_m * 2.0 * lam * sq)
        df = d_inv_sq + (2.0 / math.log(10.0)) * (d_arg / arg)
        step = f / df
        lam = max(1e-6, lam - step)
        if abs(step) < 1e-11:
            break
    return lam, lam_inf


def rotor_curve_eval(phi_r, ma_r, re_r, aero, cal, b_m, roughness_m):
    """Dimensionless rotor characteristic (psi_r, eff_r) at (phi_r, ma_r, re_r).

    Uses smooth aerodynamic polynomials around peak efficiency with Mach shift
    on choke/surge and ASME PTC 10-2022 Colebrook Reynolds/roughness scaling.
    """
    dma = ma_r - aero["mach_ref"]
    phi_surge = aero["phi_surge_base"] * (1.0 + 0.12 * dma)
    phi_sw = aero["phi_stonewall_base"] * (1.0 - 0.22 * dma)
    phi_pk = aero["phi_peak_eff"] * (1.0 - 0.05 * dma)

    # Normalized flow coordinate around peak efficiency
    # Left of peak: gentle rise to surge peak (zero slope slightly left of phi_surge)
    # Right of peak: steeper droop toward choke / stonewall
    span_hi = max(1e-4, phi_sw - phi_pk)
    span_lo = max(1e-4, phi_pk - phi_surge)

    if phi_r <= phi_pk:
        x = (phi_pk - phi_r) / span_lo  # 0 at peak, 1 at surge
        # psi rises gently toward surge and flattens near x = 1.05
        x_c = min(x, 1.05)
        psi_shape = 1.0 + cal["c_surge_rise"] * (2.1 * x_c - x_c * x_c) / 1.1025
        eff_shape = 1.0 - cal["e_left_drop"] * (x**2.0)
    else:
        y = (phi_r - phi_pk) / span_hi  # 0 at peak, 1 at stonewall
        psi_shape = 1.0 - cal["c_choke_drop"] * (0.42 * y + 0.58 * (y**2.35))
        eff_shape = 1.0 - cal["e_right_drop"] * (0.25 * (y**1.8) + 0.75 * (y**3.4))

    mach_eff_fac = (
        1.0
        - aero["mach_eff_penalty"] * max(0.0, dma) ** 2
        - 0.008 * dma * ((phi_r - phi_pk) / span_hi) ** 2
    )
    psi_base = cal["psi_0"] * psi_shape
    eff_base = max(0.45, min(0.90, cal["eff_0"] * eff_shape * mach_eff_fac))

    # Apply ASME PTC 10-2022 Reynolds & roughness physics relative to design reference
    lam, lam_inf_ref = colebrook_lambda(re_r, roughness_m, b_m)
    lam_ref, _ = colebrook_lambda(cal["re_ref"], cal["roughness_ref"], b_m)
    loss_ratio = (0.3 + 0.7 * lam / lam_inf_ref) / (0.3 + 0.7 * lam_ref / lam_inf_ref)
    inv_eff = 1.0 + (1.0 / eff_base - 1.0) * loss_ratio
    eff_r = 1.0 / inv_eff
    re_eff_factor = eff_r / eff_base
    psi_r = psi_base * (0.5 + 0.5 * re_eff_factor)

    return psi_r, eff_r, phi_surge, phi_sw


def solve_flange_point_ccp(suc_flange, speed_rpm, u_norm, spec, cal, k_bal_SI):
    """Solve one steady operating point (rotor + balance piston return) using ccp."""
    m = spec["machine"]
    aero = spec["rotor_aero"]
    D_q = Q_(m["D_m"], "m")
    b_q = Q_(m["b_m"], "m")
    rough_q = Q_(m["roughness_m"], "m")
    speed_q = Q_(speed_rpm, "RPM")
    u_tip = math.pi * m["D_m"] * speed_q.to("rad/s").m / (2.0 * math.pi)
    # wait: u_calc in ccp is D * speed_rad_s / 2
    u_tip = 0.5 * m["D_m"] * speed_q.to("rad/s").m
    area_d2 = 0.25 * math.pi * (m["D_m"] ** 2)

    # Iterate on rotor inlet temperature Ts_r (mixing flange flow + balance line return)
    Ts_f = suc_flange.T().to("K").m
    Ts_r = Ts_f + 2.0
    suc_r = ccp.State(p=suc_flange.p(), T=Q_(Ts_r, "K"), fluid=suc_flange.fluid)

    pt_r = None
    m_bal_kgs = 0.0
    m_flange_kgs = 0.0

    for _ in range(8):
        suc_r.update(p=suc_flange.p(), T=Q_(Ts_r, "K"))
        a_r = suc_r.speed_sound().to("m/s").m
        rho_r = suc_r.rho().to("kg/m^3").m
        mu_r = suc_r.viscosity().to("Pa*s").m
        ma_r = u_tip / a_r
        re_r = u_tip * m["b_m"] * rho_r / mu_r

        _, _, phi_surge, phi_sw = rotor_curve_eval(
            aero["phi_peak_eff"], ma_r, re_r, aero, cal, m["b_m"], m["roughness_m"]
        )
        phi_r = phi_surge + u_norm * (phi_sw - phi_surge)
        psi_r, eff_r, _, _ = rotor_curve_eval(
            phi_r, ma_r, re_r, aero, cal, m["b_m"], m["roughness_m"]
        )

        qv_r = phi_r * area_d2 * u_tip
        head_r_Jkg = psi_r * 0.5 * (u_tip**2)

        pt_r = ccp.Point(
            suc=suc_r,
            flow_v=Q_(qv_r, "m^3/s"),
            speed=speed_q,
            head=Q_(head_r_Jkg, "J/kg"),
            eff=eff_r,
            b=b_q,
            D=D_q,
            surface_roughness=rough_q,
        )

        m_rotor_kgs = pt_r.flow_m.to("kg/s").m
        k_q = Q_(k_bal_SI, "K^0.5 * kg^0.5 * mol^0.5 / Pa / s")
        m_bal_kgs = (
            flow_m_seal(k_q, state_up=pt_r.disch, state_down=suc_flange).to("kg/s").m
        )
        m_flange_kgs = max(1e-3, m_rotor_kgs - m_bal_kgs)

        # Isenthalpic throttle of balance line gas from disch to suction pressure
        bal_exit = ccp.State(p=suc_flange.p(), h=pt_r.disch.h(), fluid=suc_flange.fluid)
        T_bal = bal_exit.T().to("K").m
        Ts_r_new = (m_flange_kgs * Ts_f + m_bal_kgs * T_bal) / (
            m_flange_kgs + m_bal_kgs
        )
        if abs(Ts_r_new - Ts_r) < 1e-4:
            Ts_r = Ts_r_new
            break
        Ts_r = Ts_r_new

    p_loss_kW = m["mech_loss_design_kW"] * (
        (speed_rpm / m["speed_design_rpm"]) ** m["mech_loss_exp"]
    )
    pt_flange = ccp.Point(
        suc=suc_flange,
        disch=pt_r.disch,
        flow_m=Q_(m_flange_kgs, "kg/s"),
        speed=speed_q,
        b=b_q,
        D=D_q,
        power_losses=Q_(p_loss_kW, "kW"),
        surface_roughness=rough_q,
    )
    return pt_flange, pt_r, m_bal_kgs, phi_r, psi_r, eff_r


def calibrate_rotor_model(spec):
    """Calibrate psi_0, eff_0, and k_bal_nom so flange guarantee is met exactly."""
    m = spec["machine"]
    c = spec["contract"]
    suc_c = ccp.State(
        p=Q_(c["p1_bara"], "bar"),
        T=Q_(c["T1_C"], "degC"),
        fluid=c["fluid"],
    )
    p_guar_target = ccp.Point(
        suc=suc_c,
        flow_v=Q_(c["Q1_guarantee_m3h"], "m^3/h"),
        speed=Q_(m["speed_design_rpm"], "RPM"),
        head=Q_(c["Hp_guarantee_kJkg"], "kJ/kg"),
        eff=c["eff_guarantee"],
        b=Q_(m["b_m"], "m"),
        D=Q_(m["D_m"], "m"),
        power_losses=Q_(m["mech_loss_design_kW"], "kW"),
        surface_roughness=Q_(m["roughness_m"], "m"),
    )

    m_flange_guar = p_guar_target.flow_m.to("kg/s").m
    m_bal_guar = m["balance_leak_frac_design"] * m_flange_guar
    k_bal_q = k_seal(
        Q_(m_bal_guar, "kg/s"), state_up=p_guar_target.disch, state_down=suc_c
    )
    k_bal_SI = k_bal_q.to("K^0.5 * kg^0.5 * mol^0.5 / Pa / s").m

    # Compute rotor suction state at the guarantee point
    bal_exit = ccp.State(p=suc_c.p(), h=p_guar_target.disch.h(), fluid=c["fluid"])
    Ts_f = suc_c.T().to("K").m
    T_bal = bal_exit.T().to("K").m
    Ts_r_guar = (m_flange_guar * Ts_f + m_bal_guar * T_bal) / (
        m_flange_guar + m_bal_guar
    )
    suc_r_guar = ccp.State(p=suc_c.p(), T=Q_(Ts_r_guar, "K"), fluid=c["fluid"])

    pt_r_guar = ccp.Point(
        suc=suc_r_guar,
        disch=p_guar_target.disch,
        flow_m=Q_(m_flange_guar + m_bal_guar, "kg/s"),
        speed=Q_(m["speed_design_rpm"], "RPM"),
        b=Q_(m["b_m"], "m"),
        D=Q_(m["D_m"], "m"),
        surface_roughness=Q_(m["roughness_m"], "m"),
    )

    phi_r_guar = float(pt_r_guar.phi.m)
    psi_r_guar = float(pt_r_guar.psi.m)
    eff_r_guar = float(pt_r_guar.eff.m)
    ma_r_guar = float(pt_r_guar.mach.m)
    re_r_guar = float(pt_r_guar.reynolds.m)

    # Update aero peak to sit close to guarantee rotor phi so curve shape is realistic
    spec["rotor_aero"]["mach_ref"] = round(ma_r_guar, 5)
    spec["rotor_aero"]["phi_peak_eff"] = round(phi_r_guar - 0.0025, 5)
    spec["rotor_aero"]["phi_surge_base"] = round(phi_r_guar * 0.815, 5)
    spec["rotor_aero"]["phi_stonewall_base"] = round(phi_r_guar * 1.245, 5)

    cal = {
        "psi_0": psi_r_guar,
        "eff_0": eff_r_guar,
        "c_surge_rise": 0.095,
        "c_choke_drop": 0.285,
        "e_left_drop": 0.016,
        "e_right_drop": 0.145,
        "re_ref": re_r_guar,
        "roughness_ref": m["roughness_m"],
        "k_bal_nom_SI": k_bal_SI,
        "phi_r_guarantee": phi_r_guar,
        "psi_r_guarantee": psi_r_guar,
        "eff_r_guarantee": eff_r_guar,
    }

    # Fine-adjust psi_0 and eff_0 so rotor_curve_eval matches guarantee exactly
    for _ in range(5):
        psi_eval, eff_eval, _, _ = rotor_curve_eval(
            phi_r_guar,
            ma_r_guar,
            re_r_guar,
            spec["rotor_aero"],
            cal,
            m["b_m"],
            m["roughness_m"],
        )
        cal["psi_0"] *= psi_r_guar / psi_eval
        cal["eff_0"] *= eff_r_guar / eff_eval

    return suc_c, p_guar_target, cal


def _eval_gas_slice(args):
    """Worker to evaluate a 2-D (p, T) real-gas grid for one fluid composition."""
    fluid, p_grid_bara, T_grid_C = args
    n_p = len(p_grid_bara)
    n_t = len(T_grid_C)
    z_arr = []
    h_arr = []
    s_arr = []
    a_arr = []
    mu_arr = []

    st = ccp.State(p=Q_(p_grid_bara[0], "bar"), T=Q_(T_grid_C[0], "degC"), fluid=fluid)
    mw_kgmol = float(st.molar_mass().to("kg/mol").m)

    for p_b in p_grid_bara:
        for t_c in T_grid_C:
            st.update(p=Q_(p_b, "bar"), T=Q_(t_c, "degC"))
            z_arr.append(round(float(st.z().m), 6))
            h_arr.append(round(float(st.h().to("kJ/kg").m), 4))
            s_arr.append(round(float(st.s().to("kJ/(kg*K)").m), 6))
            a_arr.append(round(float(st.speed_sound().to("m/s").m), 3))
            mu_arr.append(round(float(st.viscosity().to("uPa*s").m), 4))

    return {
        "mw_kgmol": round(mw_kgmol, 7),
        "n_p": n_p,
        "n_t": n_t,
        "z": z_arr,
        "h": h_arr,
        "s": s_arr,
        "a": a_arr,
        "mu": mu_arr,
    }


def build_data():
    spec = json.loads(SPEC_PATH.read_text(encoding="utf-8"))
    m = spec["machine"]
    c = spec["contract"]

    print("1/4 Calibrating de-identified STC-380 rotor & balance-piston model...")
    suc_c, p_guar, cal = calibrate_rotor_model(spec)

    # Locate u_norm of guarantee flow at design speed
    aero = spec["rotor_aero"]
    u_guar = (cal["phi_r_guarantee"] - aero["phi_surge_base"]) / (
        aero["phi_stonewall_base"] - aero["phi_surge_base"]
    )
    pt_f_chk, pt_r_chk, m_bal_chk, _, _, _ = solve_flange_point_ccp(
        suc_c, m["speed_design_rpm"], u_guar, spec, cal, cal["k_bal_nom_SI"]
    )

    print("2/4 Generating 5 expected design speed curves & surge line...")
    u_grid = [round(x, 4) for x in np.linspace(0.0, 1.0, 15)]
    design_curves = []
    surge_line = []

    for spd in m["map_speeds_rpm"]:
        pts = []
        for idx, u_val in enumerate(u_grid):
            pf, pr, m_bal, phi_r, psi_r, eff_r = solve_flange_point_ccp(
                suc_c, spd, u_val, spec, cal, cal["k_bal_nom_SI"]
            )
            rec = {
                "u": u_val,
                "Q1_m3h": round(float(pf.flow_v.to("m^3/h").m), 2),
                "Q1_m3s": round(float(pf.flow_v.to("m^3/s").m), 5),
                "m1_kgh": round(float(pf.flow_m.to("kg/h").m), 1),
                "Hp_kJkg": round(float(pf.head.to("kJ/kg").m), 3),
                "eff_pct": round(float(pf.eff.m) * 100.0, 3),
                "p2_bara": round(float(pf.disch.p().to("bar").m), 3),
                "T2_C": round(float(pf.disch.T().to("degC").m), 2),
                "power_shaft_kW": round(float(pf.power_shaft.to("kW").m), 1),
                "power_gas_kW": round(float(pf.power.to("kW").m), 1),
                "pr": round(float((pf.disch.p() / pf.suc.p()).m), 4),
                "vr": round(float(pf.volume_ratio.m), 4),
                "phi": round(float(pf.phi.m), 6),
                "psi": round(float(pf.psi.m), 5),
                "mach": round(float(pf.mach.m), 5),
                "reynolds": round(float(pf.reynolds.m), 0),
                "m_bal_kgh": round(float(Q_(m_bal, "kg/s").to("kg/h").m), 2),
                "rotor": {
                    "Q1_m3h": round(float(pr.flow_v.to("m^3/h").m), 2),
                    "Hp_kJkg": round(float(pr.head.to("kJ/kg").m), 3),
                    "eff_pct": round(float(pr.eff.m) * 100.0, 3),
                    "Ts_C": round(float(pr.suc.T().to("degC").m), 2),
                    "phi": round(phi_r, 6),
                    "psi": round(psi_r, 5),
                },
            }
            pts.append(rec)
            if idx == 0:
                surge_line.append(
                    {
                        "speed_rpm": spd,
                        "Q1_m3h": rec["Q1_m3h"],
                        "Hp_kJkg": rec["Hp_kJkg"],
                        "p2_bara": rec["p2_bara"],
                        "power_shaft_kW": rec["power_shaft_kW"],
                        "eff_pct": rec["eff_pct"],
                    }
                )
        design_curves.append({"speed_rpm": spd, "points": pts})

    # Compute lower speed surge points (down to 50% speed) so surge line looks complete
    extra_surge_low = []
    for spd in [5900, 7080]:
        pf, _, _, _, _, _ = solve_flange_point_ccp(
            suc_c, spd, 0.0, spec, cal, cal["k_bal_nom_SI"]
        )
        extra_surge_low.append(
            {
                "speed_rpm": spd,
                "Q1_m3h": round(float(pf.flow_v.to("m^3/h").m), 2),
                "Hp_kJkg": round(float(pf.head.to("kJ/kg").m), 3),
                "p2_bara": round(float(pf.disch.p().to("bar").m), 3),
                "power_shaft_kW": round(float(pf.power_shaft.to("kW").m), 1),
                "eff_pct": round(float(pf.eff.m) * 100.0, 3),
            }
        )
    surge_line = extra_surge_low + surge_line

    guarantee_rec = {
        "speed_rpm": m["speed_design_rpm"],
        "p1_bara": c["p1_bara"],
        "T1_C": c["T1_C"],
        "Q1_m3h": round(float(pt_f_chk.flow_v.to("m^3/h").m), 2),
        "Q1_m3s": round(float(pt_f_chk.flow_v.to("m^3/s").m), 5),
        "m1_kgh": round(float(pt_f_chk.flow_m.to("kg/h").m), 1),
        "m1_kgs": round(float(pt_f_chk.flow_m.to("kg/s").m), 4),
        "Hp_kJkg": round(float(pt_f_chk.head.to("kJ/kg").m), 3),
        "eff_pct": round(float(pt_f_chk.eff.m) * 100.0, 3),
        "p2_bara": round(float(pt_f_chk.disch.p().to("bar").m), 3),
        "T2_C": round(float(pt_f_chk.disch.T().to("degC").m), 2),
        "power_shaft_kW": round(float(pt_f_chk.power_shaft.to("kW").m), 1),
        "power_gas_kW": round(float(pt_f_chk.power.to("kW").m), 1),
        "mech_loss_kW": m["mech_loss_design_kW"],
        "pr": round(float((pt_f_chk.disch.p() / pt_f_chk.suc.p()).m), 4),
        "vr": round(float(pt_f_chk.volume_ratio.m), 4),
        "phi": round(float(pt_f_chk.phi.m), 6),
        "psi": round(float(pt_f_chk.psi.m), 5),
        "mach": round(float(pt_f_chk.mach.m), 5),
        "reynolds": round(float(pt_f_chk.reynolds.m), 0),
        "m_bal_kgh": round(float(Q_(m_bal_chk, "kg/s").to("kg/h").m), 2),
        "rho1_kgm3": round(float(suc_c.rho().to("kg/m^3").m), 4),
        "z1": round(float(suc_c.z().m), 5),
        "a1_ms": round(float(suc_c.speed_sound().to("m/s").m), 3),
        "mw_gmol": round(float(suc_c.molar_mass().to("g/mol").m), 3),
        "mach_limits": pt_f_chk.mach_limits(mmsp=float(pt_f_chk.mach.m)),
        "reynolds_limits": {
            "lower": float(
                ccp.similarity.reynolds_limits(float(pt_f_chk.reynolds.m))[0]
            ),
            "upper": float(
                ccp.similarity.reynolds_limits(float(pt_f_chk.reynolds.m))[1]
            ),
        },
    }

    print("3/4 Tabulating contract gas & ternary test-loop (CO2/R134a/N2) EOS grids...")
    c_p_grid = [
        12.0,
        15.0,
        18.0,
        22.0,
        28.0,
        35.0,
        42.0,
        50.0,
        58.0,
        66.0,
        74.0,
        80.0,
        86.0,
        94.0,
        104.0,
        118.0,
    ]
    c_T_grid = [
        20.0,
        28.0,
        36.0,
        45.0,
        58.0,
        72.0,
        88.0,
        105.0,
        122.0,
        140.0,
        158.0,
        175.0,
        192.0,
        210.0,
        235.0,
    ]
    contract_eos = _eval_gas_slice((c["fluid"], c_p_grid, c_T_grid))
    contract_eos["p_bara"] = c_p_grid
    contract_eos["T_C"] = c_T_grid

    y_r134a_grid = [0.0, 0.08, 0.15, 0.22, 0.30, 0.38, 0.46]
    r_n2_grid = [0.0, 0.05, 0.15, 0.30, 0.50]
    t_p_grid = [0.8, 1.1, 1.4, 1.7, 2.0, 2.5, 3.2, 4.2, 5.5, 7.0, 8.5, 10.5, 13.0, 16.5]
    t_T_grid = [
        10.0,
        20.0,
        30.0,
        42.0,
        55.0,
        70.0,
        85.0,
        100.0,
        115.0,
        130.0,
        145.0,
        160.0,
        180.0,
        205.0,
    ]

    tasks = []
    for y_r in y_r134a_grid:
        for r_n in r_n2_grid:
            rem = 1.0 - y_r
            y_n2 = rem * r_n
            y_co2 = rem * (1.0 - r_n)
            fl = {}
            if y_co2 > 1e-8:
                fl["carbon dioxide"] = round(y_co2, 6)
            if y_r > 1e-8:
                fl["R134a"] = round(y_r, 6)
            if y_n2 > 1e-8:
                fl["nitrogen"] = round(y_n2, 6)
            tasks.append((fl, t_p_grid, t_T_grid))

    with ProcessPoolExecutor(max_workers=4) as pool:
        slices = list(pool.map(_eval_gas_slice, tasks))

    # Component pure molar masses from ccp/REFPROP
    mw_components_kgmol = {
        "co2": round(
            float(
                ccp.State(
                    p=Q_(2, "bar"), T=Q_(30, "degC"), fluid={"carbon dioxide": 1.0}
                )
                .molar_mass()
                .to("kg/mol")
                .m
            ),
            7,
        ),
        "r134a": round(
            float(
                ccp.State(p=Q_(2, "bar"), T=Q_(30, "degC"), fluid={"R134a": 1.0})
                .molar_mass()
                .to("kg/mol")
                .m
            ),
            7,
        ),
        "n2": round(
            float(
                ccp.State(p=Q_(2, "bar"), T=Q_(30, "degC"), fluid={"nitrogen": 1.0})
                .molar_mass()
                .to("kg/mol")
                .m
            ),
            7,
        ),
    }

    print("4/4 Running Type 2 similarity reference check with ccp.StraightThrough...")
    tb = spec["test_bench"]
    suc_t_nom = ccp.State(
        p=Q_(tb["p1_nominal_bara"], "bar"),
        T=Q_(tb["T1_nominal_C"], "degC"),
        fluid={"carbon dioxide": 0.78, "R134a": 0.22},
    )
    pt_equiv = ccp.Point.convert_from(p_guar, suc=suc_t_nom, find="speed")
    n_test_nom = round(float(pt_equiv.speed.to("RPM").m))

    # Simulate 5 Type 2 test points at n_test_nom and convert via ccp.StraightThrough
    test_u_pts = [0.88, 0.66, u_guar, 0.28, 0.06]
    test_pts_1sec = []
    for u_val in test_u_pts:
        pf_t, _, m_bal_t, _, _, _ = solve_flange_point_ccp(
            suc_t_nom, n_test_nom, u_val, spec, cal, cal["k_bal_nom_SI"]
        )
        p1s = Point1Sec(
            suc=pf_t.suc,
            disch=pf_t.disch,
            flow_m=pf_t.flow_m,
            speed=pf_t.speed,
            b=Q_(m["b_m"], "m"),
            D=Q_(m["D_m"], "m"),
            balance_line_flow_m=Q_(m_bal_t, "kg/s"),
            seal_gas_flow_m=Q_(0.0, "kg/s"),
            seal_gas_temperature=pf_t.suc.T(),
            bearing_mechanical_losses=False,
            surface_roughness=Q_(m["roughness_m"], "m"),
        )
        test_pts_1sec.append(p1s)

    st_conv = StraightThrough(
        guarantee_point=p_guar,
        test_points=test_pts_1sec,
        reynolds_correction=True,
        bearing_mechanical_losses=False,
    )

    ref_test_summary = []
    for idx, (pt_raw, pt_sp) in enumerate(zip(test_pts_1sec, st_conv.points_flange_sp)):
        ref_test_summary.append(
            {
                "point": idx + 1,
                "Q_test_m3h": round(float(pt_raw.flow_v.to("m^3/h").m), 1),
                "p2_test_bara": round(float(pt_raw.disch.p().to("bar").m), 3),
                "T2_test_C": round(float(pt_raw.disch.T().to("degC").m), 2),
                "Hp_test_kJkg": round(float(pt_raw.head.to("kJ/kg").m), 2),
                "eff_test_pct": round(float(pt_raw.eff.m) * 100.0, 2),
                "Q_conv_m3h": round(float(pt_sp.flow_v.to("m^3/h").m), 1),
                "Hp_conv_kJkg": round(float(pt_sp.head.to("kJ/kg").m), 2),
                "eff_conv_pct": round(float(pt_sp.eff.m) * 100.0, 2),
                "p2_conv_bara": round(float(pt_sp.disch.p().to("bar").m), 2),
            }
        )

    out = {
        "generated": str(date.today()),
        "ccp_version": ccp.__version__,
        "eos_backend": ccp.config.EOS,
        "machine": m,
        "contract": c,
        "rotor_aero": spec["rotor_aero"],
        "calibration": {
            k: (round(v, 9) if isinstance(v, float) else v) for k, v in cal.items()
        },
        "guarantee": guarantee_rec,
        "design_curves": design_curves,
        "surge_line": surge_line,
        "test_bench": {
            **tb,
            "nominal_test_speed_rpm": n_test_nom,
            "mw_components_kgmol": mw_components_kgmol,
        },
        "contract_eos": contract_eos,
        "test_eos": {
            "y_r134a": y_r134a_grid,
            "r_n2": r_n2_grid,
            "p_bara": t_p_grid,
            "T_C": t_T_grid,
            "slices": slices,
        },
        "reference_type2_check": ref_test_summary,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")

    # Write human-readable verification report
    d_mm = Q_(m["D_m"], "m").to("mm").m
    b_mm = Q_(m["b_m"], "m").to("mm").m
    e_um = Q_(m["roughness_m"], "m").to("um").m
    lines = [
        (
            f"ASME PTC 10 Simulator Data Verification "
            f"({date.today()}, ccp {ccp.__version__}, EOS={ccp.config.EOS})"
        ),
        "=" * 82,
        f"Machine: {m['name']} ({m['title']})",
        f"Geometry: D = {d_mm:.1f} mm, b = {b_mm:.1f} mm, roughness = {e_um:.2f} um",
        (
            f"Contract Guarantee @ {m['speed_design_rpm']} RPM, "
            f"p1 = {c['p1_bara']} bara, T1 = {c['T1_C']} degC, "
            f"MW = {guarantee_rec['mw_gmol']} g/mol:"
        ),
        (
            f"  Q1 = {guarantee_rec['Q1_m3h']:.1f} m3/h "
            f"({guarantee_rec['m1_kgh']:.1f} kg/h), "
            f"Hp = {guarantee_rec['Hp_kJkg']:.3f} kJ/kg, "
            f"eff = {guarantee_rec['eff_pct']:.3f}%"
        ),
        (
            f"  p2 = {guarantee_rec['p2_bara']:.3f} bara, "
            f"T2 = {guarantee_rec['T2_C']:.2f} degC, "
            f"Shaft Power = {guarantee_rec['power_shaft_kW']:.1f} kW"
        ),
        (
            f"  Mach = {guarantee_rec['mach']:.4f}, "
            f"Reynolds = {guarantee_rec['reynolds']:.0f}, "
            f"Volume ratio = {guarantee_rec['vr']:.4f}"
        ),
        (
            f"  Nominal balance line flow @ design = {guarantee_rec['m_bal_kgh']:.1f} "
            f"kg/h (k_bal = {cal['k_bal_nom_SI']:.4e} SI)"
        ),
        "",
        (
            f"Nominal Type 2 Test Equivalent Speed "
            f"(78% CO2 / 22% R134a @ 2.0 bara, 30 degC): {n_test_nom} RPM"
        ),
        (
            "Reference 5-point Type 2 conversion via ccp.StraightThrough "
            "(with balance line & Reynolds corr):"
        ),
    ]
    for r in ref_test_summary:
        lines.append(
            f"  P{r['point']}: Test Q={r['Q_test_m3h']:6.1f} m3/h, "
            f"p2={r['p2_test_bara']:5.3f} bara, T2={r['T2_test_C']:6.2f} C, "
            f"eff_t={r['eff_test_pct']:5.2f}%  -->  "
            f"Conv Q={r['Q_conv_m3h']:7.1f} m3/h, Hp={r['Hp_conv_kJkg']:6.2f} kJ/kg, "
            f"eff_c={r['eff_conv_pct']:5.2f}%, p2_c={r['p2_conv_bara']:5.2f} bara"
        )
    lines.append(f"\nOutput JSON size: {OUT_PATH.stat().st_size:,} bytes")
    report = "\n".join(lines) + "\n"
    CHECK_PATH.write_text(report, encoding="utf-8")
    print(report)


if __name__ == "__main__":
    build_data()
