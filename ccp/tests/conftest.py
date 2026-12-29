import os

# Avoid OpenBLAS/OMP thread oversubscription across pytest-xdist workers and
# small-matrix scikit-learn/PyMC operations.
for _var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_var, "1")

import pytest  # noqa: E402

import ccp  # noqa: E402

# Modules dominated by full compressor calculations (Impeller.convert_from,
# Evaluation, Streamlit AppTest) where single tests take minutes. They are
# auto-marked as "slow" so the development loop can skip them with:
#   uv run pytest ccp/tests -m "not slow"
SLOW_TEST_FILES = (
    "test_app.py",
    "test_compressor.py",
    "test_evaluation.py",
    "test_impeller.py",
)


def pytest_collection_modifyitems(items):
    for item in items:
        if item.path.name in SLOW_TEST_FILES:
            item.add_marker(pytest.mark.slow)


@pytest.fixture(scope="session", autouse=True)
def limit_blas_threads():
    """Keep BLAS single-threaded inside pytest workers to prevent contention."""
    try:
        from threadpoolctl import threadpool_limits
    except ImportError:
        yield
        return
    with threadpool_limits(limits=1, user_api="blas"):
        yield


@pytest.fixture(autouse=True)
def restore_global_config():
    """Restore global ccp.config settings after each test.

    Some tests set ccp.config.EOS or ccp.config.POLYTROPIC_METHOD; without a
    reset that leaks into every test that runs afterwards in the same process
    and shifts their results (e.g. the historical test_impeller failures when
    run in the same process as test_point).
    """
    eos = ccp.config.EOS
    polytropic_method = ccp.config.POLYTROPIC_METHOD
    parallel = ccp.config.PARALLEL
    pool_size = ccp.config.POOL_SIZE
    default_phase = ccp.config.DEFAULT_PHASE
    phase_check = ccp.config.PHASE_CHECK
    ambient_pressure = ccp.config.AMBIENT_PRESSURE
    yield
    ccp.config.AMBIENT_PRESSURE = ambient_pressure
    ccp.config.EOS = eos
    ccp.config.POLYTROPIC_METHOD = polytropic_method
    ccp.config.PARALLEL = parallel
    ccp.config.POOL_SIZE = pool_size
    ccp.config.DEFAULT_PHASE = default_phase
    ccp.config.PHASE_CHECK = phase_check
