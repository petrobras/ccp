"""Benchmarks for ``ccp.compressor`` (``StraightThrough`` and ``BackToBack``)."""

from __future__ import annotations

import pytest

from benchmarks._helpers import perturb, run_perturbed
from ccp import Q_, Point, State
from ccp.compressor import (
    BackToBack,
    Point1Sec,
    PointFirstSection,
    PointSecondSection,
    StraightThrough,
)

FLUID_ST_SP = {
    "methane": 69.945,
    "ethane": 9.729,
    "propane": 5.570,
    "butane": 1.780,
    "isobutane": 1.020,
    "pentane": 0.390,
    "isopentane": 0.360,
    "hexane": 0.180,
    "nitrogen": 1.490,
    "hydrogen sulfide": 0.017,
    "carbon dioxide": 9.259,
    "water": 0.200,
}

FLUID_ST_TEST_A = {
    "carbon dioxide": 0.80218,
    "R134a": 0.18842,
    "nitrogen": 0.0091,
    "oxygen": 0.0003,
}

FLUID_ST_TEST_B = {
    "carbon dioxide": 0.80522,
    "R134a": 0.18636,
    "nitrogen": 0.00812,
    "oxygen": 0.0003,
}

FLUID_B2B_SP = {
    "methane": 73.66,
    "ethane": 11.53,
    "propane": 7.38,
    "butane": 1.87,
    "isobutane": 1.1,
    "pentane": 0.33,
    "isopentane": 0.3,
    "hexane": 0.06,
    "nitrogen": 0.76,
    "hydrogen sulfide": 0.02,
    "carbon dioxide": 3,
    "water": 0,
}

FLUID_CO2 = {"carbon dioxide": 1.0}

_ST_OIL_CASING = dict(
    b=Q_(28.5, "mm"),
    D=Q_(365, "mm"),
    oil_flow_journal_bearing_de=Q_(27.084, "l/min"),
    oil_flow_journal_bearing_nde=Q_(47.984, "l/min"),
    oil_flow_thrust_bearing_nde=Q_(33.52, "l/min"),
    oil_inlet_temperature=Q_(42.184, "degC"),
    oil_outlet_temperature_de=Q_(48.111, "degC"),
    oil_outlet_temperature_nde=Q_(46.879, "degC"),
    casing_area=7.5,
    casing_temperature=Q_(31.309, "degC"),
    ambient_temperature=Q_(0, "degC"),
)

_B2B_SEC1_OIL_CASING = dict(
    b=Q_(10.5, "mm"),
    D=Q_(365, "mm"),
    oil_flow_journal_bearing_de=Q_(31.515, "l/min"),
    oil_flow_journal_bearing_nde=Q_(22.67, "l/min"),
    oil_flow_thrust_bearing_nde=Q_(126.729, "l/min"),
    oil_inlet_temperature=Q_(41.544, "degC"),
    oil_outlet_temperature_de=Q_(49.727, "degC"),
    oil_outlet_temperature_nde=Q_(50.621, "degC"),
    casing_area=5.5,
    casing_temperature=Q_(23.895, "degC"),
    ambient_temperature=Q_(0, "degC"),
)

_B2B_SEC2_CASING = dict(
    b=Q_(6.38, "mm"),
    D=Q_(320, "mm"),
    casing_area=5.5,
    casing_temperature=Q_(17.97, "degC"),
    ambient_temperature=Q_(0, "degC"),
)


