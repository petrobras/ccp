"""Benchmarks for ``ccp.FlowOrifice`` and ``ccp.FlowCone``."""

from __future__ import annotations

import numpy as np
import pytest

import ccp
from benchmarks._helpers import perturb, run_perturbed
from ccp import Q_, State

METER_FLUID = {
    "R134A": 0.018,
    "R1234ZE": 31.254,
    "N2": 67.588,
    "o2": 1.14,
}


@pytest.fixture(scope="module")
def meter_upstream_state(eos):
    return State(p=Q_(10, "bar"), T=Q_(40, "degC"), fluid=METER_FLUID, EOS=eos)


@pytest.fixture(scope="module")
def meter_downstream_state(eos):
    return State(p=Q_(9.9, "bar"), T=Q_(40, "degC"), fluid=METER_FLUID, EOS=eos)


@pytest.mark.benchmark(group="flow-orifice")
@pytest.mark.parametrize("tappings", ["flange", "corner", "D D/2"])
def bench_flow_orifice_upstream(benchmark, meter_upstream_state, tappings):
    run_perturbed(
        benchmark,
        lambda i: ccp.FlowOrifice(
            meter_upstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            Q_(250, "mm"),
            Q_(170, "mm"),
            tappings=tappings,
        ),
        rounds=30,
    )


@pytest.mark.benchmark(group="flow-orifice")
def bench_flow_orifice_downstream(benchmark, meter_downstream_state):
    run_perturbed(
        benchmark,
        lambda i: ccp.FlowOrifice(
            meter_downstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            Q_(250, "mm"),
            Q_(170, "mm"),
            state_upstream=False,
        ),
        rounds=30,
    )


@pytest.mark.benchmark(group="flow-cone")
def bench_flow_cone_uncalibrated(benchmark, meter_upstream_state):
    run_perturbed(
        benchmark,
        lambda i: ccp.FlowCone(
            meter_upstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            D=Q_(250, "mm"),
            dc=Q_(180, "mm"),
        ),
        rounds=30,
    )


@pytest.mark.benchmark(group="flow-cone")
def bench_flow_cone_downstream(benchmark, meter_downstream_state):
    run_perturbed(
        benchmark,
        lambda i: ccp.FlowCone(
            meter_downstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            D=Q_(250, "mm"),
            dc=Q_(180, "mm"),
            state_upstream=False,
        ),
        rounds=30,
    )


@pytest.mark.benchmark(group="flow-cone")
def bench_flow_cone_calibrated_callable(benchmark, meter_upstream_state):
    def c_of_re(reynolds):
        return 0.80 + 0.01 * np.log10(reynolds / 1e6)

    run_perturbed(
        benchmark,
        lambda i: ccp.FlowCone(
            meter_upstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            D=Q_(250, "mm"),
            dc=Q_(180, "mm"),
            C=c_of_re,
        ),
        rounds=30,
    )


@pytest.mark.benchmark(group="flow-cone")
def bench_flow_cone_calibrated_table(benchmark, meter_upstream_state):
    cal_table = ([1e5, 1e6, 1e7], [0.80, 0.81, 0.83])
    run_perturbed(
        benchmark,
        lambda i: ccp.FlowCone(
            meter_upstream_state,
            Q_(perturb(0.1, i, scale=5e-2), "bar"),
            D=Q_(250, "mm"),
            dc=Q_(180, "mm"),
            C=cal_table,
        ),
        rounds=30,
    )
