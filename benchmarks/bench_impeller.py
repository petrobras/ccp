"""Benchmarks for ``ccp.Impeller`` (loading, conversion, queries, I/O, parallel)."""

from __future__ import annotations

import pickle

import numpy as np
import pytest

from benchmarks._helpers import (
    load_normal_impeller,
    perturb,
    run_perturbed,
    unit_frac,
)
from ccp import Q_, Impeller, State


@pytest.fixture(scope="module")
def normal_impeller(eos):
    import ccp

    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return load_normal_impeller()


@pytest.mark.benchmark(group="impeller-load")
def bench_impeller_load_engauge_serial(benchmark):
    run_perturbed(
        benchmark,
        lambda i: load_normal_impeller(p_kpa=perturb(3876.0, i, scale=1e-3)),
        rounds=3,
    )


@pytest.mark.parallel
@pytest.mark.benchmark(group="impeller-load")
def bench_impeller_load_engauge_parallel(benchmark, warm_pool):
    run_perturbed(
        benchmark,
        lambda i: load_normal_impeller(p_kpa=perturb(3876.0, i, scale=1e-3)),
        rounds=3,
    )


@pytest.mark.benchmark(group="impeller-load")
def bench_impeller_reconstruct(benchmark, normal_impeller):
    run_perturbed(benchmark, lambda _i: Impeller(normal_impeller.points), rounds=10)


@pytest.mark.benchmark(group="impeller-convert")
def bench_impeller_convert_find_speed_serial(benchmark, normal_impeller):
    run_perturbed(
        benchmark,
        lambda i: Impeller.convert_from(
            normal_impeller,
            suc=State(
                p=Q_(perturb(10.0, i, scale=1e-3), "bar"),
                T=Q_(40, "degC"),
                fluid={"co2": 0.7, "n2": 0.3},
            ),
            find="speed",
        ),
        rounds=3,
    )


@pytest.mark.benchmark(group="impeller-convert")
def bench_impeller_convert_same_speed_serial(benchmark, normal_impeller):
    run_perturbed(
        benchmark,
        lambda i: Impeller.convert_from(
            normal_impeller,
            suc=State(
                p=Q_(perturb(10.0, i, scale=1e-3), "bar"),
                T=Q_(40, "degC"),
                fluid={"co2": 0.7, "n2": 0.3},
            ),
            speed="same",
        ),
        rounds=3,
    )


@pytest.mark.parallel
@pytest.mark.benchmark(group="impeller-convert")
def bench_impeller_convert_same_speed_parallel(benchmark, normal_impeller, warm_pool):
    run_perturbed(
        benchmark,
        lambda i: Impeller.convert_from(
            normal_impeller,
            suc=State(
                p=Q_(perturb(10.0, i, scale=1e-3), "bar"),
                T=Q_(40, "degC"),
                fluid={"co2": 0.7, "n2": 0.3},
            ),
            speed="same",
        ),
        rounds=3,
    )


@pytest.mark.benchmark(group="impeller-query")
def bench_impeller_point_new_speed(benchmark, normal_impeller):
    speeds = np.array([c.speed.m for c in normal_impeller.curves])
    # Mid-curve flow inside the common interpolation span of curves[0] and curves[1]
    q_lo = max(c.points[0].flow_v.m for c in normal_impeller.curves[:2])
    q_hi = min(c.points[-1].flow_v.m for c in normal_impeller.curves[:2])
    flow_v = Q_(0.5 * (q_lo + q_hi), "m**3/s")

    def clear_cache(_i):
        normal_impeller.__dict__.get("_curve_cache", {}).clear()

    run_perturbed(
        benchmark,
        lambda i, _cleared: normal_impeller.point(
            flow_v=flow_v,
            speed=Q_(unit_frac(i, speeds[0], speeds[1]), "rad/s"),
        ),
        rounds=15,
        setup_fn=clear_cache,
    )


@pytest.mark.benchmark(group="impeller-query")
def bench_impeller_point_cached_speed(benchmark, normal_impeller):
    speeds = np.array([c.speed.m for c in normal_impeller.curves])
    fixed_speed = Q_(float(speeds[0] + 0.5 * (speeds[1] - speeds[0])), "rad/s")
    q_lo = max(c.points[0].flow_v.m for c in normal_impeller.curves[:2])
    q_hi = min(c.points[-1].flow_v.m for c in normal_impeller.curves[:2])
    base_flow = Q_(0.5 * (q_lo + q_hi), "m**3/s")
    # Prime the curve cache before timing
    normal_impeller.point(flow_v=base_flow, speed=fixed_speed)

    run_perturbed(
        benchmark,
        lambda i: normal_impeller.point(
            flow_v=base_flow * perturb(1.0, i, scale=1e-3),
            speed=fixed_speed,
        ),
        rounds=20,
    )


@pytest.mark.benchmark(group="impeller-query")
def bench_impeller_curve_between(benchmark, normal_impeller):
    speeds = np.array([c.speed.m for c in normal_impeller.curves])

    def clear_cache(_i):
        normal_impeller.__dict__.get("_curve_cache", {}).clear()

    run_perturbed(
        benchmark,
        lambda i, _cleared: normal_impeller.curve(
            Q_(unit_frac(i, speeds[0], speeds[1]), "rad/s")
        ),
        rounds=10,
        setup_fn=clear_cache,
    )


@pytest.mark.benchmark(group="impeller-query")
def bench_impeller_curve_extrapolated(benchmark, normal_impeller):
    max_speed = max(c.speed.m for c in normal_impeller.curves)

    def clear_cache(_i):
        normal_impeller.__dict__.get("_curve_cache", {}).clear()

    run_perturbed(
        benchmark,
        lambda i, _cleared: normal_impeller.curve(
            Q_(max_speed * unit_frac(i, 1.03, 1.08), "rad/s")
        ),
        rounds=5,
        setup_fn=clear_cache,
    )


@pytest.mark.benchmark(group="impeller-io")
def bench_impeller_pickle_loads(benchmark, normal_impeller):
    blob = pickle.dumps(normal_impeller)
    run_perturbed(benchmark, lambda _i: pickle.loads(blob), rounds=15)


@pytest.mark.benchmark(group="impeller-io")
def bench_impeller_save_toml(benchmark, normal_impeller, tmp_path):
    path = tmp_path / "impeller.toml"
    run_perturbed(benchmark, lambda _i: normal_impeller.save(path), rounds=5)


@pytest.mark.benchmark(group="impeller-io")
def bench_impeller_load_toml(benchmark, normal_impeller, tmp_path):
    path = tmp_path / "impeller.toml"
    normal_impeller.save(path)
    run_perturbed(benchmark, lambda _i: Impeller.load(path), rounds=5)
