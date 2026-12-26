"""Shared pytest configuration and fixtures for the ccp benchmark suite."""

from __future__ import annotations

import pytest

import ccp


def pytest_addoption(parser):
    default_eos = "REFPROP" if ccp.REFPROP_AVAILABLE else "HEOS"
    parser.addoption(
        "--eos",
        action="store",
        default=default_eos,
        choices=("REFPROP", "HEOS", "PR", "SRK"),
        help=(
            f"Default equation of state for ccp benchmarks (default: {default_eos})."
        ),
    )


@pytest.fixture(scope="session")
def eos(request) -> str:
    """Selected default EOS for the benchmark session."""
    selected = request.config.getoption("--eos")
    if selected == "REFPROP" and not ccp.REFPROP_AVAILABLE:
        pytest.skip("REFPROP is not available; re-run with --eos HEOS")

    original_eos = ccp.config.EOS
    original_parallel = ccp.config.PARALLEL
    ccp.config.EOS = selected
    try:
        yield selected
    finally:
        ccp.config.EOS = original_eos
        ccp.config.PARALLEL = original_parallel
        ccp.parallel.shutdown_pool()


@pytest.fixture(autouse=True)
def _benchmark_defaults(eos):
    """Keep every benchmark isolated on the session EOS and serial execution."""
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False
    yield
    ccp.config.EOS = eos
    ccp.config.PARALLEL = False


@pytest.fixture
def warm_pool(eos):
    """Enable multiprocessing and warm up ccp's shared worker pool."""
    ccp.config.EOS = eos
    ccp.config.PARALLEL = True
    ccp.parallel.warm_up()
    yield
    ccp.config.PARALLEL = False
