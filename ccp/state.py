import math
import threading
from contextlib import contextmanager
from copy import copy
from functools import lru_cache
from itertools import combinations
from multiprocessing import parent_process
from warnings import warn

import CoolProp.CoolProp as CP
import numpy as np
from plotly import graph_objects as go
from scipy.optimize import newton

import ccp.config

from . import _RP, Q_
from .config.fluids import get_name, normalize_mix
from .config.units import check_units
from .roots import solve_monotone


_DEFAULT_PHASE_CACHE = {}
_DEFAULT_PHASE_CACHE_MAX = 4096


class State(CP.AbstractState):
    """A thermodynamic state.

    This class is inherited from CP.AbstractState.
    Some extra functionality has been added.

    Creates a state from fluid composition and two properties.
    Properties can be floats (SI units are considered) or pint quantities.

    Parameters
    ----------
    p : float, pint.Quantity
        Absolute pressure. Quantities in gauge units (e.g. barg) are converted
        with the ambient pressure (see ccp.ambient_pressure).
    T : float, pint.Quantity
        Temperature
    h : float, pint.Quantity
        Enthalpy
    s : float, pint.Quantity
        Entropy
    rho : float, pint.Quantity
        Specific mass
    fluid : dict
        Dictionary with constituent and composition (mole fraction).
        (e.g.: fluid={'Oxygen': 0.2096, 'Nitrogen': 0.7812, 'Argon': 0.0092})
    EOS : str, optional
        String with REFPROP, HEOS, PR, SRK, ideal or ideal:k=<k>.
        Default is set in ccp.config.EOS
    phase : str, None or False, optional
        String with phase information.
        Options are:
        - "liquid"
        - "gas"
        - "two_phase"
        - "supercritical_liquid"
        - "supercritical_gas"
        - "supercritical"
        Default is None: the first flash lets REFPROP/CoolProp determine the
        phase (a stability analysis that dominates the flash cost) and, when
        ``ccp.config.DEFAULT_PHASE`` is set (default "gas"), that phase is
        imposed for the later (p, T), (rho, T) and (rho, s) flashes if imposing
        it reproduces the resolved density. States derived from this one by
        the point solvers (discharge, isentropic and dummy states) inherit the
        imposed phase and solve every flash single phase, which is where the
        speed-up comes from. A general ``update`` with (p, h), (p, s) or
        (h, s) inputs stays an equilibrium flash, so a state throttled into
        the phase envelope resolves to the two-phase state. Pass
        ``phase=False`` to never impose a phase on this state, or set
        ``ccp.config.DEFAULT_PHASE = None`` to restore the legacy behaviour
        globally.

    Returns
    -------
    state : ccp.State

    Warnings
    --------
    ``EOS="ideal"`` (Z = 1, cp(T) from the ideal-gas part of each component) and
    ``EOS="ideal:k=<k>"`` (Z = 1, constant k) only exist to replicate studies that
    assume ideal gas behavior. REFPROP or another real-gas EOS is much more
    accurate and should be preferred for real analyses.

    Examples
    --------
    >>> import ccp
    >>> Q_ = ccp.Q_
    >>> fluid = {'Oxygen': 0.2096, 'Nitrogen': 0.7812, 'Argon': 0.0092}
    >>> s = ccp.State(p=101008, T=273, fluid=fluid)
    >>> s.rho()
    <Quantity(1.28939426, 'kilogram / meter ** 3')>
    >>> # Using pint quantities
    >>> s = ccp.State(fluid=fluid, p=Q_(1, 'atm'), T=Q_(0, 'degC'))
    >>> s.h()
    <Quantity(273291.7, 'joule / kilogram')>
    """

    # relative density tolerance used to accept an imposed phase as the
    # stable single-phase root (see _impose_default_phase and phase_is_stable)
    _PHASE_RTOL = 1e-6
    # looser tolerance used when the unconstrained flash is a spurious
    # two-phase split (see _spurious_two_phase): its density is off by the
    # flash's own artifact, a few 1e-4
    _SPURIOUS_RTOL = 1e-2

    # True while a compression solver runs (see single_phase_solver): the
    # imposed phase then also drives the (p, h), (p, s) and (h, s) flashes.
    # Outside the solvers those flashes stay equilibrium flashes, since a
    # general update (a throttled seal leakage, for instance) can legitimately
    # land inside the phase envelope.
    _single_phase_solver = False

    @classmethod
    @contextmanager
    def single_phase_solver(cls):
        """Let the imposed phase drive every flash while the block runs.

        Used by the discharge closures of :class:`ccp.Point`: a compression
        from a single-phase suction moves away from the dew line, so the
        single-phase root is the physical one and the (p, h), (p, s) and
        (h, s) flashes can skip the phase-stability analysis (see
        :meth:`_solve_T_at_p`). Not used for general state updates, where a
        target inside the phase envelope must resolve to the equilibrium
        two-phase state.
        """
        previous = cls._single_phase_solver
        cls._single_phase_solver = True
        try:
            yield
        finally:
            cls._single_phase_solver = previous

    def __new__(cls, *args, **kwargs):
        fluid = kwargs.get("fluid")
        if fluid is None:
            raise TypeError("A fluid is required. Provide as fluid=dict(...)")
        EOS = kwargs.get("EOS")
        if EOS is None:
            EOS = ccp.config.EOS

        # Check if all fluid names are valid before proceeding
        try:
            _fluid = "&".join([get_name(name) for name in fluid.keys()])
        except ValueError as e:
            # Re-raise with the original error message from get_name
            raise e

        if EOS.lower().startswith("ideal"):
            # the model never reads its backend: IF97 is the cheapest to build
            return super().__new__(_IdealGasState, "IF97", "Water")

        try:
            state = super().__new__(cls, EOS, _fluid)
        except ValueError:
            error_msg = ""
            constituents = list(fluid.keys())
            for fluid1, fluid2 in combinations(constituents, 2):
                try:
                    fluid_pair = f"{fluid1}&{fluid2}"
                    super().__new__(cls, EOS, fluid_pair)
                except ValueError:
                    error_msg += f"\nCould not create state with {fluid1} + {fluid2}"
            raise ValueError(error_msg)
        return state

    @check_units
    def __init__(
        self,
        p=None,
        T=None,
        h=None,
        s=None,
        rho=None,
        fluid=None,
        EOS=None,
        phase=None,
    ):
        # no call to super(). see :
        # http://stackoverflow.com/questions/18260095/
        self.EOS = EOS if EOS is not None else ccp.config.EOS
        # phase policy: None -> impose ccp.config.DEFAULT_PHASE when it is
        # confirmed by the first (unconstrained) flash; False -> never impose
        # (kept as False so that derived states, copies and serialised points
        # inherit the opt-out); a string -> impose from the start, as
        # requested by the user.
        default_phase = None
        if phase is None:
            default_phase = ccp.config.DEFAULT_PHASE
        self.phase = phase
        # True when the phase was imposed by the DEFAULT_PHASE policy rather
        # than requested; Point verifies the discharge of such states.
        self._phase_auto = False
        # Set once a suction at or inside the phase envelope has been reported
        # with a PhaseWarning (see ccp.point._check_single_phase_suction and
        # ccp.Evaluation); survives pickling so the conversion workers do not
        # repeat the warning.
        self._allow_two_phase_suction = False
        self._phase_dict = {
            "liquid": CP.iphase_liquid,
            "gas": CP.iphase_gas,
            "two_phase": CP.iphase_twophase,
            "supercritical_liquid": CP.iphase_supercritical_liquid,
            "supercritical_gas": CP.iphase_supercritical_gas,
            "supercritical": CP.iphase_supercritical,
        }

        constituents = []
        molar_fractions = []

        for k, v in fluid.items():
            try:
                k = get_name(k)
            except ValueError as e:
                # Re-raise with the original error message from get_name
                raise e
            constituents.append(k)
            molar_fractions.append(v)
            # create an adequate fluid string to cp.AbstractState
        _fluid = "&".join(constituents)
        self._fluid = _fluid

        normalize_mix(molar_fractions)
        self.set_mole_fractions(molar_fractions)
        self.fluid = dict(zip(constituents, molar_fractions))
        self.init_args = dict(p=p, T=T, h=h, s=s, rho=rho)
        self.setup_args = copy(self.init_args)
        if isinstance(fluid, str) and len(self.fluid) == 1:
            self.fluid[get_name(fluid)] = 1.0

        if isinstance(fluid, dict):
            if len(self.fluid) < len(fluid):
                from collections import Counter

                dupes = [
                    name for name, count in Counter(constituents).items() if count > 1
                ]
                raise ValueError(
                    f"Repeated components in the fluid dictionary: {dupes}. "
                    "Check that different names don't resolve to the same "
                    "component (e.g. 'butane' and 'n-butane')."
                )

        if phase:
            self.specify_phase(self._phase_dict[phase])
        if (
            default_phase
            and p is not None
            and T is not None
            and h is None
            and s is None
            and rho is None
        ):
            cache_key = (
                default_phase,
                self.EOS,
                tuple(self.fluid.items()),
                float(p.magnitude),
                float(T.magnitude),
            )
            cached_impose = _DEFAULT_PHASE_CACHE.get(cache_key)
            if cached_impose is True:
                self.specify_phase(self._phase_dict[default_phase])
                self.update(**self.setup_args)
                self.phase = default_phase
                self._phase_auto = True
            elif cached_impose is False:
                self.update(**self.setup_args)
            else:
                self.update(**self.setup_args)
                self._impose_default_phase(default_phase)
                if len(_DEFAULT_PHASE_CACHE) >= _DEFAULT_PHASE_CACHE_MAX:
                    _DEFAULT_PHASE_CACHE.clear()
                _DEFAULT_PHASE_CACHE[cache_key] = self.phase == default_phase
        else:
            self.update(**self.setup_args)
            if default_phase:
                self._impose_default_phase(default_phase)

    def _impose_default_phase(self, phase):
        """Impose ``phase`` if it reproduces the state resolved without it.

        Called once, right after the unconstrained flash of a state built
        without an explicit phase. The state is re-flashed at its resolved
        (p, T) with ``phase`` imposed; when the densities agree the
        imposition is kept (``self.phase`` becomes ``phase`` and the state is
        flagged as auto-imposed), otherwise the unconstrained state is
        restored. Two-phase and liquid states fail the test because the
        imposed flash returns the metastable vapour root, so they keep the
        legacy unconstrained behaviour.
        """
        try:
            phase_index = self._phase_dict[phase]
        except KeyError:
            raise ValueError(
                "ccp.config.DEFAULT_PHASE must be None or one of "
                f"{list(self._phase_dict)}, got {phase!r}"
            ) from None
        p = CP.AbstractState.p(self)
        T = CP.AbstractState.T(self)
        rho = CP.AbstractState.rhomass(self)
        spurious_split = self._spurious_two_phase()
        self.specify_phase(phase_index)
        try:
            CP.AbstractState.update(self, CP.PT_INPUTS, p, T)
            rho_imposed = CP.AbstractState.rhomass(self)
        except ValueError:
            rho_imposed = None
        if rho_imposed is not None and abs(rho_imposed - rho) <= self._PHASE_RTOL * abs(
            rho
        ):
            self.phase = phase
            self._phase_auto = True
            return
        if (
            rho_imposed is not None
            and spurious_split
            and abs(rho_imposed - rho) <= self._SPURIOUS_RTOL * abs(rho)
        ):
            # the unconstrained flash reported a two-phase split whose
            # "liquid" is not denser than its "vapour": a numerical artifact
            # of the REFPROP mixture flash far above the critical temperature
            # (CoolProp HEOS reports single phase there). The imposed root is
            # the physical one.
            self.phase = phase
            self._phase_auto = True
            return
        self.specify_phase(CP.iphase_not_imposed)
        CP.AbstractState.update(self, CP.PT_INPUTS, p, T)

    def _spurious_two_phase(self):
        """True when the current unconstrained flash reports a non-physical split.

        A real vapour-liquid equilibrium has two distinct phases. The REFPROP
        mixture flash occasionally returns a two-phase result with a vanishing
        quality and two "phases" of the same composition and density (within
        a few 1e-4) for dense states outside the phase envelope: CO2-rich
        mixtures with methane at 80 to 120 bar, from 21 to 180 degC, in the
        Evans and Huble 2017 case set. CoolProp HEOS reports single phase
        there, and the density of the artifact is off by up to 3e-3. Only
        evaluated on the REFPROP backend.
        """
        if self.backend_name() not in ["REFPROP", "REFPROPMixtureBackend"]:
            return False
        try:
            q = CP.AbstractState.Q(self)
        except ValueError:
            return False
        if not 0.0 <= q <= 1.0:
            return False
        try:
            rho_l = self.saturated_liquid_keyed_output(CP.iDmass)
            rho_v = self.saturated_vapor_keyed_output(CP.iDmass)
        except ValueError:
            return False
        # a real equilibrium has distinct phases (the liquid is typically 2 to
        # 10 times denser); the artifact's phases agree to a few 1e-4
        return abs(rho_l - rho_v) <= 1e-2 * max(abs(rho_l), abs(rho_v))

    def phase_is_stable(self):
        """Check the imposed phase against an unconstrained flash.

        Re-flashes the state at its current (p, T) without the imposed phase
        and compares densities. Returns True when no phase is imposed, when
        the unconstrained flash reproduces the density, or when the
        unconstrained flash fails (the check is then inconclusive). Returns
        False when the imposed root is metastable, i.e. the (p, T) point lies
        inside the phase envelope or on the other phase. The state is left
        unchanged (the imposed phase is restored).
        """
        if not self.phase:
            return True
        p = CP.AbstractState.p(self)
        T = CP.AbstractState.T(self)
        rho = CP.AbstractState.rhomass(self)
        self.specify_phase(CP.iphase_not_imposed)
        try:
            CP.AbstractState.update(self, CP.PT_INPUTS, p, T)
            rho_free = CP.AbstractState.rhomass(self)
        except ValueError:
            rho_free = None
        finally:
            self.specify_phase(self._phase_dict[self.phase])
        if rho_free is None:
            CP.AbstractState.update(self, CP.PT_INPUTS, p, T)
            return True
        stable = abs(rho_free - rho) <= self._PHASE_RTOL * abs(rho)
        if not stable:
            # back to the imposed root the caller still holds references to
            CP.AbstractState.update(self, CP.PT_INPUTS, p, T)
        return stable

    def __repr__(self):
        try:
            args = {k: v for k, v in self.init_args.items() if v is not None}
            args_repr = [
                f'{k}=Q_("{getattr(self, k)():.5f~P}")' for k, v in args.items()
            ]
            args_repr = ", ".join(args_repr)

            fluid_dict = self.fluid
            sorted_fluid_keys = sorted(fluid_dict, key=fluid_dict.get, reverse=True)
            fluid_repr = [f'"{k}": {fluid_dict[k]:.5f}' for k in sorted_fluid_keys]
            fluid_repr = "fluid={" + ", ".join(fluid_repr) + "}"
        except ValueError:
            return "State calculation did not converge"

        return "State(" + args_repr + ", " + fluid_repr + ")"

    def __eq__(self, other):
        if isinstance(other, self.__class__):
            self_fluid_rounded = {k: round(v, 5) for k, v in self.fluid.items()}
            other_fluid_rounded = {k: round(v, 5) for k, v in other.fluid.items()}
            if (
                self_fluid_rounded == other_fluid_rounded
                and np.allclose(self.p(), other.p(), rtol=1e-4)
                and np.allclose(self.T(), other.T(), rtol=1e-4)
            ):
                return True
        return False

    def __hash__(self):
        try:
            fluid_hashable = tuple(
                sorted((k, round(v, 4)) for k, v in self.fluid.items())
            )

            # Round to fewer significant figures than __eq__ tolerance (rtol=1e-4)
            # to ensure equal states have equal hashes.
            # Using 3 significant figures (rtol ~1e-3) is coarser than __eq__ tolerance.
            def round_to_sig_figs(x, sig_figs=3):
                mag = x.to_base_units().magnitude
                if mag == 0:
                    return 0
                return round(mag, -int(np.floor(np.log10(abs(mag)))) + sig_figs - 1)

            p_val = round_to_sig_figs(self.p())
            T_val = round_to_sig_figs(self.T())

            return hash((fluid_hashable, p_val, T_val))
        except Exception:
            return hash("StateError")

    def _fluid_dict(self):
        # preserve the dictionary from define method
        fluid_dict = {}
        for k, v in zip(self.fluid_names(), self.get_mole_fractions()):
            fluid_dict[k] = v
            self.fluid = fluid_dict
        return fluid_dict

    @check_units
    def _call_REFPROP(
        self,
        p=None,
        T=None,
        h=None,
        s=None,
        rho=None,
        fluid=None,
        EOS=None,
        phase=None,
    ):
        """Function to call REFPROP directly.

        Parameters
        ----------
        p : float, pint.Quantity
            Pressure
        T : float, pint.Quantity
            Temperature
        h : float, pint.Quantity
            Enthalpy
        s : float, pint.Quantity
            Entropy
        rho : float, pint.Quantity
            Specific mass
        phase : str
            String with phase information.
            Options are:
            - "liquid"
            - "gas"
            Default is None, in this case REFPROP will determine the phase.
            The phase calculation may require a non-trivial flash calculation which can be computationally expensive.

        Returns
        -------
        output : dict
            Dictionary with p, T, rho, h and s.
        """
        # create string based on arguments

        refprop_param_dict = {
            "p": "P",
            "T": "T",
            "rho": "D",
            "h": "H",
            "s": "S",
        }

        refprop_phase_dict = {
            "gas": "V",
            "liquid": "L",
        }

        input_str = ""
        args_dict = locals().copy()
        args_values = []
        for k in refprop_param_dict:
            if args_dict[k]:
                input_str += refprop_param_dict[k]
                args_values.append(args_dict[k])

        if phase:
            input_str += refprop_phase_dict[phase]

        # The fluid string passed to REFPROPdll is always empty: it makes
        # REFPROP reuse the fluids currently loaded in the DLL. Passing an
        # explicit fluid string instead would re-run SETUP behind CoolProp's
        # back, breaking the invariant CoolProp relies on (loaded fluids ==
        # what its setup cache says), after which CoolProp flashes compute
        # with the wrong mixture loaded and return silently wrong values.
        # The molar mass returned by REFPROP is cross-checked against this
        # state's own molar mass to detect the case where the loaded fluids
        # are not this state's mixture (the z array would be reinterpreted
        # against the wrong component slate, which does not necessarily raise
        # an error); the reload is then triggered through CoolProp itself so
        # its cache stays coherent.
        molar_mass = self.molar_mass().m
        z = self.get_mole_fractions()
        r = None
        for _attempt in range(3):
            r = _RP.REFPROPdll(
                "",
                input_str,
                "P,T,D,H,S,M",
                _RP.MASS_BASE_SI,
                0,
                0,
                args_values[0].m,
                args_values[1].m,
                z,
            )
            if r.ierr <= 0 and abs(r.Output[5] - molar_mass) <= 1e-8 * molar_mass:
                break
            self._load_fluids_through_coolprop()
        else:
            herr = r.herr if r is not None else ""
            raise ValueError(f"REFPROP could not calculate state ({input_str}): {herr}")

        output = {
            "p": r.Output[0],
            "T": r.Output[1],
            "rho": r.Output[2],
            "h": r.Output[3],
            "s": r.Output[4],
        }
        return output

    def _load_fluids_through_coolprop(self):
        """Make CoolProp load this state's mixture into the REFPROP DLL.

        Uses a throwaway AbstractState so CoolProp's own setup cache stays
        coherent with the DLL (loading the fluids directly through REFPROP
        would desynchronize the two) and this state's thermodynamic point is
        left untouched. The flash on the throwaway state may fail for
        mixtures that do not converge at the benign point; only the fluid
        setup that precedes the flash is needed, so the error is ignored.
        """
        tmp = CP.AbstractState("REFPROP", self._fluid)
        tmp.set_mole_fractions(self.get_mole_fractions())
        try:
            tmp.update(CP.PT_INPUTS, 101325.0, 300.0)
        except ValueError:
            pass

    def gas_constant(self, units=None):
        """Gas constant in joule / (mol kelvin).

        Returns
        -------
        gas_constant : pint.Quantity
            Gas constant (joule / (mol kelvin).
        """
        gas_constant = Q_(super().gas_constant(), "joule / (mol kelvin)")
        if units:
            gas_constant = gas_constant.to(units)
        return gas_constant

    def molar_mass(self, units=None):
        """Molar mass in kg/mol.

        Returns
        -------
        molar_mass : pint.Quantity
            Molar mass (kg/mol).
        """
        molar_mass = Q_(super().molar_mass(), "kg/mol")
        if units:
            molar_mass = molar_mass.to(units)
        return molar_mass

    def T(self, units=None):
        """Temperature in Kelvin.

        Returns
        -------
        T : pint.Quantity
            Temperature (Kelvin).
        """
        T = Q_(super().T(), "kelvin")
        if units:
            T = T.to(units)
        return T

    def p(self, units=None):
        """Pressure in Pascal.

        Returns
        -------
        p : pint.Quantity
            Pressure (pascal).
        """
        p = Q_(super().p(), "pascal")
        if units:
            p = p.to(units)
        return p

    def cp(self, units=None):
        """Specific heat at constant pressure joule/(kilogram kelvin).

        Returns
        -------
        cp : pint.Quantity
            Specific heat at constant pressure joule/(kilogram kelvin).
        """
        cp = Q_(super().cpmass(), "joule/(kilogram kelvin)")
        # use REFPROP directly with forced gas condition if cp value does not converge
        if cp < 0:
            # empty fluid string: reuse the fluids already loaded in the DLL,
            # cross-checking the molar mass to detect a wrong loaded mixture
            # (see _call_REFPROP); MASS_BASE_SI expects pressure in Pa
            molar_mass = self.molar_mass().m
            z = self.get_mole_fractions()
            r = None
            for _attempt in range(3):
                r = _RP.REFPROPdll(
                    "",
                    "PTV",
                    "Cp,M",
                    _RP.MASS_BASE_SI,
                    0,
                    0,
                    self.p().m,
                    self.T().m,
                    z,
                )
                if r.ierr <= 0 and abs(r.Output[1] - molar_mass) <= 1e-8 * molar_mass:
                    break
                self._load_fluids_through_coolprop()
            if r is not None:
                cp = Q_(r.Output[0], "joule/(kilogram kelvin)")

        if units:
            cp = cp.to(units)
        return cp

    def cv(self, units=None):
        """Specific heat at constant volume joule/(kilogram kelvin).

        Returns
        -------
        cv : pint.Quantity
            Specific heat at constant volume joule/(kilogram kelvin).
        """
        cv = Q_(super().cvmass(), "joule/(kilogram kelvin)")
        if units:
            cv = cv.to(units)
        return cv

    def h(self, units=None):
        """Specific Enthalpy (joule/kilogram).

        Returns
        -------
        h : pint.Quantity
            Enthalpy (joule/kilogram).
        """
        h = Q_(super().hmass(), "joule/kilogram")
        if units:
            h = h.to(units)
        return h

    def s(self, units=None):
        """Specific entropy (per unit of mass).

        Returns
        -------
        s : pint.Quantity
            Entropy (joule/(kelvin kilogram)).
        """
        s = Q_(super().smass(), "joule/(kelvin kilogram)")
        if units:
            s = s.to(units)
        return s

    def p_critical(self, units=None):
        """Critical Pressure in Pa.

        Returns
        -------
        p_critical : pint.Quantity
            Critical pressure (Pa).
        """
        p_critical = Q_(super().p_critical(), "Pa")
        if units:
            p_critical = p_critical.to(units)
        return p_critical

    def T_critical(self, units=None):
        """Critical Temperature in K.

        Returns
        -------
        T_critical : pint.Quantity
            Critical temperature (degK).
        """
        T_critical = Q_(super().T_critical(), "K")
        if units:
            T_critical = T_critical.to(units)
        return T_critical

    def rho(self, units=None):
        """Specific mass (kilogram/m**3).

        Returns
        -------
        rho : pint.Quantity
            Specific mass (kilogram/m**3).
        """
        rho = Q_(super().rhomass(), "kilogram/m**3")
        if units:
            rho = rho.to(units)
        return rho

    def v(self, units=None):
        """Specific volume (m**3/kilogram).

        Returns
        -------
        v : pint.Quantity
            Specific volume (m**3/kilogram).
        """
        v = 1 / self.rho()
        if units:
            v = (1 / self.rho()).to(units)
        return v

    def z(self, units=None):
        """Compressibility (dimensionless).

        Returns
        -------
        z : pint.Quantity
            Compressibility (dimensionless).
        """
        z = self.p() * self.molar_mass() / (self.rho() * self.gas_constant() * self.T())
        return z.to("dimensionless")

    def speed_sound(self, units=None):
        """Speed of sound - Eq. 8.1 from P. Nederstigt - Real Gas Thermodynamics.

        Returns
        -------
        speed_sound : pint.Quantity
            Speed of sound (m/s).
        """
        try:
            speed_sound = Q_(
                np.sqrt(self.first_partial_deriv(CP.iP, CP.iDmass, CP.iSmass)), "m/s"
            )
        except ValueError:
            # manually calculate the derivative for REFPROP 9.1
            dummy_state = copy(self)
            p0 = self.p()
            p1 = p0 + Q_(1e-6, "Pa")

            dummy_state.update(p=p1, s=self.s())
            rho0 = self.rho()
            rho1 = dummy_state.rho()
            delta_p = p1 - p0
            delta_rho = rho1 - rho0
            speed_sound = Q_(np.sqrt(delta_p / delta_rho), "m/s")

        if units:
            speed_sound = speed_sound.to(units)
        return speed_sound

    def viscosity(self, units=None):
        """Viscosity in pascal second.

        Returns
        -------
        viscosity : pint.Quantity
            Viscosity (pascal second)
        """
        try:
            viscosity = Q_(super().viscosity(), "pascal second")
        except ValueError:
            # handle error for cubic eos such as PR, SRK etc.
            dummy_state = self.__class__(
                p=self.p(), T=self.T(), fluid=self.fluid, EOS="REFPROP"
            )
            viscosity = Q_(super(State, dummy_state).viscosity(), "pascal second")
        if units:
            viscosity = viscosity.to(units)
        return viscosity

    def kinematic_viscosity(self, units=None):
        """Kinematic viscosity in m²/s.

        Returns
        -------
        kinematic_viscosity : pint.Quantity
            Kinematic viscosity (m²/s)
        """
        kinematic_viscosity = (self.viscosity() / self.rho()).to("m²/s")
        if units:
            kinematic_viscosity = kinematic_viscosity.to(units)
        return kinematic_viscosity

    def dpdv_s(self, units=None):
        """
        Partial derivative of pressure to spec. volume with const. entropy.
        """
        try:
            # dp/dv calculated from dp/drho needs to be multiplied by -rho**2
            dpdv_s = Q_(
                -(self.rho().magnitude ** 2)
                * (self.first_partial_deriv(CP.iP, CP.iDmass, CP.iSmass)),
                "pascal * kg / m**3",
            )
        except ValueError:
            # manually calculate the derivative for REFPROP 9.1
            dummy_state = copy(self)
            p0 = self.p()
            p1 = p0 + Q_(1e-1, "Pa")

            dummy_state.update(p=p1, s=self.s())
            v0 = self.v()
            v1 = dummy_state.v()
            dp = p1 - p0
            dv = v1 - v0
            dpdv_s = dp / dv
        if units:
            dpdv_s = dpdv_s.to(units)
        return dpdv_s

    def _X(self):
        """Schultz compressibility coefficient X."""
        T = self.T().to("K").magnitude
        V = self.v().to("m³/kg").magnitude

        return Q_(
            -T * V * self.first_partial_deriv(CP.iDmass, CP.iT, CP.iP) - 1,
            "dimensionless",
        )

    def _Y(self):
        """Schultz compressibility coefficient Y."""
        P = self.p().to("Pa").magnitude
        V = self.v().to("m³/kg").magnitude

        return Q_(
            -(-P * V * self.first_partial_deriv(CP.iDmass, CP.iP, CP.iT)),
            "dimensionless",
        )

    def kv(self):
        """Isentropic volume exponent (dimensionless).

        Returns
        -------
        kv : pint.Quantity
            Isentropic volume exponent (dimensionless).
        """
        return -(self.v() / self.p()) * self.dpdv_s()

    def dTdp_s(self, units=None):
        """(dT / dp)s

        First partial derivative of temperature related to pressure with
        constant entropy."""
        try:
            dTdp_s = Q_(
                super().first_partial_deriv(CP.iT, CP.iP, CP.iSmass), "kelvin / pascal"
            )
        except ValueError:
            # manually calculate the derivative for REFPROP 9.1
            dummy_state = copy(self)
            p0 = self.p()
            p1 = p0 + Q_(1e-1, "Pa")

            dummy_state.update(p=p1, s=self.s())
            T0 = self.T()
            T1 = dummy_state.T()
            dp = p1 - p0
            dT = T1 - T0
            dTdp_s = dT / dp

        if units:
            dTdp_s = dTdp_s.to(units)

        return dTdp_s

    def kT(self):
        """Isentropic temperature exponent (dimensionless).

        Returns
        -------
        kT : pint.Quantity
            Isentropic temperature exponent (dimensionless).
        """
        return 1 / (1 - (self.p() / self.T()) * self.dTdp_s())

    def conductivity(self, units=None):
        """Thermal conductivity (W/m/K).

        Returns
        -------
        conductivity : pint.Quantity
            Thermal conductivity (W/m/K).
        """
        conductivity = Q_(super().conductivity(), "W/m/degK")
        if units:
            conductivity = conductivity.to(units)
        return conductivity

    def __reduce__(self):
        # Restore from (p, T) with the phase already known: with the phase
        # imposed the flash is a cheap single-phase solve and the
        # DEFAULT_PHASE classification is not repeated. phase=False keeps a
        # state that declined (or opted out of) the policy unconstrained.
        kwargs = dict(
            p=self.p(),
            T=self.T(),
            fluid=self.fluid,
            EOS=self.EOS,
            phase=self.phase if self.phase else False,
        )
        return self._rebuild, (
            self.__class__,
            kwargs,
            self._phase_auto,
            getattr(self, "_allow_two_phase_suction", False),
        )

    @staticmethod
    def _rebuild(cls, kwargs, phase_auto=False, allow_two_phase_suction=False):
        EOS = kwargs.get("EOS")
        if EOS is None:
            kwargs = {**kwargs, "EOS": _default_real_eos()}
        elif EOS == "REFPROP" and not ccp.REFPROP_AVAILABLE:
            kwargs = {**kwargs, "EOS": "HEOS"}
        state = cls(**kwargs)
        state._phase_auto = phase_auto
        state._allow_two_phase_suction = allow_two_phase_suction
        return state

    @classmethod
    @check_units
    def define(
        cls,
        p=None,
        T=None,
        h=None,
        s=None,
        rho=None,
        fluid=None,
        EOS=None,
        **kwargs,
    ):
        """Constructor for state.

        Creates a state from fluid composition and two properties.
        Properties can be floats (SI units are considered) or pint quantities.

        Parameters
        ----------
        p : float, pint.Quantity
            Pressure
        T : float, pint.Quantity
            Temperature
        h : float, pint.Quantity
            Enthalpy
        s : float, pint.Quantity
            Entropy
        rho : float, pint.Quantity
            Specific mass

        fluid : dict
            Dictionary with constituent and composition.
            (e.g.: fluid={'Oxygen': 0.2096, 'Nitrogen': 0.7812, 'Argon': 0.0092})
            String with REFPROP, HEOS, PR, SRK, ideal or ideal:k=<k>.
            Default is set in ccp.config.EOS

        Returns
        -------
        state : ccp.State

        Examples
        --------
        >>> import ccp
        >>> Q_ = ccp.Q_
        >>> fluid = {'Oxygen': 0.2096, 'Nitrogen': 0.7812, 'Argon': 0.0092}
        >>> s = ccp.State.define(p=101008, T=273, fluid=fluid)
        >>> s.rho()
        <Quantity(1.28939426, 'kilogram / meter ** 3')>
        >>> # Using pint quantities
        >>> s = ccp.State.define(fluid=fluid, p=Q_(1, 'atm'), T=Q_(0, 'degC'))
        >>> s.h()
        <Quantity(273291.7, 'joule / kilogram')>
        """
        warn(
            "Method ccp.State.define is deprecated. Use ccp.State() instead.",
            DeprecationWarning,
        )
        return cls(p=p, T=T, h=h, s=s, rho=rho, fluid=fluid, EOS=EOS, **kwargs)

    @classmethod
    @check_units
    def water_saturated(
        cls,
        p=None,
        T=None,
        fluid=None,
        EOS=None,
        phase=None,
        enhancement_factor=None,
    ):
        """Create a water-saturated thermodynamic state at ``(p, T)``.

        Saturates the dry gas composition ``fluid`` with water at ``(T, p)``
        using :func:`ccp.saturate_with_water` and returns the resulting
        :class:`ccp.State`.

        Parameters
        ----------
        p : float, pint.Quantity
            Absolute pressure (Pa). Gauge units (e.g. ``barg``) are converted
            with ``ccp.config.AMBIENT_PRESSURE``.
        T : float, pint.Quantity
            Temperature (K). Must lie between the triple point (273.16 K) and
            critical temperature (647.096 K) of water.
        fluid : dict
            Dry gas composition (mole fractions). If ``"Water"`` is already
            present, it is stripped with a warning and the dry basis is
            re-saturated.
        EOS : str, optional
            Equation of state: ``"REFPROP"``, ``"HEOS"``, ``"PR"``, or
            ``"SRK"``. Default is ``ccp.config.EOS``. Ideal-gas models are not
            supported.
        phase : str, None or False, optional
            Phase specification passed to :class:`ccp.State`.
        enhancement_factor : float, optional
            Enhancement factor :math:`E = y_{\\mathrm{H_2O}} p / p_{\\mathrm{sat}}(T)`.
            Default ``None`` solves the vapor-liquid fugacity balance with the
            chosen ``EOS``. Pass ``1.0`` for ideal Dalton/Raoult saturation
            (:math:`y_{\\mathrm{H_2O}} = p_{\\mathrm{sat}}(T) / p`) or a custom
            positive factor.

        Returns
        -------
        state : ccp.State
            Water-saturated state at ``(p, T)``.

        Notes
        -----
        A water-saturated state lies on the water dew line, so the unconstrained
        flash at the saturation ``(p, T)`` can resolve to a vapour quality
        slightly below 1 (e.g. ``Q ~ 0.999998``) when using the pure-liquid-water
        fugacity approximation, which omits trace gas solubility in the aqueous
        phase.

        Phase envelopes (``plot_envelope``) and flashes in CoolProp/REFPROP
        model only a single liquid phase (two-phase VLE, not three-phase VLLE
        with separate aqueous and hydrocarbon liquids). ``plot_envelope`` works
        with ``EOS="REFPROP"`` for water-containing natural gas mixtures, while
        CoolProp ``HEOS`` and cubic ``PR``/``SRK`` envelope tracers often fail
        or terminate early when water is present.

        Examples
        --------
        >>> import ccp
        >>> Q_ = ccp.Q_
        >>> dry = {"Methane": 0.9, "Ethane": 0.1}
        >>> s = ccp.State.water_saturated(
        ...     fluid=dry, T=Q_(36, "degC"), p=Q_(1.42, "bar")
        ... )
        >>> round(s.fluid["WATER"], 4)
        0.0422
        """
        if fluid is None:
            raise TypeError("A fluid is required. Provide as fluid=dict(...)")
        if p is None or T is None:
            raise TypeError(
                "Both p and T are required to create a water-saturated state."
            )
        wet_fluid = saturate_with_water(
            fluid=fluid,
            T=T,
            p=p,
            EOS=EOS,
            enhancement_factor=enhancement_factor,
        )
        return cls(p=p, T=T, fluid=wet_fluid, EOS=EOS, phase=phase)

    def _solve_T_at_p(self, p, target, prop, rtol=1e-10, max_iter=40):
        """Single-phase (p, h) or (p, s) flash by Newton on T over (p, T) flashes.

        Only used when a single phase ("gas" or "liquid") is imposed: the
        property is then monotonic in T at fixed p (dh/dT = cp,
        ds/dT = cp/T), so Newton with the analytic derivative converges in two
        or three (p, T) flashes (0.05 ms each on REFPROP for a 10-component
        mixture) instead of the 1.1 ms full (p, h) flash. The current T is
        the initial guess, which is close during the solver iterations that
        walk a discharge state along an isenthalp.

        Returns
        -------
        solved : bool
            False outside a :meth:`single_phase_solver` block, when no single
            phase is imposed or when the iteration did not converge (the
            caller then runs the regular flash).
        """
        if not self._single_phase_solver or self.phase not in ("gas", "liquid"):
            return False
        T = CP.AbstractState.T(self)
        if not np.isfinite(T) or T <= 0:
            T = 300.0
        scale = max(abs(target), 1.0)
        raw_update = CP.AbstractState.update
        bumps = 0
        for _ in range(max_iter):
            try:
                raw_update(self, CP.PT_INPUTS, p, T)
            except ValueError:
                # the (p, T) flash with the imposed phase fails where that
                # phase does not exist (HEOS refuses the gas root at the
                # suction temperature and the discharge pressure of a high
                # pressure-ratio compression; REFPROP returns a metastable
                # root): the target of a compression lies at a higher
                # temperature, so move up before giving up
                if bumps < 8:
                    bumps += 1
                    T *= 1.3
                    continue
                return False
            if prop == "h":
                residual = CP.AbstractState.hmass(self) - target
                derivative = CP.AbstractState.cpmass(self)
            else:
                residual = CP.AbstractState.smass(self) - target
                derivative = CP.AbstractState.cpmass(self) / T
            if abs(residual) <= rtol * scale:
                return True
            if not derivative > 0:
                return False
            step = -residual / derivative
            # keep the iterate physical when the guess is far from the root
            step = max(-0.5 * T, min(0.5 * T, step))
            T += step
        return False

    @check_units
    def update(
        self,
        p=None,
        T=None,
        rho=None,
        h=None,
        s=None,
        phase=None,
        **kwargs,
    ):
        """Update the state.

        This method simplifies the state update. Only keyword arguments are
        required to update.

        Parameters
        ----------
        p : float, pint.Quantity
            Pressure (Pa).
        T : float, pint.Quantity
            Temperature (degK).
        rho : float, pint.Quantity
            Specific mass (kg/m**3).
        h : float, pint.Quantity
            Enthalpy (J/kg).
        s : float, pint.Quantity
            Entropy (J/(kg*degK)).
        phase : str, optional
            String with phase information.
            Options are:
            - "liquid"
            - "gas"
            - "two_phase"
            - "supercritical_liquid"
            - "supercritical_gas"
            - "supercritical"
            Default is the phase defined in the state initialization.
        """
        if phase:
            self.specify_phase(self._phase_dict[phase])

        args = locals().copy()
        for item in ["kwargs", "self", "__class__"]:
            args.pop(item)
        args = [k for k, v in args.items() if v is not None]
        try:
            if p is not None and T is not None:
                try:
                    super().update(CP.PT_INPUTS, p.magnitude, T.magnitude)
                except ValueError:
                    # handle convergence error by forcing gas state directly with REFPROP
                    # only try REFPROP if we're using REFPROP backend
                    if self.backend_name() in ["REFPROP", "REFPROPMixtureBackend"]:
                        r = self._call_REFPROP(
                            p=p.magnitude,
                            T=T.magnitude,
                            phase="gas",
                        )
                        super().update(CP.HmassP_INPUTS, r["h"], r["p"])
                    else:
                        # re-raise the error if not using REFPROP
                        raise

            elif p is not None and rho is not None:
                try:
                    super().update(CP.DmassP_INPUTS, rho.magnitude, p.magnitude)
                except ValueError:
                    # handle convergence error by forcing gas state directly with REFPROP
                    # only try REFPROP if we're using REFPROP backend
                    if self.backend_name() in ["REFPROP", "REFPROPMixtureBackend"]:
                        r = self._call_REFPROP(
                            rho=rho.magnitude,
                            p=p.magnitude,
                            phase="gas",
                        )
                        super().update(CP.PT_INPUTS, r["p"], r["T"])
                    else:
                        # re-raise the error if not using REFPROP
                        raise

            elif p is not None and h is not None:
                try:
                    if not self._solve_T_at_p(p.magnitude, h.magnitude, "h"):
                        super().update(CP.HmassP_INPUTS, h.magnitude, p.magnitude)
                except ValueError:
                    # handle convergence error
                    # only try REFPROP if we're using REFPROP backend
                    if self.backend_name() in ["REFPROP", "REFPROPMixtureBackend"]:
                        r = self._call_REFPROP(
                            p=p.magnitude,
                            h=h.magnitude,
                            phase="gas",
                        )
                        super().update(CP.PT_INPUTS, r["p"], r["T"])
                    else:
                        # HEOS workaround: use Newton method to find T from h,p
                        def objective(T):
                            super(State, self).update(CP.PT_INPUTS, p.magnitude, T)
                            return self.hmass() - h.magnitude

                        T0 = self.T().m
                        if T0 == float("-inf"):
                            T0 = 300
                        newton(objective, x0=T0)
            elif p is not None and s is not None:
                if self._solve_T_at_p(p.magnitude, s.magnitude, "s"):
                    pass
                elif ccp.config.EOS == "REFPROP":
                    try:
                        super().update(CP.PSmass_INPUTS, p.magnitude, s.magnitude)
                    except ValueError:
                        # handle convergence error by forcing gas state directly with REFPROP
                        # calculate with p and T and update with their values
                        r = self._call_REFPROP(
                            p=p.magnitude,
                            s=s.magnitude,
                            phase="gas",
                        )
                        super().update(CP.PT_INPUTS, r["p"], r["T"])

                else:
                    # ps update not available for some EOS, this is a workaround based on:
                    # https://github.com/CoolProp/CoolProp/issues/2000
                    def objective(T):
                        super(State, self).update(CP.PT_INPUTS, p.magnitude, T)
                        return self.smass() - s.magnitude

                    T0 = self.T().m
                    if T0 == float("-inf"):
                        T0 = 300
                    newton(objective, x0=T0)
            elif rho is not None and s is not None:
                try:
                    super().update(CP.DmassSmass_INPUTS, rho.magnitude, s.magnitude)
                except ValueError:
                    # handle convergence error by forcing gas state directly with REFPROP
                    # calculate with p and T and update with their values
                    r = self._call_REFPROP(
                        rho=rho.magnitude, s=s.magnitude, phase="gas"
                    )
                    super().update(CP.PT_INPUTS, r["p"], r["T"])
            elif rho is not None and T is not None:
                super().update(CP.DmassT_INPUTS, rho.magnitude, T.magnitude)
            elif h is not None and s is not None:
                if (
                    self._single_phase_solver
                    and self.phase in ("gas", "liquid")
                    and self.backend_name() in ["REFPROP", "REFPROPMixtureBackend"]
                ):
                    # CoolProp runs its own (h, s) iteration on the REFPROP
                    # backend regardless of the imposed phase (50 ms for a
                    # CO2/N2 mixture); REFPROP's single-phase HS routine
                    # takes 0.1 ms, so solve there and hand CoolProp the
                    # resolved (rho, T).
                    r = self._call_REFPROP(
                        h=h.magnitude, s=s.magnitude, phase=self.phase
                    )
                    super().update(CP.DmassT_INPUTS, r["rho"], r["T"])
                else:
                    super().update(CP.HmassSmass_INPUTS, h.magnitude, s.magnitude)
            elif T is not None and s is not None:
                super().update(CP.SmassT_INPUTS, s.magnitude, T.magnitude)
            elif T is not None and h is not None:
                super().update(CP.HmassT_INPUTS, h.magnitude, T.magnitude)
            else:
                raise KeyError(f"Update key {args} not implemented")
        except ValueError as e:
            args_dict = {}
            for k in args:
                args_dict[k] = locals()[k]
            args_dict["fluid"] = self.fluid
            args_repr = (
                str(args_dict)
                .replace(">", "")
                .replace("<", "")
                .replace("Quantity", "Q_")
            )

            raise ValueError(
                f"Could not define state with ccp.State(**{args_repr})"
            ) from e

        # go back to initialization phase after calculation
        if self.phase:
            self.specify_phase(self._phase_dict[self.phase])

    def get_coolprop_state(self):
        """Return a CoolProp state object."""
        EOS = self.EOS
        if EOS is None:
            EOS = ccp.config.EOS
        return CP.AbstractState(EOS, self._fluid)

    def plot_envelope(
        self, T_units="degK", p_units="Pa", dew_point_margin=20, fig=None, **kwargs
    ):
        """Plot phase envelope.

        Plots the phase envelope and dew point limit.

        Parameters
        ----------
        T_units : str
            Temperature units.
            Default is 'degK'.
        p_units : str
            Pressure units.
            Default is 'Pa'.
        dew_point_margin : float
            Dew point margin.
            Default is 20 degK (from API). Unit is the same as T_units.
        fig : plotly.graph_objects.Figure, optional
            The figure object with the rotor representation.

        Returns
        -------
        fig : plotly.graph_objects.Figure
            The figure object with the rotor representation.
        """
        if fig is None:
            fig = go.Figure()

        if len(self.fluid) < 2:
            warn(
                "Pure fluids are not fully supported and might break things (e.g. plot_phase_envelope"
                "See https://github.com/CoolProp/CoolProp/issues/1544"
            )

        self.build_phase_envelope("dummy")
        phase_envelope = self.get_phase_envelope_data()
        T = Q_(np.array(phase_envelope.T), "degK").to(T_units).m
        p = Q_(np.array(phase_envelope.p), "Pa").to(p_units).m

        p_lower_bound = Q_(0.1, "atm").to(p_units).m
        T = T[p > p_lower_bound]
        p = p[p > p_lower_bound]

        T_dew = (
            np.add(
                T[: np.argmax(T)], np.multiply(dew_point_margin, np.ones(np.argmax(T)))
            ),
        )
        p_dew = (p[: np.argmax(T)],)

        hovertemplate = (
            f"Temperature ({T_units}): %{{x}}<br>Pressure ({p_units}): %{{y}}"
        )

        fig.add_trace(
            go.Scatter(
                x=T,
                y=p,
                mode="lines",
                hovertemplate=hovertemplate,
                name="Phase Envelope",
            )
        )

        fig.add_trace(
            go.Scatter(
                x=T_dew[0],
                y=p_dew[0],
                mode="lines",
                line=dict(dash="dash"),
                hovertemplate=hovertemplate,
                name=f"Dew Point Margin ({dew_point_margin} {T_units})",
            )
        )

        fig.add_trace(
            go.Scatter(
                x=[self.T().to(T_units).m],
                y=[self.p().to(p_units).m],
                hovertemplate=hovertemplate,
                name="State",
            )
        )

        fig.update_layout(
            xaxis=dict(title_text=f"Temperature ({T_units})"),
            yaxis=dict(
                type="log", exponentformat="e", title_text=f"Pressure ({p_units})"
            ),
        )

        return fig

    def plot_point(self, T_units="degK", p_units="Pa", fig=None, **kwargs):
        """Plot point.

        Plot point in the given figure. Function will check for axis units and
        plot the point accordingly.

        Parameters
        ----------
        T_units : str
            Temperature units.
            Default is 'degK'.
        p_units : str
            Pressure units.
            Default is 'Pa'.
        fig : plotly.graph_objects.Figure, optional
            The figure object with the rotor representation.
        kwargs : dict
            Dictionary that will be passed to go.Scatter method.

        Returns
        -------
        fig : plotly.graph_objects.Figure
            The figure object with the rotor representation.
        """
        if fig is None:
            fig = go.Figure()

        p = self.p().to(p_units)
        T = self.T().to(T_units)

        default_values = dict(name="State")

        for k, v in default_values.items():
            kwargs.setdefault(k, v)

        fig.add_trace(
            go.Scatter(
                x=[T.m],
                y=[p.m],
                hovertemplate=f"Temperature ({T_units}): %{{x}}<br>"
                f"Pressure ({p_units}): %{{y}}",
                **kwargs,
            )
        )

        return fig


