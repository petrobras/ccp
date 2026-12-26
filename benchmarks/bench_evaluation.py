"""Benchmarks for ``ccp.Evaluation`` and ``ccp.data_io.processing``."""

from __future__ import annotations

import pandas as pd
import pytest

import ccp
from benchmarks._helpers import DATA_DIR, run_perturbed
from ccp import Q_
from ccp.data_io.processing import filter_data, fluctuation_data

FLUID_A = {
    "methane": 58.976,
    "ethane": 3.099,
    "propane": 0.6,
    "n-butane": 0.08,
    "i-butane": 0.05,
    "n-pentane": 0.01,
    "i-pentane": 0.01,
    "n2": 0.55,
    "h2s": 0.02,
    "co2": 36.605,
}

OPERATION_FLUID = {
    "methane": 44.04,
    "ethane": 3.18,
    "propane": 0.66,
    "n-butane": 0.15,
    "i-butane": 0.05,
    "n-pentane": 0.03,
    "i-pentane": 0.02,
    "n2": 0.25,
    "h2s": 0.06,
    "co2": 51.55,
}

DATA_UNITS = {
    "ps": "bar",
    "Ts": "degC",
    "pd": "bar",
    "Td": "degC",
    "flow_v": "m³/s",
    "speed": "RPM",
}

DELTA_P_DATA_UNITS = {
    "ps": "bar",
    "Ts": "degC",
    "pd": "bar",
    "Td": "degC",
    "delta_p": "mmH2O",
    "p_downstream": "bar",
    "speed": "RPM",
}

DELTA_P_DATA_TYPE = {
    "ps": "pressure",
    "Ts": "temperature",
    "pd": "pressure",
    "Td": "temperature",
    "speed": "speed",
    "delta_p": "delta_p",
}


def _load_eval_impeller(eos: str, **kwargs):
    suc_a = ccp.State(p=Q_(4, "bar"), T=Q_(40, "degC"), fluid=FLUID_A, EOS=eos)
    return ccp.Impeller.load_from_engauge_csv(
        suc=suc_a,
        curve_name="eval-lp-sec1-caso-a",
        curve_path=DATA_DIR,
        flow_units="m³/h",
        head_units="kJ/kg",
        **kwargs,
    )


@pytest.fixture(scope="module")
def df_direct():
    return pd.read_parquet(DATA_DIR / "data.parquet")


@pytest.fixture(scope="module")
def df_delta_p():
    return pd.read_parquet(DATA_DIR / "data_delta_p.parquet")


@pytest.fixture(scope="module")
def eval_imp_n4(eos):
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return _load_eval_impeller(eos, number_of_points=4)


@pytest.fixture(scope="module")
def eval_imp(eos):
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return _load_eval_impeller(eos)


@pytest.fixture(scope="module")
def direct_evaluation(df_direct, eval_imp_n4, eos):
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return ccp.Evaluation(
        data=df_direct,
        operation_fluid=OPERATION_FLUID,
        data_units=DATA_UNITS,
        impellers=[eval_imp_n4],
        n_clusters=2,
    )


@pytest.fixture(scope="module")
def delta_p_evaluation(df_delta_p, eval_imp, eos):
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    return ccp.Evaluation(
        data=df_delta_p,
        operation_fluid=OPERATION_FLUID,
        data_units=DELTA_P_DATA_UNITS,
        impellers=[eval_imp],
        D=Q_(0.590550, "m"),
        d=Q_(0.366130, "m"),
        tappings="flange",
        n_clusters=2,
        calculate_points=False,
    )


@pytest.mark.benchmark(group="evaluation-processing")
def bench_fluctuation_data_5780_rows(benchmark, df_delta_p):
    run_perturbed(
        benchmark, lambda _i: fluctuation_data(df_delta_p, window=3), rounds=30
    )


@pytest.mark.benchmark(group="evaluation-processing")
def bench_filter_data_5780_rows(benchmark, df_delta_p):
    run_perturbed(
        benchmark,
        lambda _i: filter_data(df_delta_p, window=3, data_type=DELTA_P_DATA_TYPE),
        rounds=20,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="evaluation-init")
def bench_evaluation_init_serial(benchmark, df_direct, eval_imp_n4):
    run_perturbed(
        benchmark,
        lambda _i: ccp.Evaluation(
            data=df_direct,
            operation_fluid=OPERATION_FLUID,
            data_units=DATA_UNITS,
            impellers=[eval_imp_n4],
            n_clusters=2,
        ),
        rounds=3,
    )


@pytest.mark.slow
@pytest.mark.parallel
@pytest.mark.benchmark(group="evaluation-init")
def bench_evaluation_init_parallel(benchmark, df_direct, eval_imp_n4, warm_pool):
    run_perturbed(
        benchmark,
        lambda _i: ccp.Evaluation(
            data=df_direct,
            operation_fluid=OPERATION_FLUID,
            data_units=DATA_UNITS,
            impellers=[eval_imp_n4],
            n_clusters=2,
        ),
        rounds=3,
    )


@pytest.mark.benchmark(group="evaluation-points")
def bench_evaluation_calculate_points_direct_serial(
    benchmark, direct_evaluation, df_direct
):
    run_perturbed(
        benchmark,
        lambda _i: direct_evaluation.calculate_points(df_direct),
        rounds=5,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="evaluation-points")
def bench_evaluation_calculate_points_delta_p_serial(
    benchmark, delta_p_evaluation, df_delta_p
):
    subset = df_delta_p[:400]
    run_perturbed(
        benchmark,
        lambda _i: delta_p_evaluation.calculate_points(subset),
        rounds=3,
    )


@pytest.mark.slow
@pytest.mark.parallel
@pytest.mark.benchmark(group="evaluation-points")
def bench_evaluation_calculate_points_delta_p_parallel(
    benchmark, delta_p_evaluation, df_delta_p, warm_pool
):
    subset = df_delta_p[:400]
    run_perturbed(
        benchmark,
        lambda _i: delta_p_evaluation.calculate_points(subset),
        rounds=3,
    )


@pytest.mark.benchmark(group="evaluation-io")
def bench_evaluation_save_load(benchmark, direct_evaluation, tmp_path):
    path = tmp_path / "evaluation.ccp_eval"
    run_perturbed(
        benchmark,
        lambda _i: (direct_evaluation.save(path), ccp.Evaluation.load(path))[1],
        rounds=5,
    )
