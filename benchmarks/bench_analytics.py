"""Benchmarks for ``ccp.analytics`` (trends, reconciliation, and fleet)."""

from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
import pytest

from benchmarks._helpers import run_perturbed
from ccp.analytics import (
    Reconciliation,
    analyse_trends,
    change_points,
    theil_sen,
)
from ccp.analytics.fleet import Fleet, pymc_available, simulate_fleet


def _kpi_frame(days: int = 200, wash_day: int = 120, seed: int = 3) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    index = pd.date_range("2025-01-01", periods=days * 24, freq="1h")
    hours = np.arange(len(index), dtype=float)
    delta_eff = -0.5 * hours / 1000 + rng.normal(0, 0.3, len(index))
    wash = hours >= wash_day * 24
    delta_eff[wash] += 2.0 + 0.5 * wash_day * 24 / 1000
    return pd.DataFrame(
        {
            "delta_eff": delta_eff,
            "delta_head": rng.normal(0, 0.3, len(index)),
            "cluster": 0,
            "valid": True,
        },
        index=index,
    )


def _reconciliation_frame(n: int = 3000, seed: int = 1) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    index = pd.date_range("2025-01-01", periods=n, freq="1h")
    p_true = 10 + np.cumsum(rng.normal(0, 0.002, n))
    flow_a = 50 + rng.normal(0, 1, n)
    flow_b = 40 + rng.normal(0, 1, n)
    return pd.DataFrame(
        {
            "ps_A": p_true + rng.normal(0, 0.02, n),
            "ps_B": p_true + rng.normal(0, 0.02, n),
            "ps_C": p_true + rng.normal(0, 0.02, n),
            "flow_A": flow_a * (1 + rng.normal(0, 0.01, n)),
            "flow_B": flow_b * (1 + rng.normal(0, 0.01, n)),
            "flow_H": (flow_a + flow_b) * (1 + rng.normal(0, 0.01, n)),
        },
        index=index,
    )


def _reconciliation_model(**kwargs) -> Reconciliation:
    sigmas = {
        "ps_A": 0.02,
        "ps_B": 0.02,
        "ps_C": 0.02,
        "flow_A": "1%",
        "flow_B": "1%",
        "flow_H": "1%",
    }
    return Reconciliation(
        sigmas,
        redundancy={"ps": ["ps_A", "ps_B", "ps_C"]},
        balances=[{"flow_H": 1, "flow_A": -1, "flow_B": -1}],
        **kwargs,
    )


def _synthetic_posterior(
    fleet: Fleet, chains: int = 4, draws: int = 500, seed: int = 0
):
    import xarray as xr

    rng = np.random.default_rng(seed)
    n_u, n_t = len(fleet.units), fleet.n_bins
    shapes = {
        "mu": (3,),
        "tau_unit": (3,),
        "theta": (n_u, 3),
        "tau_install": (2,),
        "field_offset": (n_u, 2),
        "mu_rate": (2,),
        "tau_rate": (2,),
        "rate": (n_u, 2),
        "sigma_walk": (2,),
        "sigma_period": (2,),
        "health": (n_u, 2, n_t),
        "bias_T": (n_u,),
        "bias_pr": (n_u,),
        "bias_flow": (n_u,),
        "bias_driver": (n_u,),
        "tau_site": (2,),
        "sigma": (n_u, 3),
    }
    data = {}
    for name, shape in shapes.items():
        values = 0.01 * rng.normal(size=(chains, draws, *shape))
        if name.startswith(("tau", "sigma")):
            values = np.abs(values)
        if name == "health":
            values[..., 0] = 0.0
        dims = ["chain", "draw"] + [f"{name}_{k}" for k in range(len(shape))]
        data[name] = (dims, values)
    return xr.Dataset(data)


@pytest.fixture(scope="module")
def kpi_df():
    return _kpi_frame(days=200, wash_day=120)


@pytest.fixture(scope="module")
def recon_df_clean():
    return _reconciliation_frame(n=3000)


@pytest.fixture(scope="module")
def recon_df_faulty():
    df = _reconciliation_frame(n=3000)
    df["ps_B"] += 0.08
    df.iloc[100, df.columns.get_loc("ps_C")] += 0.5
    df.iloc[200:210, df.columns.get_loc("flow_B")] = np.nan
    return df