_WATER_T_TRIPLE = 273.16  # K (physical triple point; cubic EOS return 0.0)


@check_units
def saturate_with_water(fluid, T, p, EOS=None, enhancement_factor=None):
    """Return a water-saturated gas composition at ``(T, p)``.

    Given a dry gas composition, temperature and pressure, computes the
    equilibrium water mole fraction and returns the renormalized wet
    composition dictionary with ``"Water"`` included.

    Parameters
    ----------
    fluid : dict
        Gas composition mapping component names to mole fractions (normalized
        automatically; percentages summing to 100 are accepted). If ``"Water"``
        (or an alias such as ``"H2O"``) is already present, it is stripped with
        a warning and the remaining dry gas is re-saturated.
    T : float, pint.Quantity
        Temperature (K). Must lie between the triple point (273.16 K) and
        critical temperature (647.096 K) of water.
    p : float, pint.Quantity
        Absolute pressure (Pa). Gauge units (e.g. ``barg``, ``psig``) are
        converted using ``ccp.config.AMBIENT_PRESSURE``. Must exceed the water
        saturation pressure at ``T``.
    EOS : str, optional
        Equation of state: ``"REFPROP"``, ``"HEOS"``, ``"PR"``, or ``"SRK"``.
        Default is ``ccp.config.EOS``. Ideal-gas models (``"ideal"``) are not
        supported.
    enhancement_factor : float, optional
        Ratio :math:`E = y_{\\mathrm{H_2O}} p / p_{\\mathrm{sat}}(T)` that
        accounts for non-ideal vapor-phase fugacity and the liquid-phase
        Poynting effect.

        - ``None`` (default): solves the vapor-liquid fugacity balance
          :math:`y_{\\mathrm{H_2O}} = f_{\\mathrm{H_2O}}^L(T, p) / (\\phi_{\\mathrm{H_2O}}^V(T, p, \\mathbf{y}) p)`
          using the selected ``EOS``.
        - ``float`` (e.g. ``1.0`` for ideal Dalton/Raoult saturation
          :math:`y_{\\mathrm{H_2O}} = p_{\\mathrm{sat}}(T) / p`, or a custom
          positive factor): computes
          :math:`y_{\\mathrm{H_2O}} = E \\cdot p_{\\mathrm{sat}}(T) / p`.

    Returns
    -------
    wet_fluid : dict
        Renormalized mole-fraction dictionary preserving the dry component
        keys with ``"Water"`` added (summing to 1.0).

    Notes
    -----
    **Physics and approximations**: The default fugacity balance equates the
    fugacity of water in the gas mixture to that of pure compressed liquid
    water at ``(T, p)``. This captures both the Poynting pressure correction
    and the real-gas mixture fugacity coefficient (including attractive
    interactions with hydrocarbons, CO2 and H2S), and agrees closely with
    REFPROP direct PT flashes and the McKetta-Wehe / GPSA chart. It neglects
    trace gas solubility in the aqueous liquid phase (a ~0.005-0.3% effect for
    sweet natural gas, slightly larger for high-pressure acid gas).

    **EOS limitations**:

    - ``"REFPROP"`` and ``"HEOS"`` use the IAPWS-95 equation for water and
      accurate mixture interaction parameters for natural gas components.
      However, ``"HEOS"`` lacks water binary interaction parameters for some
      components (e.g. propylene, ethylene), and CoolProp's
      ``build_phase_envelope`` often fails for water-containing mixtures under
      ``"HEOS"``.
    - Cubic equations (``"PR"``, ``"SRK"``) without tuned alpha functions and
      binary interaction parameters underpredict pure water vapor pressure by
      13-22% near ambient temperature and significantly overpredict water
      content at high pressure (100+ bar).
    - CoolProp and REFPROP flashes model a single liquid phase (two-phase VLE),
      not three-phase VLLE (vapor + hydrocarbon liquid + separate aqueous
      phase).

    Examples
    --------
    >>> import ccp
    >>> Q_ = ccp.Q_
    >>> dry = {"Methane": 0.9, "Ethane": 0.1}
    >>> wet = ccp.saturate_with_water(dry, T=Q_(36, "degC"), p=Q_(1.42, "bar"))
    >>> round(wet["Water"], 4)
    0.0422
    """
    if not isinstance(fluid, dict) or len(fluid) == 0:
        raise ValueError(
            "fluid must be a non-empty dictionary of component mole fractions."
        )

    if EOS is None:
        EOS = ccp.config.EOS
    if EOS.lower().startswith("ideal"):
        raise ValueError(
            f"saturate_with_water() is not supported with EOS={EOS!r}. "
            "Use a real-gas EOS such as 'REFPROP', 'HEOS', 'PR', or 'SRK'."
        )

    if enhancement_factor is not None:
        enhancement_factor = float(enhancement_factor)
        if not (math.isfinite(enhancement_factor) and enhancement_factor > 0):
            raise ValueError(
                f"enhancement_factor must be finite and greater than 0, got {enhancement_factor}."
            )

    from collections import Counter

    water_canonical = get_name("Water")
    raw_keys = list(fluid.keys())
    canonical_names = [get_name(k) for k in raw_keys]
    fractions = [float(v) for v in fluid.values()]

    if any(not math.isfinite(v) or v < 0 for v in fractions):
        raise ValueError("All fluid mole fractions must be finite and non-negative.")

    if len(set(canonical_names)) < len(canonical_names):
        dupes = [name for name, count in Counter(canonical_names).items() if count > 1]
        raise ValueError(
            f"Repeated components in the fluid dictionary: {dupes}. "
            "Check that different names don't resolve to the same "
            "component (e.g. 'butane' and 'n-butane')."
        )

    total = sum(sorted(fractions))
    if total <= 0:
        raise ValueError("Sum of fluid mole fractions must be greater than 0.")
    if not ((0.95 < total < 1.05) or (95 < total < 105)):
        warn(f"Molar fraction far from 1 or 100% -> Total: {total}")

    dry_keys = []
    dry_names = []
    dry_fracs = []
    for raw_key, name, frac in zip(raw_keys, canonical_names, fractions):
        if name == water_canonical:
            warn(
                f"Fluid already contains Water ({frac:g}); stripping existing "
                "water and re-saturating on a dry basis.",
                UserWarning,
            )
            continue
        dry_keys.append(raw_key)
        dry_names.append(name)
        dry_fracs.append(frac)

    if not dry_names:
        raise ValueError("Cannot saturate pure Water; provide a dry gas composition.")

    dry_total = sum(sorted(dry_fracs))
    if dry_total <= 0:
        raise ValueError("Sum of dry gas mole fractions must be greater than 0.")
    dry_fracs = [f / dry_total for f in dry_fracs]
    normalize_mix(dry_fracs)

    T_K = float(T.to("kelvin").m)
    p_Pa = float(p.to("pascal").m)
    if not (math.isfinite(T_K) and math.isfinite(p_Pa) and p_Pa > 0):
        raise ValueError(f"Invalid state conditions: T={T}, p={p}.")

    water = CP.AbstractState(EOS, "Water")
    T_triple = max(water.Ttriple(), _WATER_T_TRIPLE)
    T_crit = water.T_critical()
    if not (T_triple < T_K < T_crit):
        raise ValueError(
            f"Temperature {T_K:.2f} K is outside the liquid-water range "
            f"({T_triple:.2f} K < T < {T_crit:.2f} K)."
        )

    water.update(CP.QT_INPUTS, 0, T_K)
    psat = water.p()
    if p_Pa <= psat:
        raise ValueError(
            f"Pressure ({p_Pa:.1f} Pa) must be greater than the water saturation "
            f"pressure ({psat:.1f} Pa) at T={T_K:.2f} K."
        )

    if enhancement_factor is not None:
        y_w = enhancement_factor * psat / p_Pa
    else:
        water.specify_phase(CP.iphase_liquid)
        water.update(CP.PT_INPUTS, p_Pa, T_K)
        f_liq = water.fugacity(0)

        fluid_str = "&".join([*dry_names, "Water"])
        try:
            mix = CP.AbstractState(EOS, fluid_str)
        except ValueError as e:
            raise ValueError(
                f"Could not create {EOS!r} mixture with Water ({fluid_str}). "
                "Consider using EOS='REFPROP' or passing enhancement_factor=1.0 "
                "for ideal vapor-pressure saturation."
            ) from e

        water_idx = len(dry_names)
        y_w = min(psat / p_Pa, 0.99)
        mix.specify_phase(CP.iphase_gas)
        for _ in range(50):
            z = [x * (1.0 - y_w) for x in dry_fracs] + [y_w]
            mix.set_mole_fractions(z)
            mix.update(CP.PT_INPUTS, p_Pa, T_K)
            phi_w = mix.fugacity_coefficient(water_idx)
            if not (math.isfinite(phi_w) and phi_w > 0):
                raise ValueError(
                    f"Non-physical water fugacity coefficient ({phi_w}) from "
                    f"EOS={EOS!r} at T={T_K:.2f} K, p={p_Pa:.1f} Pa."
                )
            y_new = f_liq / (phi_w * p_Pa)
            if not (0.0 < y_new < 1.0):
                raise ValueError(
                    f"Computed water mole fraction ({y_new:g}) is outside (0, 1) "
                    f"at T={T_K:.2f} K, p={p_Pa:.1f} Pa with EOS={EOS!r}."
                )
            if abs(y_new - y_w) <= 1e-10 * max(1.0, y_w):
                y_w = y_new
                break
            y_w = y_new
        else:
            raise ValueError(
                f"Water saturation fugacity iteration did not converge with "
                f"EOS={EOS!r} at T={T_K:.2f} K, p={p_Pa:.1f} Pa."
            )

    if not (0.0 < y_w < 1.0):
        raise ValueError(
            f"Computed water mole fraction ({y_w:g}) is outside (0, 1) "
            f"at T={T_K:.2f} K, p={p_Pa:.1f} Pa."
        )

    wet_fracs = [x * (1.0 - y_w) for x in dry_fracs] + [float(y_w)]
    wet_keys = [*dry_keys, "Water"]
    return dict(zip(wet_keys, wet_fracs))


