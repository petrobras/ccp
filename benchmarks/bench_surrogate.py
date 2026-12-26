"""Benchmarks for ``ccp.surrogate`` (GP surrogate map conversion)."""

from __future__ import annotations

import numpy as np
import pytest

import ccp
from benchmarks._helpers import perturb, run_perturbed
from ccp import Q_, Impeller, Point, State
from ccp.surrogate import _GPSurrogate

B = Q_(28.5, "mm")
D = Q_(365, "mm")
FLUID = dict(methane=0.85, ethane=0.07, propane=0.04, co2=0.02, n2=0.02)
SPEEDS_RPM = [9000, 10500, 12000]


def _build_map(suc, speeds_rpm=SPEEDS_RPM, phis=np.linspace(0.03, 0.09, 6)):
    points = []
    for speed_rpm in speeds_rpm:
        speed = Q_(speed_rpm, "RPM")
        u = (speed * D / 2).to("m/s")
        for phi in phis:
            psi = 1.2 - 4.0 * phi
            eff = 0.85 - 60.0 * (phi - 0.06) ** 2
            flow_v = (phi * np.pi * D**2 * u / 4).to("m**3/s")
            head = (psi * u**2 / 2).to("J/kg")
            points.append(
                Point(
                    suc=suc,
                    flow_v=flow_v,
                    speed=speed,
                    head=head,
                    eff=Q_(eff, "dimensionless"),
                    b=B,
                    D=D,
                )
            )
    return Impeller(points)


@pytest.fixture(scope="module")
def training_maps(eos):
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    sucs = [
        State(p=Q_(p, "bar"), T=Q_(310, "K"), fluid=FLUID, EOS=eos)
        for p in (15.0, 20.0, 25.0)
    ]
    return [_build_map(suc) for suc in sucs]


@pytest.fixture(scope="module")
def fitted_surrogate(training_maps):
    return _GPSurrogate.fit(training_maps)


@pytest.mark.benchmark(group="surrogate")
def bench_surrogate_fit(benchmark, training_maps):
    run_perturbed(benchmark, lambda _i: _GPSurrogate.fit(training_maps), rounds=5)


@pytest.mark.benchmark(group="surrogate")
def bench_surrogate_predict_100(benchmark, fitted_surrogate):
    phi_grid = np.linspace(0.03, 0.09, 100)
    mach_grid = np.full(100, 0.55)
    run_perturbed(
        benchmark,
        lambda i: fitted_surrogate._predict(
            phi_grid * perturb(1.0, i, scale=1e-3), mach_grid
        ),
        rounds=50,
    )


@pytest.mark.benchmark(group="surrogate")
def bench_surrogate_convert_points(benchmark, fitted_surrogate, eos):
    speeds = [Q_(rpm, "RPM") for rpm in SPEEDS_RPM]
    run_perturbed(
        benchmark,
        lambda i: fitted_surrogate.convert(
            State(
                p=Q_(perturb(20.0, i, scale=2e-3), "bar"),
                T=Q_(310, "K"),
                fluid=FLUID,
                EOS=eos,
            ),
            speeds,
            n_points=10,
        ),
        rounds=3,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="surrogate")
def bench_impeller_convert_gp_surrogate(benchmark, training_maps, eos):
    run_perturbed(
        benchmark,
        lambda i: Impeller.convert_from(
            training_maps,
            suc=State(
                p=Q_(perturb(20.0, i, scale=2e-3), "bar"),
                T=Q_(310, "K"),
                fluid=FLUID,
                EOS=eos,
            ),
            method="gp_surrogate",
        ),
        rounds=3,
    )