def _straight_through_inputs(eos: str) -> dict:
    suc_sp = State(p=Q_(16.99, "bar"), T=Q_(38.4, "degC"), fluid=FLUID_ST_SP, EOS=eos)
    disch_sp = State(
        p=Q_(80.38, "bar"), T=Q_(164.6, "degC"), fluid=FLUID_ST_SP, EOS=eos
    )
    guarantee_point = Point(
        suc=suc_sp,
        disch=disch_sp,
        flow_v=Q_(8765, "m³/h"),
        speed=Q_(12361, "RPM"),
        b=Q_(28.5, "mm"),
        D=Q_(365, "mm"),
    )
    rows = [
        (
            7.737,
            7894,
            1.826,
            296.7,
            6.142,
            392.1,
            FLUID_ST_TEST_A,
            0.1076,
            0.04982,
            297.7,
        ),
        (
            5.966,
            7981,
            1.510,
            297.0,
            6.306,
            399.9,
            FLUID_ST_TEST_A,
            0.1119,
            0.05090,
            297.9,
        ),
        (
            5.148,
            7984,
            1.553,
            296.3,
            7.526,
            409.9,
            FLUID_ST_TEST_B,
            0.1343,
            0.05994,
            297.2,
        ),
        (
            4.538,
            7981,
            1.432,
            296.3,
            7.505,
            415.3,
            FLUID_ST_TEST_B,
            0.1338,
            0.05935,
            296.9,
        ),
        (
            3.971,
            7963,
            1.375,
            296.0,
            7.473,
            419.1,
            FLUID_ST_TEST_B,
            0.1334,
            0.05874,
            296.6,
        ),
    ]
    test_points = [
        Point1Sec(
            flow_m=Q_(qm, "kg/s"),
            speed=Q_(rpm, "RPM"),
            suc=State(p=Q_(ps, "bar"), T=Q_(Ts, "degK"), fluid=fluid, EOS=eos),
            disch=State(p=Q_(pd, "bar"), T=Q_(Td, "degK"), fluid=fluid, EOS=eos),
            balance_line_flow_m=Q_(bal, "kg/s"),
            seal_gas_flow_m=Q_(seal, "kg/s"),
            seal_gas_temperature=Q_(t_seal, "degK"),
            **_ST_OIL_CASING,
        )
        for qm, rpm, ps, Ts, pd, Td, fluid, bal, seal, t_seal in rows
    ]
    return dict(
        guarantee_point=guarantee_point,
        test_points=test_points,
        speed_operational=Q_(12193.63898, "RPM"),
    )