class IdealGasWarning(UserWarning):
    """A state uses the ideal gas model (``EOS="ideal"``).

    The model exists only to replicate studies that assume ideal gas behavior.
    Silence it with
    ``warnings.filterwarnings("ignore", category=ccp.state.IdealGasWarning)``.
    """


_R_MOLAR = Q_(1, "molar_gas_constant").to("joule/(mol kelvin)").m
_P_REF = Q_(1, "atm").to("pascal").m
_T_REF = Q_(25, "degC").to("kelvin").m
_P_DILUTE = Q_(1, "pascal").m  # dilute-gas limit of the viscosity correlations
_T_BOUNDS = (1.0, 1e5)  # search interval of the temperature inversions, K
_K_PREFIX = "ideal:k="

_thread_data = threading.local()


def _parse_ideal_eos(EOS):
    """Return the canonical string and the constant k (or None) of an ideal EOS."""
    if EOS == "ideal":
        return EOS, None
    if EOS.startswith(_K_PREFIX):
        try:
            k = float(EOS[len(_K_PREFIX) :])
        except ValueError:
            k = math.nan
        if 1.0 < k < math.inf:
            return f"{_K_PREFIX}{k!r}", k
    raise ValueError(
        f"Invalid EOS {EOS!r}: use 'ideal' or 'ideal:k=<value>' with a finite k > 1."
    )