@pytest.fixture(scope="module")
def simulated_fleet_data():
    return simulate_fleet(n_units=5, n_sites=2, days=180, wash_day=100, seed=5)


@pytest.mark.benchmark(group="analytics-trends")
def bench_change_points_150(benchmark):
    rng = np.random.default_rng(0)
    y = np.r_[np.zeros(60), 1.5 * np.ones(40), 0.2 * np.ones(50)] + rng.normal(
        0, 0.5, 150
    )
    run_perturbed(benchmark, lambda _i: change_points(y), rounds=20)


@pytest.mark.benchmark(group="analytics-trends")
def bench_change_points_1000(benchmark):
    rng = np.random.default_rng(1)
    y = np.r_[np.zeros(300), 1.5 * np.ones(350), -0.5 * np.ones(350)] + rng.normal(
        0, 0.5, 1000
    )
    run_perturbed(benchmark, lambda _i: change_points(y), rounds=5)


@pytest.mark.benchmark(group="analytics-trends")
@pytest.mark.parametrize("n", [200, 1000], ids=["200pts", "1000pts"])
def bench_theil_sen(benchmark, n):
    rng = np.random.default_rng(2)
    t = np.arange(float(n))
    y = 0.05 * t + rng.normal(0, 1.0, n)
    run_perturbed(benchmark, lambda _i: theil_sen(t, y), rounds=20 if n <= 200 else 5)


@pytest.mark.benchmark(group="analytics-trends")
def bench_analyse_trends_200d(benchmark, kpi_df):
    run_perturbed(
        benchmark,
        lambda _i: analyse_trends(kpi_df, kpis=["delta_eff", "delta_head"]),
        rounds=5,
    )


@pytest.mark.benchmark(group="analytics-reconciliation")
def bench_reconciliation_clean_3000(benchmark, recon_df_clean):
    rec = _reconciliation_model(max_eliminations=0)
    run_perturbed(benchmark, lambda _i: rec.reconcile(recon_df_clean), rounds=10)


@pytest.mark.benchmark(group="analytics-reconciliation")
def bench_reconciliation_gross_errors_3000(benchmark, recon_df_faulty):
    rec = _reconciliation_model()
    run_perturbed(benchmark, lambda _i: rec.reconcile(recon_df_faulty), rounds=5)


@pytest.mark.benchmark(group="analytics-fleet")
def bench_fleet_simulate(benchmark):
    run_perturbed(
        benchmark,
        lambda i: simulate_fleet(n_units=5, n_sites=2, days=180, seed=i),
        rounds=10,
    )


@pytest.mark.benchmark(group="analytics-fleet")
def bench_fleet_from_observations(benchmark, simulated_fleet_data):
    field, shop, _ = simulated_fleet_data
    run_perturbed(
        benchmark,
        lambda _i: Fleet.from_observations(field, shop, rows_per_bin=5),
        rounds=10,
    )


@pytest.mark.benchmark(group="analytics-fleet")
def bench_fleet_diagnostics_and_summary(benchmark, simulated_fleet_data):
    pytest.importorskip("xarray")
    field, shop, _ = simulated_fleet_data
    fleet = Fleet.from_observations(field, shop, freq="7D")
    fleet._posterior = _synthetic_posterior(fleet, chains=4, draws=500)
    fleet._divergences = 0

    def run(_i):
        fleet.diagnostics(warn=False)
        fleet.summary()
        return fleet.time_to_threshold()

    run_perturbed(benchmark, run, rounds=5)


@pytest.mark.slow
@pytest.mark.bayes
@pytest.mark.skipif(not pymc_available(), reason="needs the bayes extra (PyMC)")
@pytest.mark.benchmark(group="analytics-fleet")
def bench_fleet_fit_pymc(benchmark):
    field, shop, _ = simulate_fleet(
        n_units=3, n_sites=2, days=180, wash_day=100, seed=7
    )

    def fit_once(i):
        fleet = Fleet.from_observations(field, shop, freq="7D")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            fleet.fit(draws=200, tune=300, chains=2, random_seed=3 + i)
        return fleet

    run_perturbed(benchmark, fit_once, rounds=2, warmup_rounds=0)
