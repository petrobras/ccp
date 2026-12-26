"""Benchmarks for ``ccp.State`` and water saturation calculations."""

from __future__ import annotations

import pytest

import ccp
from benchmarks._helpers import FLUID_CO2_N2, FLUID_NG, perturb, run_perturbed
from ccp import Q_, State

FLUIDS = [
    pytest.param(FLUID_CO2_N2, id="2-comp-CO2-N2"),
    pytest.param(FLUID_NG, id="10-comp-NG"),
]

EOS_MODELS = (["REFPROP"] if ccp.REFPROP_AVAILABLE else []) + [
    "HEOS",
    "PR",
    "SRK",
    "ideal",
    "ideal:k=1.4",
]

DRY_NG = {
    "Methane": 0.85,
    "Ethane": 0.08,
    "Propane": 0.04,
    "n-Butane": 0.02,
    "Nitrogen": 0.01,
}


@pytest.mark.benchmark(group="state-create")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_create_pT(benchmark, fluid):
    run_perturbed(
        benchmark,
        lambda i: State(
            p=perturb(3876e3, i, scale=1e-3),
            T=perturb(284.15, i, scale=1e-3),
            fluid=fluid,
        ),
        rounds=20,
    )


@pytest.mark.benchmark(group="state-create-eos")
@pytest.mark.filterwarnings("ignore::ccp.state.IdealGasWarning")
@pytest.mark.parametrize("model", EOS_MODELS)
def bench_state_create_eos_ng(benchmark, model):
    run_perturbed(
        benchmark,
        lambda i: State(
            p=perturb(3876e3, i, scale=1e-3),
            T=perturb(284.15, i, scale=1e-3),
            fluid=FLUID_NG,
            EOS=model,
        ),
        rounds=20,
        eos=model,
    )


@pytest.mark.benchmark(group="state-update")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_update_pT(benchmark, fluid):
    state = State(p=3876e3, T=284.15, fluid=fluid)
    p0, T0 = state.p().m, state.T().m
    run_perturbed(
        benchmark,
        lambda i: state.update(
            p=perturb(p0, i, scale=1e-3), T=perturb(T0, i, scale=1e-3)
        ),
        rounds=40,
    )


@pytest.mark.benchmark(group="state-update")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_update_ph_equilibrium(benchmark, fluid):
    state = State(p=3876e3, T=284.15, fluid=fluid)
    p0, h0 = state.p().m, state.h().m
    run_perturbed(
        benchmark,
        lambda i: state.update(
            p=perturb(p0, i, scale=1e-3), h=perturb(h0, i, scale=1e-4)
        ),
        rounds=40,
    )


@pytest.mark.benchmark(group="state-update")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_update_ph_single_phase(benchmark, fluid):
    state = State(p=3876e3, T=284.15, fluid=fluid)
    p0, h0 = state.p().m, state.h().m
    with State.single_phase_solver():
        run_perturbed(
            benchmark,
            lambda i: state.update(
                p=perturb(p0, i, scale=1e-3), h=perturb(h0, i, scale=1e-4)
            ),
            rounds=40,
        )


@pytest.mark.benchmark(group="state-update")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_update_ps_single_phase(benchmark, fluid):
    state = State(p=3876e3, T=284.15, fluid=fluid)
    p0, s0 = state.p().m, state.s().m
    with State.single_phase_solver():
        run_perturbed(
            benchmark,
            lambda i: state.update(
                p=perturb(p0, i, scale=1e-3), s=perturb(s0, i, scale=1e-4)
            ),
            rounds=40,
        )


@pytest.mark.benchmark(group="state-update")
@pytest.mark.parametrize("fluid", FLUIDS)
def bench_state_update_rhoT(benchmark, fluid):
    state = State(p=3876e3, T=284.15, fluid=fluid)
    rho0, T0 = state.rho().m, state.T().m
    run_perturbed(
        benchmark,
        lambda i: state.update(
            rho=perturb(rho0, i, scale=1e-3), T=perturb(T0, i, scale=1e-3)
        ),
        rounds=40,
    )


@pytest.mark.benchmark(group="state-update-eos")
@pytest.mark.filterwarnings("ignore::ccp.state.IdealGasWarning")
@pytest.mark.parametrize("model", EOS_MODELS)
def bench_state_update_pT_eos_ng(benchmark, model):
    state = State(p=3876e3, T=284.15, fluid=FLUID_NG, EOS=model)
    p0, T0 = state.p().m, state.T().m
    run_perturbed(
        benchmark,
        lambda i: state.update(
            p=perturb(p0, i, scale=1e-3), T=perturb(T0, i, scale=1e-3)
        ),
        rounds=40,
        eos=model,
    )


@pytest.mark.benchmark(group="state-water-saturation")
@pytest.mark.parametrize("p_bar", [1.42, 50.0], ids=["1.42bar", "50bar"])
def bench_saturate_with_water(benchmark, p_bar, eos):
    run_perturbed(
        benchmark,
        lambda i: ccp.saturate_with_water(
            DRY_NG,
            T=perturb(309.15, i, scale=2e-3),
            p=Q_(perturb(p_bar, i, scale=2e-3), "bar"),
            EOS=eos,
        ),
        rounds=10,
    )


@pytest.mark.benchmark(group="state-water-saturation")
def bench_state_water_saturated(benchmark, eos):
    run_perturbed(
        benchmark,
        lambda i: State.water_saturated(
            fluid=DRY_NG,
            T=Q_(perturb(36.0, i, scale=2e-3), "degC"),
            p=Q_(perturb(50.0, i, scale=2e-3), "bar"),
            EOS=eos,
        ),
        rounds=10,
    )
