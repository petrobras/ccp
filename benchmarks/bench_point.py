"""Benchmarks for ``ccp.Point``, ``ccp.Curve``, and ``ccp.roots``."""

from __future__ import annotations

import pickle

import numpy as np
import pytest

from benchmarks._helpers import FLUID_NG, perturb, run_perturbed, unit_frac
from ccp import Q_, Curve, Point, State
from ccp.roots import solve_monotone

POINT_KWARGS = dict(
    flow_v=Q_(6501.67, "m**3/h"),
    speed=Q_(11145, "RPM"),
    b=Q_(28.5, "mm"),
    D=Q_(365, "mm"),
)

POLYTROPIC_METHODS = [
    "schultz",
    "mallen_saville",
    "huntington",
    "sandberg_colby",
    "sandberg_colby_multistep",
]


@pytest.fixture(scope="module")
def ng_suc(eos):
    return State(p=Q_(3876, "kPa"), T=Q_(11, "degC"), fluid=FLUID_NG, EOS=eos)


@pytest.fixture(scope="module")
def ng_point(ng_suc):
    return Point(suc=ng_suc, head=Q_(80, "kJ/kg"), eff=0.8, **POINT_KWARGS)


@pytest.fixture(scope="module")
def converted_point(ng_point, eos):
    new_suc = State(
        p=Q_(10, "bar"), T=Q_(40, "degC"), fluid={"co2": 0.7, "n2": 0.3}, EOS=eos
    )
    return Point.convert_from(ng_point, suc=new_suc, find="speed")


@pytest.fixture(scope="module")
def curve_points(ng_suc):
    flows = np.linspace(5500.0, 8000.0, 6)
    heads = np.linspace(95.0, 68.0, 6)
    effs = [0.76, 0.80, 0.83, 0.84, 0.81, 0.75]
    return [
        Point(
            suc=ng_suc,
            flow_v=Q_(float(q), "m**3/h"),
            speed=Q_(11145, "RPM"),
            head=Q_(float(h), "kJ/kg"),
            eff=float(e),
            b=Q_(28.5, "mm"),
            D=Q_(365, "mm"),
        )
        for q, h, e in zip(flows, heads, effs)
    ]


@pytest.fixture(scope="module")
def sample_curve(curve_points):
    return Curve(curve_points)


@pytest.mark.benchmark(group="point-create")
def bench_point_suc_head_eff(benchmark, ng_suc):
    run_perturbed(
        benchmark,
        lambda i: Point(
            suc=ng_suc,
            head=Q_(perturb(80.0, i, scale=1e-3), "kJ/kg"),
            eff=perturb(0.8, i, scale=1e-4),
            **POINT_KWARGS,
        ),
        rounds=20,
    )


@pytest.mark.benchmark(group="point-create")
def bench_point_suc_disch(benchmark, ng_suc):
    run_perturbed(
        benchmark,
        lambda i: Point(
            suc=ng_suc,
            disch=State(
                p=Q_(perturb(90.0, i, scale=1e-3), "bar"),
                T=Q_(perturb(380.0, i, scale=1e-3), "K"),
                fluid=FLUID_NG,
            ),
            **POINT_KWARGS,
        ),
        rounds=20,
    )


@pytest.mark.benchmark(group="point-polytropic")
@pytest.mark.parametrize("method", POLYTROPIC_METHODS)
def bench_point_polytropic_method(benchmark, ng_suc, method):
    run_perturbed(
        benchmark,
        lambda i: Point(
            suc=ng_suc,
            disch=State(
                p=Q_(perturb(90.0, i, scale=1e-3), "bar"),
                T=Q_(perturb(380.0, i, scale=1e-3), "K"),
                fluid=FLUID_NG,
            ),
            polytropic_method=method,
            **POINT_KWARGS,
        ),
        rounds=15,
    )


@pytest.mark.benchmark(group="point-convert")
def bench_point_convert_find_speed(benchmark, ng_point):
    run_perturbed(
        benchmark,
        lambda i: Point.convert_from(
            ng_point,
            suc=State(
                p=Q_(perturb(10.0, i, scale=1e-3), "bar"),
                T=Q_(40, "degC"),
                fluid={"co2": 0.7, "n2": 0.3},
            ),
            find="speed",
        ),
        rounds=10,
    )


@pytest.mark.benchmark(group="point-convert")
def bench_point_convert_find_volume_ratio(benchmark, converted_point):
    run_perturbed(
        benchmark,
        lambda i: Point.convert_from(
            converted_point,
            suc=converted_point.suc,
            find="volume_ratio",
            speed=converted_point.speed * perturb(0.98, i, scale=1e-3),
        ),
        rounds=10,
    )


@pytest.mark.benchmark(group="curve")
def bench_curve_create(benchmark, curve_points):
    run_perturbed(benchmark, lambda _i: Curve(curve_points), rounds=30)


@pytest.mark.benchmark(group="curve")
def bench_curve_head_interpolated(benchmark, sample_curve):
    q_lo = sample_curve.points[0].flow_v.m
    q_hi = sample_curve.points[-1].flow_v.m
    run_perturbed(
        benchmark,
        lambda i: sample_curve.head_interpolated(unit_frac(i, q_lo, q_hi)),
        rounds=40,
    )


@pytest.mark.benchmark(group="curve")
def bench_curve_disch_T_interpolated(benchmark, sample_curve):
    q_lo = sample_curve.points[0].flow_v.m
    q_hi = sample_curve.points[-1].flow_v.m
    run_perturbed(
        benchmark,
        lambda i: sample_curve.disch.T_interpolated(unit_frac(i, q_lo, q_hi)),
        rounds=40,
    )


@pytest.mark.benchmark(group="curve")
def bench_curve_pickle_loads(benchmark, sample_curve):
    blob = pickle.dumps(sample_curve)
    run_perturbed(benchmark, lambda _i: pickle.loads(blob), rounds=30)


@pytest.mark.benchmark(group="curve")
def bench_curve_save_load_toml(benchmark, sample_curve, tmp_path):
    path = tmp_path / "curve.toml"
    run_perturbed(
        benchmark,
        lambda _i: (sample_curve.save(path), Curve.load(path))[1],
        rounds=10,
    )


@pytest.mark.benchmark(group="roots")
def bench_solve_monotone_near(benchmark):
    run_perturbed(
        benchmark,
        lambda i: solve_monotone(
            lambda x: x**3 - perturb(2.0, i, scale=5e-2), 1.25, 0.0, 10.0
        ),
        rounds=100,
    )


@pytest.mark.benchmark(group="roots")
def bench_solve_monotone_convex(benchmark):
    run_perturbed(
        benchmark,
        lambda i: solve_monotone(
            lambda x: x**8 - perturb(256.0, i, scale=5e-2), 1.0, 0.0, 100.0
        ),
        rounds=100,
    )
