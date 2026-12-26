"""Shared constants and perturbation helpers for the ccp benchmark suite."""

from __future__ import annotations

import itertools
from pathlib import Path

import ccp
from ccp import Q_, Impeller, State

DATA_DIR = Path(ccp.__file__).parent / "tests" / "data"

FLUID_CO2_N2 = {"CarbonDioxide": 0.8, "Nitrogen": 0.2}

FLUID_NG = dict(
    n2=0.4,
    co2=0.22,
    methane=92.11,
    ethane=4.94,
    propane=1.71,
    ibutane=0.24,
    butane=0.3,
    ipentane=0.04,
    pentane=0.03,
    hexane=0.01,
)

# Golden-ratio conjugate: produces a bounded, non-repeating quasi-uniform sequence
# in (0, 1) so consecutive calls always receive distinct inputs (defeating
# REFPROP's single-entry last-flash cache) without ever drifting out of range.
_PHI = 0.6180339887498949


def unit_frac(i: int, lo: float = 0.0, hi: float = 1.0) -> float:
    """Deterministic quasi-uniform value in ``(lo, hi)`` that never repeats."""
    frac = ((i + 1) * _PHI) % 1.0
    return lo + (hi - lo) * frac


def perturb(value: float, i: int, scale: float = 5e-3) -> float:
    """Return ``value`` perturbed deterministically within ``±scale``.

    Every index ``i`` produces a distinct value so REFPROP's single-entry flash
    cache does not under-report flash costs, while staying bounded within
    ``value * (1 ± scale)`` for arbitrarily many benchmark rounds.
    """
    offset = 2.0 * unit_frac(i) - 1.0
    return value * (1.0 + scale * offset)


def run_perturbed(
    benchmark,
    fn,
    *,
    rounds: int = 20,
    warmup_rounds: int = 1,
    iterations: int = 1,
    setup_fn=None,
    eos: str | None = None,
):
    """Run ``fn(i)`` under ``benchmark.pedantic`` with a fresh index per round.

    Parameters
    ----------
    benchmark : pytest_benchmark.fixture.BenchmarkFixture
        Active pytest-benchmark fixture.
    fn : callable
        Target callable receiving the round index ``i`` (or ``(i, extra)`` when
        ``setup_fn`` is provided).
    rounds : int, optional
        Number of timed rounds. Default is 20.
    warmup_rounds : int, optional
        Number of untimed warmup rounds before timing. Default is 1.
    iterations : int, optional
        Iterations per round. Keep at 1 whenever REFPROP flash caching applies.
    setup_fn : callable, optional
        Optional ``setup_fn(i)`` run outside timing before each round; its
        return value is passed as the second argument to ``fn(i, extra)``.
    eos : str, optional
        EOS label recorded in ``benchmark.extra_info`` (defaults to
        ``ccp.config.EOS``).
    """
    benchmark.extra_info["eos"] = eos if eos is not None else ccp.config.EOS
    benchmark.extra_info["parallel"] = bool(ccp.config.PARALLEL)

    counter = itertools.count()

    if setup_fn is None:

        def setup():
            return (next(counter),), {}
    else:

        def setup():
            i = next(counter)
            return (i, setup_fn(i)), {}

    return benchmark.pedantic(
        fn,
        setup=setup,
        rounds=rounds,
        iterations=iterations,
        warmup_rounds=warmup_rounds,
    )


def load_normal_impeller(
    p_kpa: float = 3876.0,
    T_degC: float = 11.0,
    number_of_points: int = 6,
) -> Impeller:
    """Load the 3-speed ``normal`` Engauge CSV impeller from ``ccp/tests/data``."""
    suc = State(p=Q_(p_kpa, "kPa"), T=Q_(T_degC, "degC"), fluid=FLUID_NG)
    return Impeller.load_from_engauge_csv(
        suc=suc,
        curve_name="normal",
        curve_path=DATA_DIR,
        b=Q_(10.6, "mm"),
        D=Q_(390, "mm"),
        number_of_points=number_of_points,
        flow_units="kg/hr",
        head_units="kJ/kg",
    )