def _default_real_eos():
    """EOS of data saved without one, which always holds a real-gas model."""
    if ccp.config.EOS.lower().startswith("ideal"):
        return "REFPROP" if ccp.REFPROP_AVAILABLE else "HEOS"
    return ccp.config.EOS


def _pure_source(name, backend):
    """Pure-component CoolProp backend, cached per thread because it is stateful."""
    sources = vars(_thread_data).setdefault("sources", {})
    source = sources.get((backend, name))
    if source is None:
        source = CP.AbstractState(backend, name)
        source.specify_phase(CP.iphase_gas)
        sources[(backend, name)] = source
    return source


@lru_cache(maxsize=None)
def _ideal_part_backend(name):
    """HEOS when it has the fluid, so results do not depend on REFPROP being there."""
    try:
        _pure_source(name, "HEOS")
    except ValueError:
        if not ccp.REFPROP_AVAILABLE:
            raise ValueError(
                f"{name} needs REFPROP with EOS='ideal' and REFPROP is not installed."
            ) from None
        return "REFPROP"
    return "HEOS"


def _dilute_viscosity(name, T):
    """Viscosity of a pure component at 1 Pa (Pa.s), NaN if no backend has a model."""
    backends = ("HEOS", "REFPROP") if ccp.REFPROP_AVAILABLE else ("HEOS",)
    for backend in backends:
        try:
            source = _pure_source(name, backend)
            source.update(CP.DmolarT_INPUTS, _P_DILUTE / (_R_MOLAR * T), T)
            viscosity = source.viscosity()
        except ValueError:
            continue
        if viscosity > 0.0:
            return viscosity
    return math.nan


