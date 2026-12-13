"""
ccp is a python library for calculation of centrifugal compressor performance.
It is based on the book of {cite}`ludtke2004process` and uses
[CoolProp](http://www.coolprop.org/) :cite:`coolprop` and
[REFPROP](https://www.nist.gov/srd/refprop) :cite:`refprop`
for the gas properties calculations.

```{code-block} python
import ccp

# ccp uses pint to handle units. Q_ is a pint quantity.
# If a pint quantity is not provided, SI units are assumed.
Q_ = ccp.Q_
ps = Q_(3, 'bar')
Ts = 300

# Define the fluid as a dictionary:
fluid = {
    "CarbonDioxide": 0.8,
    "Nitrogen": 0.2,
}

# Define suction and discharge states:

suc0 = ccp.State(fluid=fluid, p=ps, T=Ts)
disch0 = ccp.State(fluid=fluid, p=Q_(7.255, 'bar'), T=391.1)
disch1 = ccp.State(fluid=fluid, p=Q_(6.754, 'bar'), T=382.1)

# Create performance point(s):

point0 = ccp.Point(
    suc=suc0,
    disch=disch0,
    speed=Q_(7941, 'RPM'),
    flow_m=Q_(34203.6, 'kg/hr'),
    b=0.0285,
    D=0.365,
)
point1 = ccp.Point(
    suc=suc0,
    disch=disch1,
    speed=Q_(7941, 'RPM'),
    flow_m=Q_(36204.8, 'kg/hr'),
    b=0.0285,
    D=0.365,
)

# Create an impeller with those points:

imp = ccp.Impeller([point0, point1])

# Get results from the Impeller with methods such as
imp.head_plot()
imp.disch.T_plot()
```
"""


###############################################################################
# set refprop path in the beginning to avoid strange behavior
###############################################################################

import ctypes as _ctypes
import os as _os
import sys as _sys
import warnings as _warnings
from pathlib import Path as _Path

import CoolProp.CoolProp as _CP
from ctREFPROP.ctREFPROP import REFPROPFunctionLibrary as _REFPROPFunctionLibrary
from ctREFPROP.ctREFPROP import REFPROPInstance as _REFPROPInstance

# import ccp.config as _config
from . import config as _config
# use _ to avoid polluting the namespace when importing

try:
    _path = _Path(_os.environ["RPPREFIX"])
    # _path = _Path("/home/raphael/REFPROP-cmåke/build")
except KeyError:
    if _os.path.exists("C:\\Users\\Public\\REFPROP"):
        _os.environ["RPprefix"] = "C:\\Users\\Public\\REFPROP"
        _path = _Path(_os.environ["RPPREFIX"])
    else:
        _path = _Path.cwd()

# Check if path contains non-ASCII characters
try:
    unicode_error = False
    str(_path).encode("ascii")
    # Path is ASCII-safe, proceed normally
except UnicodeEncodeError:
    unicode_error = True
    _warnings.warn(
        f"Unable to set REFPROP path due to non-ASCII characters in path: {_path}\n"
        f"CoolProp does not support non-ASCII characters in paths. "
        f"Consider renaming the directory or using an ASCII-only path.\n"
        f"Proceeding without setting REFPROP path."
    )

if not unicode_error:
    _CP.set_config_string(_CP.ALTERNATIVE_REFPROP_PATH, str(_path))

if _sys.platform == "darwin":
    _shared_library = "librefprop.dylib"
elif _os.name == "posix":
    _shared_library = "librefprop.so"
else:
    _shared_library = "REFPRP64.DLL"

_library_path = _path / _shared_library

try:
    if _library_path.is_file():
        # Load with ctypes.PyDLL, which keeps the GIL held for the duration of
        # every call. The REFPROP Fortran library has process-global state
        # (mixture setup, Fortran I/O units) and must never be entered by two
        # threads at once; holding the GIL serializes direct _RP calls against
        # each other, against CoolProp's REFPROP backend (which also holds the
        # GIL), and against os.fork() in multiprocessing. PyDLL uses the cdecl
        # convention, which on 64-bit Windows is identical to stdcall
        # (REFPROP is only used 64-bit: REFPRP64.DLL).
        _RP = _REFPROPInstance(_ctypes.PyDLL(str(_library_path)))
    else:
        _RP = _REFPROPFunctionLibrary(_path)
    _RP.SETPATHdll(str(_path))
except TypeError:
    _RP = _REFPROPFunctionLibrary

# Auto-switch to HEOS if REFPROP is not available

REFPROP_AVAILABLE = _library_path.is_file()

if not REFPROP_AVAILABLE:
    _warnings.warn(
        f"{_library_path}.\nREFPROP not configured. "
        f"Automatically switching to EOS='HEOS' (CoolProp backend)."
    )
    _config.EOS = "HEOS"

__version__ = "0.5.3"

with _warnings.catch_warnings():
    if unicode_error:
        _warnings.filterwarnings("ignore", category=Warning)
        __version__full = (
            f"ccp: {__version__} | "
            + f"CP : {_CP.get_global_param_string('version')} | "
            + f"REFPROP : not available"
        )
    else:
        __version__full = (
            f"ccp: {__version__} | "
            + f"CP : {_CP.get_global_param_string('version')} | "
            + f"REFPROP : {_CP.get_global_param_string('REFPROP_version')}"
        )

###############################################################################
# pint
###############################################################################
import pint as _pint

_new_units = _Path(__file__).parent / "config/new_units.txt"
ureg = _pint.get_application_registry()
if isinstance(ureg.get(), _pint.registry.LazyRegistry):
    ureg = _pint.UnitRegistry()
    ureg.load_definitions(str(_new_units))
    # set ureg to make pickle possible
    _pint.set_application_registry(ureg)

Q_ = ureg.Quantity
_warnings.filterwarnings("ignore", message="The unit of the quantity is stripped")

###############################################################################
# plotly theme
###############################################################################

from plotly import io as _pio
import ccp.plotly_theme

_pio.templates.default = "ccp"

###############################################################################
# imports
###############################################################################

from . import units
from .config.units import ambient_pressure, set_ambient_pressure
from .config.fluids import fluid_list
from .state import State, saturate_with_water
from .point import Point
from .curve import Curve
from .impeller import Impeller, impeller_example
from .fo import FlowOrifice
from .fc import FlowCone
from .similarity import check_similarity
from .evaluation import Evaluation
from .drivers import Driver, InductionMotor
from . import analytics
from .analytics import Reconciliation
from .analytics.fleet import Fleet, FleetPriors, FleetUnit

__all__ = [
    "State",
    "saturate_with_water",
    "Point",
    "Curve",
    "Impeller",
    "FlowOrifice",
    "FlowCone",
    "fluid_list",
    "check_similarity",
    "impeller_example",
    "Evaluation",
    "Driver",
    "InductionMotor",
    "ambient_pressure",
    "set_ambient_pressure",
    "units",
    "analytics",
    "Reconciliation",
    "Fleet",
    "FleetPriors",
    "FleetUnit",
]
