import CoolProp.CoolProp as CP
import pytest
from numpy.testing import assert_allclose

import ccp

Q_ = ccp.Q_

DRY_NG = {
    "Methane": 0.85,
    "Ethane": 0.08,
    "Propane": 0.04,
    "n-Butane": 0.02,
    "Nitrogen": 0.01,
}

# Conversion from water mole fraction to lb H2O / MMscf (at 60 F, 14.696 psia):
# 1 lbmol ideal gas = 379.48 scf -> 1e6 scf = 2635.18 lbmol
# 1 lb H2O = 1 / 18.01528 lbmol -> W [lb/MMscf] = y_w * 2635.18 * 18.01528
_LB_PER_MMSCF_FACTOR = 47473.5


def test_saturate_with_water_basic_and_renormalization():
    wet = ccp.saturate_with_water(DRY_NG, T=309.15, p=142e3, EOS="HEOS")

    assert "Water" in wet
    assert_allclose(sum(wet.values()), 1.0, atol=1e-12)
    y_w = wet["Water"]
    assert 0.04 < y_w < 0.045
    for comp, dry_frac in DRY_NG.items():
        assert_allclose(wet[comp] / (1.0 - y_w), dry_frac, rtol=1e-12)


def test_saturate_with_water_units_and_percentages():
    wet_si = ccp.saturate_with_water(DRY_NG, T=309.15, p=142e3, EOS="HEOS")
    wet_q = ccp.saturate_with_water(
        DRY_NG, T=Q_(36.0, "degC"), p=Q_(1.42, "bar"), EOS="HEOS"
    )
    for k in wet_si:
        assert_allclose(wet_q[k], wet_si[k], rtol=1e-10)

    # Gauge pressure input
    p_gauge = Q_(142e3 - ccp.config.AMBIENT_PRESSURE, "Pa").to("bar").m
    wet_gauge = ccp.saturate_with_water(
        DRY_NG, T=Q_(36.0, "degC"), p=Q_(p_gauge, "barg"), EOS="HEOS"
    )
    for k in wet_si:
        assert_allclose(wet_gauge[k], wet_si[k], rtol=1e-10)

    # Percentage composition summing to 100
    dry_pct = {k: v * 100.0 for k, v in DRY_NG.items()}
    wet_pct = ccp.saturate_with_water(dry_pct, T=309.15, p=142e3, EOS="HEOS")
    for k in wet_si:
        assert_allclose(wet_pct[k], wet_si[k], rtol=1e-12)


@pytest.mark.parametrize("eos", ["HEOS", "PR", "SRK"])
def test_saturate_with_water_eos_models(eos):
    wet = ccp.saturate_with_water(DRY_NG, T=309.15, p=142e3, EOS=eos)
    assert_allclose(sum(wet.values()), 1.0, atol=1e-12)
    assert 0.02 < wet["Water"] < 0.06


def test_saturate_with_water_matches_direct_flash():
    eos = "REFPROP" if ccp.REFPROP_AVAILABLE else "HEOS"
    T = 309.15
    for p in (142e3, 10e5, 50e5):
        wet = ccp.saturate_with_water(DRY_NG, T=T, p=p, EOS=eos)

        # Direct PT flash with excess water (50% water + 50% dry gas)
        fluid_str = "&".join([*DRY_NG.keys(), "Water"])
        flash = CP.AbstractState(eos, fluid_str)
        z_excess = [v * 0.5 for v in DRY_NG.values()] + [0.5]
        flash.set_mole_fractions(z_excess)
        flash.update(CP.PT_INPUTS, p, T)
        y_flash = flash.mole_fractions_vapor()[-1]

        # Fugacity balance neglects trace gas dissolved in liquid water (<0.3%)
        assert_allclose(wet["Water"], y_flash, rtol=3e-3)


@pytest.mark.parametrize(
    "p_psia, expected_lb_mmscf",
    [
        # GPSA Engineering Data Book Fig 20-3 / McKetta-Wehe for sweet natural
        # gas (methane) at 100 F (310.928 K)
        (100, 462.0),
        (500, 108.0),
        (1000, 63.0),
    ],
)
def test_saturate_with_water_mcketta_wehe_benchmark(p_psia, expected_lb_mmscf):
    eos = "REFPROP" if ccp.REFPROP_AVAILABLE else "HEOS"
    wet = ccp.saturate_with_water(
        {"Methane": 1.0},
        T=Q_(100, "degF"),
        p=Q_(p_psia, "psi"),
        EOS=eos,
    )
    w_lb_mmscf = wet["Water"] * _LB_PER_MMSCF_FACTOR
    assert_allclose(w_lb_mmscf, expected_lb_mmscf, rtol=0.06)