def _back_to_back_inputs(eos: str) -> dict:
    suc_sp_sec1 = State(
        p=Q_(47.39, "bar"), T=Q_(40, "degC"), fluid=FLUID_B2B_SP, EOS=eos
    )
    disch_sp_sec1 = State(
        p=Q_(136.27, "bar"), T=Q_(123.7, "degC"), fluid=FLUID_B2B_SP, EOS=eos
    )
    guarantee_point_sec1 = Point(
        suc=suc_sp_sec1,
        disch=disch_sp_sec1,
        flow_v=Q_(2283, "m³/h"),
        speed=Q_(12360, "RPM"),
        b=Q_(10.15, "mm"),
        D=Q_(365, "mm"),
    )
    suc_sp_sec2 = State(
        p=Q_(135.38, "bar"), T=Q_(40, "degC"), fluid=FLUID_B2B_SP, EOS=eos
    )
    disch_sp_sec2 = State(
        p=Q_(250.44, "bar"), T=Q_(86.7, "degC"), fluid=FLUID_B2B_SP, EOS=eos
    )
    guarantee_point_sec2 = Point(
        suc=suc_sp_sec2,
        disch=disch_sp_sec2,
        flow_v=Q_(726, "m³/h"),
        speed=Q_(12360, "RPM"),
        b=Q_(6.38, "mm"),
        D=Q_(320, "mm"),
    )

    sec1_rows = [
        (
            8.716,
            9024,
            7.083,
            298.9,
            14.16,
            377.1,
            None,
            0.06504,
            299.5,
            None,
            303.5,
            13.10,
            361.8,
            23.13,
        ),
        (
            5.724,
            9057,
            5.592,
            298.7,
            14.78,
            389.8,
            None,
            0.05942,
            299.1,
            None,
            304.1,
            14.27,
            363.7,
            25.43,
        ),
        (
            4.325,
            9096,
            5.182,
            299.5,
            14.95,
            397.6,
            0.1625,
            0.06160,
            299.7,
            4.8059,
            304.3,
            14.59,
            362.5,
            26.15,
        ),
        (
            3.888,
            9071,
            5.160,
            300.4,
            15.07,
            400.2,
            None,
            0.06099,
            300.6,
            None,
            304.6,
            14.66,
            361.8,
            25.99,
        ),
        (
            3.277,
            9123,
            5.038,
            300.9,
            15.04,
            404.3,
            None,
            0.06143,
            301.0,
            None,
            304.8,
            14.60,
            363.7,
            26.27,
        ),
    ]
    test_points_sec1 = [
        PointFirstSection(
            flow_m=Q_(qm, "kg/s"),
            speed=Q_(rpm, "RPM"),
            suc=State(p=Q_(ps, "bar"), T=Q_(Ts, "degK"), fluid=FLUID_CO2, EOS=eos),
            disch=State(p=Q_(pd, "bar"), T=Q_(Td, "degK"), fluid=FLUID_CO2, EOS=eos),
            balance_line_flow_m=Q_(bal, "kg/s") if bal is not None else None,
            seal_gas_flow_m=Q_(seal, "kg/s"),
            seal_gas_temperature=t_seal,
            first_section_discharge_flow_m=d1_flow,
            div_wall_flow_m=None,
            end_seal_upstream_temperature=t_es,
            end_seal_upstream_pressure=Q_(p_es, "bar"),
            div_wall_upstream_temperature=t_dw,
            div_wall_upstream_pressure=Q_(p_dw, "bar"),
            **_B2B_SEC1_OIL_CASING,
        )
        for (
            qm,
            rpm,
            ps,
            Ts,
            pd,
            Td,
            bal,
            seal,
            t_seal,
            d1_flow,
            t_es,
            p_es,
            t_dw,
            p_dw,
        ) in sec1_rows
    ]

    sec2_rows = [
        (4.927, 7739, 13.11, 305.1, 16.31, 335.1, 0.1066, 0.06367),
        (4.105, 7330, 12.69, 304.5, 16.78, 333.3, 0.1079, 0.06692),
        (3.360, 7412, 12.62, 304.4, 18.15, 339.9, 0.1222, 0.07412),
        (2.587, 7449, 12.46, 304.5, 18.60, 344.1, 0.1171, 0.05892),
        (2.075, 7399, 12.52, 304.5, 18.88, 346.4, 0.1211, 0.06033),
    ]
    test_points_sec2 = [
        PointSecondSection(
            flow_m=Q_(qm, "kg/s"),
            speed=Q_(rpm, "RPM"),
            suc=State(p=Q_(ps, "bar"), T=Q_(Ts, "degK"), fluid=FLUID_CO2, EOS=eos),
            disch=State(p=Q_(pd, "bar"), T=Q_(Td, "degK"), fluid=FLUID_CO2, EOS=eos),
            balance_line_flow_m=bal,
            seal_gas_flow_m=seal,
            **_B2B_SEC2_CASING,
        )
        for qm, rpm, ps, Ts, pd, Td, bal, seal in sec2_rows
    ]

    return dict(
        guarantee_point_sec1=guarantee_point_sec1,
        guarantee_point_sec2=guarantee_point_sec2,
        test_points_sec1=test_points_sec1,
        test_points_sec2=test_points_sec2,
        speed_operational=Q_(12152.45187, "RPM"),
    )


@pytest.fixture(scope="module")
def straight_through_inputs(eos):
    import ccp

    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return _straight_through_inputs(eos)


@pytest.fixture(scope="module")
def straight_through_comp(straight_through_inputs):
    return StraightThrough(**straight_through_inputs)


@pytest.fixture(scope="module")
def back_to_back_inputs(eos):
    import ccp

    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return _back_to_back_inputs(eos)


@pytest.fixture(scope="module")
def back_to_back_comp(back_to_back_inputs):
    return BackToBack(**back_to_back_inputs)


@pytest.mark.benchmark(group="compressor-point")
def bench_point_1sec(benchmark):
    run_perturbed(
        benchmark,
        lambda i: Point1Sec(
            flow_m=Q_(perturb(7.737, i, scale=1e-3), "kg/s"),
            speed=Q_(7894, "RPM"),
            suc=State(
                p=Q_(perturb(1.826, i, scale=1e-3), "bar"),
                T=Q_(296.7, "degK"),
                fluid=FLUID_ST_TEST_A,
            ),
            disch=State(p=Q_(6.142, "bar"), T=Q_(392.1, "degK"), fluid=FLUID_ST_TEST_A),
            balance_line_flow_m=Q_(0.1076, "kg/s"),
            seal_gas_flow_m=Q_(0.04982, "kg/s"),
            seal_gas_temperature=Q_(297.7, "degK"),
            **_ST_OIL_CASING,
        ),
        rounds=10,
    )