def _check_ideal_phase(phase):
    if phase not in (None, False, "gas"):
        raise ValueError(
            f"phase={phase!r} is not available with EOS='ideal': an ideal gas has a "
            "single gas phase."
        )


def _stored(attribute, unit):
    """Accessor of a value stored by :meth:`_IdealGasState.update`."""

    def accessor(self, units=None):
        quantity = Q_(getattr(self, attribute), unit)
        return quantity.to(units) if units else quantity

    return accessor


class _IdealGasState(State):
    """State of an ideal gas, built by ``ccp.State(..., EOS="ideal")``.

    p = rho R T with R = R_molar / M and Z = 1. See :class:`ccp.State`.

    The Cython base class needs a backend, but the carrier selected in
    ``State.__new__`` is never updated or read: every value is computed in
    :meth:`update`. CoolProp methods this class does not implement raise
    NotImplementedError (see the loop after the class).

    Examples
    --------
    >>> import ccp
    >>> s = ccp.State(p=1e5, T=300, fluid={"Nitrogen": 1}, EOS="ideal:k=1.4")
    >>> f"{s.z().m:.3f} {s.rho().m:.4f} {s.kv().m:.3f}"
    '1.000 1.1231 1.400'
    """

    _T = 300.0  # initial guess of the first temperature inversion
    _z = 1.0
    _R_molar = _R_MOLAR

    p = _stored("_p", "pascal")
    T = _stored("_T", "kelvin")
    rho = _stored("_rho", "kilogram/m**3")
    h = _stored("_h", "joule/kilogram")
    s = _stored("_s", "joule/(kelvin kilogram)")
    cp = _stored("_cp", "joule/(kilogram kelvin)")
    cv = _stored("_cv", "joule/(kilogram kelvin)")
    z = _stored("_z", "dimensionless")
    gas_constant = _stored("_R_molar", "joule/(mol kelvin)")
    molar_mass = _stored("_M", "kg/mol")
    speed_sound = _stored("_speed_sound", "m/s")
    dpdv_s = _stored("_dpdv_s", "pascal*kg/m**3")
    dTdp_s = _stored("_dTdp_s", "kelvin/pascal")

    def __init__(
        self, p=None, T=None, h=None, s=None, rho=None, fluid=None, EOS=None, phase=None
    ):
        EOS, self._k = _parse_ideal_eos(ccp.config.EOS if EOS is None else EOS)
        _check_ideal_phase(phase)
        # the parent process has already warned: workers would only add noise
        if parent_process() is None:
            warn(
                "EOS='ideal' assumes Z = 1 and only exists to replicate studies based "
                "on ideal gas behavior. REFPROP (or another real-gas EOS) is much more "
                "accurate and should be preferred for real analyses.",
                IdealGasWarning,
            )
        super().__init__(p=p, T=T, h=h, s=s, rho=rho, fluid=fluid, EOS=EOS, phase="gas")

    def set_mole_fractions(self, fractions):
        """Set up the model. Called once, by ``State.__init__``."""
        names = self._fluid.split("&")
        if min(fractions) < 0.0:
            raise ValueError(f"Negative mole fraction in {dict(zip(names, fractions))}")
        self._components = [
            (name, x, _ideal_part_backend(name))
            for name, x in zip(names, fractions)
            if x > 0.0
        ]
        self._M = sum(
            x * _pure_source(name, backend).molar_mass()
            for name, x, backend in self._components
        )
        self._R = _R_MOLAR / self._M
        self._s_mix = -_R_MOLAR * sum(x * math.log(x) for _, x, _ in self._components)

    def specify_phase(self, phase_index):
        if phase_index != CP.iphase_gas:
            raise ValueError("An ideal gas has a single gas phase.")

    def phase_is_stable(self):
        """Return True: an ideal gas has no other phase."""
        return True

    def Q(self):
        """Return -1, the value CoolProp reports for a single phase."""
        return -1.0

    def _ideal_part(self, T):
        """Return cp, h and s at T and _P_REF, all per unit of mass."""
        if self._k is not None:
            cp = self._k * self._R / (self._k - 1.0)
            return cp, cp * (T - _T_REF), cp * math.log(T / _T_REF)
        rho = _P_REF / (_R_MOLAR * T)
        cp = h = s = 0.0
        for name, x, backend in self._components:
            source = _pure_source(name, backend)
            source.update(CP.DmolarT_INPUTS, rho, T)
            cp += x * source.cp0molar()
            h += x * source.hmolar_idealgas()
            s += x * source.smolar_idealgas()
        cp, h, s = cp / self._M, h / self._M, (s + self._s_mix) / self._M
        if not (cp > self._R and math.isfinite(h) and math.isfinite(s)):
            raise ValueError(f"The ideal-gas heat capacity is not valid at T={T} K.")
        return cp, h, s

    def _solve_T(self, residual):
        return solve_monotone(residual, self._T, *_T_BOUNDS, rtol=1e-12, name="T")

    def _T_from_h(self, h):
        return self._solve_T(lambda T: self._ideal_part(T)[1] - h)

    def _p_from_T_s(self, T, s):
        return _P_REF * math.exp((self._ideal_part(T)[2] - s) / self._R)

    def _flash(self, p=None, T=None, rho=None, h=None, s=None):
        """Return (p, T) from any pair of inputs, in the order of State.update."""
        R = self._R
        if p is not None and T is not None:
            pass
        elif p is not None and rho is not None:
            T = p / (rho * R)
        elif p is not None and h is not None:
            T = self._T_from_h(h)
        elif p is not None and s is not None:
            s_p = s + R * math.log(p / _P_REF)
            T = self._solve_T(lambda T: self._ideal_part(T)[2] - s_p)
        elif rho is not None and s is not None:
            T = self._solve_T(
                lambda T: (
                    self._ideal_part(T)[2] - R * math.log(rho * R * T / _P_REF) - s
                )
            )
            p = rho * R * T
        elif rho is not None and T is not None:
            p = rho * R * T
        elif h is not None and s is not None:
            T = self._T_from_h(h)
            p = self._p_from_T_s(T, s)
        elif T is not None and s is not None:
            p = self._p_from_T_s(T, s)
        elif T is not None and h is not None:
            raise ValueError(
                "h of an ideal gas depends on T only: (T, h) does not define a state."
            )
        return p, T

    def _set_pT(self, p_new, T_new):
        """Fast in-place (p, T) update in SI floats (Pa, K) without Pint overhead."""
        if not (
            math.isfinite(p_new)
            and p_new > 0.0
            and math.isfinite(T_new)
            and T_new > 0.0
        ):
            raise ValueError(f"invalid input p={p_new}, T={T_new}")
        cp_new, h_new, s0_new = self._ideal_part(T_new)
        rho_new = p_new / (self._R * T_new)
        if not (0.0 < p_new < math.inf and 0.0 < rho_new < math.inf):
            raise ValueError(f"out of range: p={p_new} Pa, T={T_new} K")
        k = cp_new / (cp_new - self._R)
        self._p, self._T, self._rho = p_new, T_new, rho_new
        self._h, self._s = h_new, s0_new - self._R * math.log(p_new / _P_REF)
        self._cp, self._cv = cp_new, cp_new - self._R
        self._speed_sound = math.sqrt(k * self._R * T_new)
        self._dpdv_s = -k * p_new * rho_new
        self._dTdp_s = self._R * T_new / (cp_new * p_new)

    def _set_ps(self, p_new, s_new):
        """Fast in-place (p, s) update in SI floats (Pa, J/(kg*K))."""
        if not (math.isfinite(p_new) and p_new > 0.0 and math.isfinite(s_new)):
            raise ValueError(f"invalid input p={p_new}, s={s_new}")
        s_p = s_new + self._R * math.log(p_new / _P_REF)
        T_new = self._solve_T(lambda T: self._ideal_part(T)[2] - s_p)
        self._set_pT(p_new, T_new)

    @check_units
    def update(self, p=None, T=None, rho=None, h=None, s=None, phase=None, **kwargs):
        """Update the state. See :meth:`State.update`.

        (T, h) raises ValueError since h depends on T only.
        """
        _check_ideal_phase(phase)
        given = {
            k: float(v.m)
            for k, v in dict(p=p, T=T, rho=rho, h=h, s=s).items()
            if v is not None
        }
        if len(given) < 2 or set(given) == {"rho", "h"}:
            raise KeyError(f"Update key {list(given)} not implemented")
        try:
            for k, v in given.items():
                if not (math.isfinite(v) and (k in ("h", "s") or v > 0.0)):
                    raise ValueError(f"invalid input {k}={v}")
            p_new, T_new = self._flash(**given)
            self._set_pT(p_new, T_new)
        except (ValueError, OverflowError) as exc:
            raise ValueError(
                f"Could not define state with ccp.State(**{given}, "
                f"fluid={self.fluid}, EOS={self.EOS!r}): {exc}"
            ) from exc

    def viscosity(self, units=None):
        """Dilute-gas viscosity at the state temperature (pascal second).

        Pure-component values at 1 Pa mixed with the Herning-Zipperer rule. NaN,
        with a warning, when a component has no viscosity model: the Reynolds
        number of a point is then NaN and the rest of the point is unaffected,
        unless a Reynolds correction is requested, which then fails to converge.
        """
        num = den = 0.0
        missing = []
        for name, x, backend in self._components:
            mu = _dilute_viscosity(name, self._T)
            if math.isnan(mu):
                missing.append(name)
            weight = x * math.sqrt(_pure_source(name, backend).molar_mass())
            num += weight * mu
            den += weight
        if missing:
            warn(f"No viscosity model for {missing}.", IdealGasWarning)
        viscosity = Q_(num / den, "pascal second")
        return viscosity.to(units) if units else viscosity

    def __reduce__(self):
        # the public class: saved pickles do not depend on this private name
        rebuild, (_, *args) = super().__reduce__()
        return rebuild, (State, *args)

    def __repr__(self):
        return f'{super().__repr__()[:-1]}, EOS="{self.EOS}")'

    def __eq__(self, other):
        return (
            isinstance(other, _IdealGasState)
            and self.EOS == other.EOS
            and super().__eq__(other)
        )

    def __hash__(self):
        return hash((self.EOS, super().__hash__()))


def _unavailable(name):
    def method(self, *args, **kwargs):
        raise NotImplementedError(
            f"{name}() is not available with EOS={self.EOS!r}. Use the ccp.State "
            "properties (p, T, rho, h, s, cp, ...) or a real-gas EOS."
        )

    return method


for _name in (*dir(CP.AbstractState), "get_coolprop_state", "plot_envelope"):
    if not _name.startswith("__") and _name not in vars(_IdealGasState):
        setattr(_IdealGasState, _name, _unavailable(_name))