def test_saturate_with_water_enhancement_factor():
    T = 309.15
    p = 50e5

    water = CP.AbstractState("HEOS", "Water")
    water.update(CP.QT_INPUTS, 0, T)
    psat = water.p()

    wet_ideal = ccp.saturate_with_water(
        DRY_NG, T=T, p=p, EOS="HEOS", enhancement_factor=1.0
    )
    assert_allclose(wet_ideal["Water"], psat / p, rtol=1e-12)

    wet_custom = ccp.saturate_with_water(
        DRY_NG, T=T, p=p, EOS="HEOS", enhancement_factor=1.25
    )
    assert_allclose(wet_custom["Water"], 1.25 * psat / p, rtol=1e-12)

    # At 50 bar, real-gas fugacity VLE gives a significantly higher water
    # fraction than ideal Dalton's law (enhancement factor > 1).
    wet_fug = ccp.saturate_with_water(DRY_NG, T=T, p=p, EOS="HEOS")
    assert wet_fug["Water"] > 1.3 * wet_ideal["Water"]


def test_saturate_with_water_existing_water_warns_and_resaturates():
    dry = {"Methane": 0.9, "Ethane": 0.1}
    wet_from_dry = ccp.saturate_with_water(dry, T=309.15, p=142e3, EOS="HEOS")

    already_wet = {"Methane": 0.81, "Ethane": 0.09, "h2o": 0.10}
    with pytest.warns(UserWarning, match="already contains Water"):
        wet_resat = ccp.saturate_with_water(already_wet, T=309.15, p=142e3, EOS="HEOS")

    for k in wet_from_dry:
        assert_allclose(wet_resat[k], wet_from_dry[k], rtol=1e-12)


def test_state_water_saturated():
    eos = "REFPROP" if ccp.REFPROP_AVAILABLE else "HEOS"
    T = Q_(36, "degC")
    p = Q_(1.42, "bar")
    wet = ccp.saturate_with_water(DRY_NG, T=T, p=p, EOS=eos)
    state = ccp.State.water_saturated(fluid=DRY_NG, T=T, p=p, EOS=eos)

    assert isinstance(state, ccp.State)
    assert state.EOS == eos
    assert_allclose(state.T().m, T.to("K").m, rtol=1e-10)
    assert_allclose(state.p().m, p.to("Pa").m, rtol=1e-10)
    assert_allclose(state.fluid["WATER"], wet["Water"], rtol=1e-10)

    if ccp.REFPROP_AVAILABLE:
        fig = state.plot_envelope(T_units="degC", p_units="bar")
        assert len(fig.data) == 3


def test_state_water_saturated_missing_args():
    with pytest.raises(TypeError, match="fluid is required"):
        ccp.State.water_saturated(p=142e3, T=309.15)
    with pytest.raises(TypeError, match="Both p and T are required"):
        ccp.State.water_saturated(fluid=DRY_NG, T=309.15)
    with pytest.raises(TypeError, match="Both p and T are required"):
        ccp.State.water_saturated(fluid=DRY_NG, p=142e3)


def test_saturate_with_water_validation_errors():
    with pytest.raises(ValueError, match="non-empty dictionary"):
        ccp.saturate_with_water({}, T=309.15, p=142e3, EOS="HEOS")

    with pytest.raises(ValueError, match="pure Water"):
        with pytest.warns(UserWarning, match="already contains Water"):
            ccp.saturate_with_water({"Water": 1.0}, T=309.15, p=142e3, EOS="HEOS")

    with pytest.raises(ValueError, match="Repeated components"):
        ccp.saturate_with_water(
            {"butane": 0.5, "n-butane": 0.5}, T=309.15, p=142e3, EOS="HEOS"
        )

    with pytest.raises(ValueError, match="non-negative"):
        ccp.saturate_with_water(
            {"Methane": 1.1, "Ethane": -0.1}, T=309.15, p=142e3, EOS="HEOS"
        )

    with pytest.raises(ValueError, match="not supported with EOS"):
        ccp.saturate_with_water(DRY_NG, T=309.15, p=142e3, EOS="ideal")

    with pytest.raises(ValueError, match="not supported with EOS"):
        ccp.saturate_with_water(DRY_NG, T=309.15, p=142e3, EOS="ideal:k=1.4")

    with pytest.raises(ValueError, match="enhancement_factor"):
        ccp.saturate_with_water(
            DRY_NG, T=309.15, p=142e3, EOS="HEOS", enhancement_factor=0.0
        )

    with pytest.raises(ValueError, match="outside the liquid-water range"):
        ccp.saturate_with_water(DRY_NG, T=270.0, p=142e3, EOS="HEOS")

    with pytest.raises(ValueError, match="outside the liquid-water range"):
        ccp.saturate_with_water(DRY_NG, T=650.0, p=300e5, EOS="HEOS")

    # Pressure below water saturation pressure at 36 C (~5948 Pa)
    with pytest.raises(ValueError, match="greater than the water saturation pressure"):
        ccp.saturate_with_water(DRY_NG, T=309.15, p=5000.0, EOS="HEOS")

    # Enhancement factor pushing y_w >= 1
    with pytest.raises(ValueError, match="outside \\(0, 1\\)"):
        ccp.saturate_with_water(
            DRY_NG, T=309.15, p=10000.0, EOS="HEOS", enhancement_factor=2.0
        )