@pytest.mark.benchmark(group="compressor-point")
def bench_point_first_section(benchmark):
    run_perturbed(
        benchmark,
        lambda i: PointFirstSection(
            flow_m=Q_(perturb(4.325, i, scale=1e-3), "kg/s"),
            speed=Q_(9096, "RPM"),
            suc=State(
                p=Q_(perturb(5.182, i, scale=1e-3), "bar"),
                T=Q_(299.5, "degK"),
                fluid=FLUID_CO2,
            ),
            disch=State(p=Q_(14.95, "bar"), T=Q_(397.6, "degK"), fluid=FLUID_CO2),
            balance_line_flow_m=Q_(0.1625, "kg/s"),
            seal_gas_flow_m=Q_(0.0616, "kg/s"),
            seal_gas_temperature=299.7,
            first_section_discharge_flow_m=4.8059,
            div_wall_flow_m=None,
            end_seal_upstream_temperature=304.3,
            end_seal_upstream_pressure=Q_(14.59, "bar"),
            div_wall_upstream_temperature=362.5,
            div_wall_upstream_pressure=Q_(26.15, "bar"),
            **_B2B_SEC1_OIL_CASING,
        ),
        rounds=10,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="compressor-straight")
def bench_straight_through_init(benchmark, straight_through_inputs):
    base_speed = straight_through_inputs["speed_operational"].to("RPM").m
    run_perturbed(
        benchmark,
        lambda i: StraightThrough(
            guarantee_point=straight_through_inputs["guarantee_point"],
            test_points=straight_through_inputs["test_points"],
            speed_operational=Q_(perturb(base_speed, i, scale=1e-3), "RPM"),
        ),
        rounds=3,
    )


@pytest.mark.benchmark(group="compressor-straight")
def bench_straight_through_point(benchmark, straight_through_comp):
    run_perturbed(
        benchmark,
        lambda i: straight_through_comp.point(
            speed=straight_through_comp.speed,
            flow_m=Q_(perturb(142000.0, i, scale=2e-3), "kg/h"),
        ),
        rounds=15,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="compressor-straight")
def bench_straight_through_match_speed(benchmark, straight_through_comp):
    run_perturbed(
        benchmark,
        lambda _i: straight_through_comp.calculate_speed_to_match_discharge_pressure(),
        rounds=3,
    )


@pytest.mark.benchmark(group="compressor-straight")
def bench_straight_through_save_load(benchmark, straight_through_comp, tmp_path):
    path = tmp_path / "straight_through.toml"
    run_perturbed(
        benchmark,
        lambda _i: (straight_through_comp.save(path), StraightThrough.load(path))[1],
        rounds=3,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="compressor-back-to-back")
def bench_back_to_back_init(benchmark, back_to_back_inputs):
    base_speed = back_to_back_inputs["speed_operational"].to("RPM").m
    run_perturbed(
        benchmark,
        lambda i: BackToBack(
            guarantee_point_sec1=back_to_back_inputs["guarantee_point_sec1"],
            guarantee_point_sec2=back_to_back_inputs["guarantee_point_sec2"],
            test_points_sec1=back_to_back_inputs["test_points_sec1"],
            test_points_sec2=back_to_back_inputs["test_points_sec2"],
            speed_operational=Q_(perturb(base_speed, i, scale=1e-3), "RPM"),
        ),
        rounds=3,
    )


@pytest.mark.benchmark(group="compressor-back-to-back")
def bench_back_to_back_point_sec1(benchmark, back_to_back_comp):
    run_perturbed(
        benchmark,
        lambda i: back_to_back_comp.point_sec1(
            flow_m=Q_(perturb(115000.0, i, scale=2e-3), "kg/h"),
            speed=back_to_back_comp.speed_operational,
        ),
        rounds=15,
    )


@pytest.mark.benchmark(group="compressor-back-to-back")
def bench_back_to_back_point_sec2(benchmark, back_to_back_comp):
    run_perturbed(
        benchmark,
        lambda i: back_to_back_comp.point_sec2(
            flow_m=Q_(perturb(38.0, i, scale=2e-3), "kg/s"),
            speed=back_to_back_comp.speed_operational,
        ),
        rounds=15,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="compressor-back-to-back")
def bench_back_to_back_match_speed(benchmark, back_to_back_comp):
    run_perturbed(
        benchmark,
        lambda _i: back_to_back_comp.calculate_speed_to_match_discharge_pressure(),
        rounds=3,
    )
