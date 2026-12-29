"""Module to define impeller class."""

import csv
import warnings

from itertools import groupby
from pathlib import Path

import numpy as np
import plotly.graph_objects as go
from openpyxl import Workbook
from scipy.interpolate import interp1d, UnivariateSpline, PchipInterpolator
from scipy.optimize import fsolve

from ccp import Q_, State, Point, Curve
from ccp.config.units import _absolute, check_units
from ccp.config.utilities import r_getattr, r_setattr
from ccp.data_io.read_csv import read_data_from_engauge_csv
from ccp.data_io.serializers import Serializable
from ccp.parallel import create_pool
from ccp.point import _check_one_gas_model, _check_single_phase_suction
from ccp.plotly_theme import tableau_colors
from ccp.surrogate import convert_from_gp_surrogate


class ImpellerStateParameter:
    def __init__(self, impeller_state_object, attr):
        self.impeller_state_object = impeller_state_object
        self.attr = attr

    def __call__(self, *args, **kwargs):
        impeller_state_object = self.impeller_state_object
        attr = self.attr
        values = []

        for curve_state in impeller_state_object:
            values.append(getattr(getattr(curve_state, attr)(), "magnitude"))

        units = getattr(getattr(curve_state, attr)(), "units")

        return Q_(values, units)


def impeller_state_parameter(impeller_state_object, attr):
    return ImpellerStateParameter(impeller_state_object, attr)


class ImpellerState:
    def __init__(self, curves_state):
        self.curves_state = curves_state

        for attr in ["p", "T", "h", "s", "rho"]:
            func = impeller_state_parameter(self, attr)
            setattr(self, attr, func)

    def __getitem__(self, item):
        return self.curves_state.__getitem__(item)


class ImpellerPlotFunction:
    def __init__(self, impeller_object, attr):
        self.impeller_object = impeller_object
        self.attr = attr

    @check_units
    def __call__(
        self,
        *args,
        flow_v=None,
        speed=None,
        speed_units="RPM",
        plot_kws=None,
        show_points=False,
        similarity=False,
        **kwargs,
    ):
        """Plot parameter versus volumetric flow.

        You can plot a specific point in the plot giving its flow_v and speed.

        You can choose units with the arguments flow_v_units='...' and
        {attr}_units='...'. For the speed you can use speed_units='...'.

        Parameters
        ----------
        flow_v : pint.Quantity, float, optional
            Volumetric flow (m³/s) for a specific point in the plot.
        speed : pint.Quantity, float, optional
            Speed (rad/s) for a specific point in the plot.
        flow_v_units : str, optional
            Flow units used for the plot. Default is m³/s.
        {attr}_units : str, optional
            Units for the parameter being plotted (e.g. for a head plot we could use
            head_units='J/kg' or head_units='J/g'). Default is SI.
        speed_units : str, optional
            Speed units for the plot. Default is 'RPM'.
        show_points : bool, optional
            If True, the points will be plotted as markers.
        similarity : bool, optional
            If True, the points shows a hover with similarity table and limits for converted values.

        Returns
        -------
        fig : plotly.Figure
            Plotly figure that can be customized.

        Examples
        --------
        >>> import ccp
        >>> imp = ccp.impeller_example()
        >>> fig = imp.head_plot(
        ...    flow_v=5.5,
        ...    speed=900,
        ...    flow_v_units='m³/h',
        ...    head_units='J/kg',
        ...    speed_units='RPM'
        ... )

        """
        impeller_object = self.impeller_object
        attr = self.attr
        fig = kwargs.pop("fig", None)

        if fig is None:
            fig = go.Figure()

        if plot_kws is None:
            plot_kws = {}

        p0 = impeller_object.points[0]
        flow_v_units = kwargs.get("flow_v_units", p0.flow_v.units)

        # store values for surge flow and attr value in lists so that we can plot them
        surge_flow_list = []
        surge_attr_list = []

        if "." in attr:
            attr_str = attr.split(".")[-1]
        else:
            attr_str = attr

        try:
            attr_units = kwargs.get(
                f"{attr_str}_units", r_getattr(impeller_object.curves[0], attr).units
            )
        except AttributeError:
            attr_units = kwargs.get(
                f"{attr_str}_units", r_getattr(impeller_object.curves[0], attr)().units
            )

        color_iterator = iter(tableau_colors)
        for curve in impeller_object.curves:
            color = next(color_iterator)
            fig = r_getattr(curve, attr + "_plot")(
                fig=fig,
                speed_units=speed_units,
                plot_kws=plot_kws,
                color=color,
                show_points=show_points,
                similarity=similarity,
                **kwargs,
            )
            surge_flow_list.append(curve.flow_v[0].to(flow_v_units).m)
            try:
                surge_attr_list.append(r_getattr(curve, attr)[0].to(attr_units).m)
            except (AttributeError, TypeError):
                surge_attr_list.append(r_getattr(curve, attr)()[0].to(attr_units).m)

        if speed:
            color = next(color_iterator)
            current_curve = impeller_object.curve(speed=speed)
            fig = r_getattr(current_curve, attr + "_plot")(
                fig=fig,
                plot_kws=plot_kws,
                color=color,
                speed_units=speed_units,
                show_points=show_points,
                simililarity=similarity,
                **kwargs,
            )

            color = "black"
            if flow_v:
                current_point = impeller_object.point(flow_v=flow_v, speed=speed)
                fig = r_getattr(current_point, attr + "_plot")(
                    fig=fig,
                    speed_units=speed_units,
                    plot_kws=plot_kws,
                    color=color,
                    similarity=similarity,
                    **kwargs,
                )

        # add surge flow and attr values to plot as dotted line
        fig.add_trace(
            go.Scatter(
                x=surge_flow_list,
                y=surge_attr_list,
                mode="lines",
                # gray line with transparency
                line=dict(color="black", dash="dash"),
                showlegend=False,
                opacity=0.3,
            )
        )

        # extra x range
        flow_values = [p.flow_v.to(flow_v_units) for p in impeller_object.points]
        min_flow = min(flow_values)
        max_flow = max(flow_values)
        delta = 0.05 * (max_flow - min_flow)
        fig.update_layout(xaxis=dict(range=[min_flow - delta, max_flow + delta]))

        return fig


def impeller_plot_function(impeller_object, attr):
    return ImpellerPlotFunction(impeller_object, attr)


class CompareImpellerPlotFunction:
    def __init__(self, impeller_object, attr):
        self.impeller_object = impeller_object
        self.attr = attr

    @check_units
    def __call__(
        self,
        other_impeller,
        flow_v=None,
        speed=None,
        speed_units="RPM",
        plot_kws=None,
        **kwargs,
    ):
        """Plot parameter versus volumetric flow.

        You can plot a specific point in the plot giving its flow_v and speed.

        You can choose units with the arguments flow_v_units='...' and
        {attr}_units='...'. For the speed you can use speed_units='...'.

        Parameters
        ----------
        flow_v : pint.Quantity, float, optional
            Volumetric flow (m³/s) for a specific point in the plot.
        speed : pint.Quantity, float, optional
            Speed (rad/s) for a specific point in the plot.
        flow_v_units : str, optional
            Flow units used for the plot. Default is m³/s.
        {attr}_units : str, optional
            Units for the parameter being plotted (e.g. for a head plot we could use
            head_units='J/kg' or head_units='J/g'). Default is SI.
        speed_units : str, optional
            Speed units for the plot. Default is 'RPM'.

        Returns
        -------
        fig : plotly.Figure
            Plotly figure that can be customized.

        Examples
        --------
        >>> import ccp
        >>> imp = ccp.impeller_example()
        >>> other_imp = ccp.impeller_example()
        >>> fig = imp.head_compare(
        ...    other_imp,
        ...    flow_v=5.5,
        ...    speed=900,
        ...    flow_v_units='m³/h',
        ...    head_units='J/kg',
        ...    speed_units='RPM'
        ... )

        """
        impeller_object = self.impeller_object
        attr = self.attr
        fig = kwargs.pop("fig", None)

        if fig is None:
            fig = go.Figure()

        if plot_kws is None:
            plot_kws = {}

        p0 = impeller_object.points[0]
        flow_v_units = kwargs.get("flow_v_units", p0.flow_v.units)

        for curve, color in zip(impeller_object.curves, tableau_colors):
            other_curve = other_impeller.curve(speed=curve.speed)
            fig = r_getattr(other_curve, attr + "_plot")(
                fig=fig, speed_units=speed_units, plot_kws=plot_kws, **kwargs
            )
            # change line to dash
            fig.data[-1].update(
                line=dict(dash="dash", color=color),
                showlegend=False,
            )

        for curve, color in zip(impeller_object.curves, tableau_colors):
            fig = r_getattr(curve, attr + "_plot")(
                fig=fig, speed_units=speed_units, plot_kws=plot_kws, **kwargs
            )
            fig.data[-1].update(line=dict(color=color))

        if speed:
            current_curve = impeller_object.curve(speed=speed)
            fig = r_getattr(current_curve, attr + "_plot")(
                fig=fig, speed_units=speed_units, plot_kws=plot_kws, **kwargs
            )
            if flow_v:
                current_point = impeller_object.point(flow_v=flow_v, speed=speed)
                fig = r_getattr(current_point, attr + "_plot")(
                    fig=fig, speed_units=speed_units, plot_kws=plot_kws, **kwargs
                )

        # extra x range
        flow_values = [p.flow_v.to(flow_v_units) for p in impeller_object.points]
        min_flow = min(flow_values)
        max_flow = max(flow_values)
        delta = 0.05 * (max_flow - min_flow)
        fig.update_layout(xaxis=dict(range=[min_flow - delta, max_flow + delta]))

        return fig


def compare_impeller_plot_function(impeller_object, attr):
    return CompareImpellerPlotFunction(impeller_object, attr)


class Impeller(Serializable):
    """An impeller with a performance map.

    Impeller instance is initialized with the list of points.
    The created instance will hold the dimensional points used in instantiation.
    Curves will be generated from points close in similarity.

    Parameters
    ----------
    points : list
        List with ccp.Point objects.

    Returns
    -------
    impeller : ccp.Impeller
    """

    @check_units
    def __init__(self, points):
        # points are not mutated after construction, so they are shared rather
        # than deep-copied (a deep copy re-flashes every state they hold)
        points_init = list(points)
        _check_one_gas_model(points_init)

        losses_dict = {p.power_losses: p.speed for p in points_init}
        max_losses = max(losses_dict.keys())
        max_losses_speed = losses_dict[max_losses]

        curves = []
        points_update = []
        for speed, grouped_points in groupby(
            sorted(points_init, key=lambda point: point.speed),
            key=lambda point: point.speed,
        ):
            if max_losses.m > 0:
                points = []
                for p in grouped_points:
                    if p.power_losses.m == 0:
                        losses = max_losses * (p.speed / max_losses_speed) ** 2.5
                        p_new = Point(
                            suc=p.suc,
                            disch=p.disch,
                            flow_v=p.flow_v,
                            speed=p.speed,
                            power_losses=losses,
                            b=p.b,
                            D=p.D,
                            extrapolated=p._extrapolated,
                        )
                    else:
                        p_new = p
                    points.append(p_new)
                    points_update.append(p_new)
            else:
                points = [point for point in grouped_points]
                points_update = points_init
            if np.all([p._extrapolated for p in points]) == True:
                extrapolated = True
            else:
                extrapolated = False
            curve = Curve(points, extrapolated)
            curves.append(curve)
            setattr(self, f"curve_{int(curve.speed.magnitude)}", curve)
        self.points = points_update
        self.curves = curves
        self.disch = ImpellerState([c.disch for c in self.curves])

        for attr in [
            "disch.p",
            "disch.T",
            "disch.h",
            "disch.s",
            "disch.rho",
            "head",
            "eff",
            "power",
            "power_shaft",
            "torque",
            "psi",
            "phi",
            "flow_v",
            "flow_m",
            "speed",
        ]:
            values = []
            # for disch.p etc values are defined in _Impeller_State
            if "." not in attr:
                for c in self.curves:
                    param = r_getattr(c, attr)
                    values.append(param.magnitude)
                units = param.units
                r_setattr(self, attr, Q_(values, units))

            r_setattr(self, f"{attr}_plot", impeller_plot_function(self, attr))
            r_setattr(
                self, f"{attr}_compare", compare_impeller_plot_function(self, attr)
            )

    def __getitem__(self, item):
        return self.points.__getitem__(item)

    def __getstate__(self):
        # the interpolated-curve cache is derived data; rebuilt on demand
        return {k: v for k, v in self.__dict__.items() if k != "_curve_cache"}

    def _curve_data(self, speed):
        """Interpolated curve at ``speed`` as arrays, without building points.

        The values of a curve interpolated between two stored curves (flow,
        head, efficiency and the similarity ratios) are linear combinations
        of the stored points' values, so they are computed directly; the
        historical implementation built one ``Point`` per value (a Newton
        solve over flash calculations each) only to read those inputs back.
        A curve extrapolated with the fan law needs one point solve per value
        (the volume-ratio ratio depends on the discharge state), so that case
        builds its points here and reuses them.

        Results are memoised per speed on the impeller (dropped on pickling).

        Parameters
        ----------
        speed : pint.Quantity
            Speed (rad/s).

        Returns
        -------
        data : dict
            ``speed`` and ``power_losses`` (quantities), ``extrapolated``
            (bool), ``flow_v``, ``head``, ``eff``, ``phi_ratio``,
            ``psi_ratio``, ``reynolds_ratio``, ``mach_diff`` and
            ``volume_ratio_ratio`` (numpy arrays in SI units, sorted by flow)
            and ``points`` (the extrapolated points, or None when the curve
            was interpolated).
        """
        # accept a 1-element array (e.g. Impeller.speed for a single-curve map),
        # since numpy >= 2.4 no longer converts those to scalars in CoolProp calls
        if np.ndim(speed.magnitude) > 0:
            speed = Q_(float(np.squeeze(speed.magnitude)), speed.units)
        speed = speed.to("rad/s")
        key = float(speed.magnitude)
        cache = self.__dict__.setdefault("_curve_cache", {})
        if key in cache:
            return cache[key]

        speeds = np.array([curve.speed.magnitude for curve in self.curves])

        # calculate power losses
        power_losses = calculate_power_losses(
            power_losses_ref=self.curves[0].power_losses,
            speed_ref=self.curves[0].speed,
            speed=speed,
        )

        closest_curves_idxs = find_closest_speeds(speeds, speed.magnitude)
        curves = [
            self.curves[closest_curves_idxs[0]],
            self.curves[closest_curves_idxs[1]],
        ]

        # if curve was extrapolated from two other curves extrapolated is true
        if np.all([p._extrapolated for p in curves[0].points]) or np.all(
            [p._extrapolated for p in curves[1].points]
        ):
            extrapolated = True
        elif speed.m >= curves[0].speed.m and speed.m <= curves[1].speed.m:
            extrapolated = False
        else:
            extrapolated = True

        p0 = self.points[0]
        number_of_points = len(curves[0])

        # the curve the fan law is applied to, or None to interpolate
        if extrapolated and speed.m > curves[1].speed.m:
            # The extrapolated curve is above the maximum speed of the performance map
            base_curve = curves[1]
        elif extrapolated and speed.m < curves[0].speed.m:
            # The extrapolated curve is below the minimum speed of the performance map
            base_curve = curves[0]
        elif len(speeds) == 1:  # Only one curve
            base_curve = curves[0]
        else:
            base_curve = None

        ratio_names = [
            "phi_ratio",
            "psi_ratio",
            "reynolds_ratio",
            "mach_diff",
            "volume_ratio_ratio",
        ]
        data = dict(speed=speed, power_losses=power_losses, extrapolated=extrapolated)
        if base_curve is not None:
            points = extrapolated_curve(
                base_curve, speed, number_of_points, p0, power_losses, extrapolated
            )
            points = sorted(points, key=lambda p: p.flow_v)
            data["points"] = points
            data["flow_v"] = np.array([p.flow_v.m for p in points])
            data["head"] = np.array([p.head.m for p in points])
            data["eff"] = np.array([p.eff.m for p in points])
            for name in ratio_names:
                data[name] = np.array([getattr(p, name).m for p in points])
        else:
            # interpolate_between_curves without the points
            speed_range = curves[1].speed.m - curves[0].speed.m
            factor_0 = (speed.m - curves[0].speed.m) / speed_range
            factor_1 = (curves[1].speed.m - speed.m) / speed_range
            columns = {name: [] for name in ["flow_v", "head", "eff"] + ratio_names}
            for i in range(number_of_points):
                c0 = curves[0][i]
                c1 = curves[1][i]
                flow_eff, eff = get_interpolated_values(
                    factor_0, factor_1, c0.flow_v.m, c0.eff.m, c1.flow_v.m, c1.eff.m
                )
                flow_head, head = get_interpolated_values(
                    factor_0, factor_1, c0.flow_v.m, c0.head.m, c1.flow_v.m, c1.head.m
                )
                columns["flow_v"].append((flow_eff + flow_head) / 2)
                columns["head"].append(head)
                columns["eff"].append(eff)
                for name in ratio_names:
                    columns[name].append(
                        factor_1 * getattr(c0, name).m + factor_0 * getattr(c1, name).m
                    )
            order = np.argsort(columns["flow_v"])
            for name, values in columns.items():
                data[name] = np.array(values)[order]
            data["points"] = None

        cache[key] = data
        return data

    def __eq__(self, other):
        if isinstance(other, self.__class__):
            points_other = sorted(other.points, key=lambda x: x.flow_v)
            points_self = sorted(self.points, key=lambda x: x.flow_v)
            if len(points_other) != len(points_self):
                return False
            else:
                return points_other == points_self

    def __hash__(self):
        points_sorted = tuple(sorted(self.points, key=lambda x: x.flow_v))
        return hash(points_sorted)

    @check_units
    def point(self, flow_v=None, flow_m=None, speed=None):
        """Calculate specific point in the performance map.

        Given a volumetric flow and a speed this method will calculate a point in the
        impeller map according to these arguments.

        Parameters
        ----------
        flow_v : pint.Quantity, float
            Volumetric flow (m³/s).
        flow_m : pint.Quantity, float
            Mass flow (kg/s).
        speed : pint.Quantity, float
            Speed (rad/s).

        Returns
        -------
        point : ccp.Point
            Point in the performance map.
        """

        # check if speed and flow are defined
        if speed is None:
            raise ValueError("Speed must be defined.")
        if flow_v is None and flow_m is None:
            raise ValueError("Either flow_v or flow_m must be defined.")

        # interpolated curve as arrays (memoised): no intermediate points
        current_curve = self._curve_data(speed)
        p0 = self.points[0]
        if flow_m:
            flow_v = p0.suc.v() * flow_m
        flow_v = flow_v.to("m**3/s")
        curve_flow_v = current_curve["flow_v"]
        curve_head = current_curve["head"]
        curve_eff = current_curve["eff"]

        func_head = interp1d(curve_flow_v, curve_head, fill_value="extrapolate")
        func_eff = interp1d(curve_flow_v, curve_eff, fill_value="extrapolate")

        # interpolate similarity parameters for converted points
        ratio_names = ["phi_ratio", "psi_ratio", "reynolds_ratio", "volume_ratio_ratio"]
        if not np.all(
            np.concatenate([current_curve[name] for name in ratio_names]) == 1
        ) or not np.all(current_curve["mach_diff"] == 0):
            converted_curve = True
            ratio_funcs = {
                name: interp1d(
                    curve_flow_v, current_curve[name], fill_value="extrapolate"
                )
                for name in ratio_names + ["mach_diff"]
            }
        else:
            converted_curve = False

        min_flow_v = Q_(curve_flow_v[0], "m**3/s")
        max_flow_v = Q_(curve_flow_v[-1], "m**3/s")
        if flow_v < min_flow_v or max_flow_v < flow_v:
            warnings.warn(
                f"Expected point is being extrapolated.\n"
                f"Interpolation limits: {min_flow_v:.3f~P} ~ {max_flow_v:.3f~P}\n"
                f"Expected point flow: {flow_v:.3f~P}"
            )
            extrapolated = True
        elif current_curve["extrapolated"]:
            extrapolated = True
        else:
            extrapolated = False

        # last point of the curve (highest flow)
        last_head = curve_head[-1]
        last_eff = curve_eff[-1]
        last_flow_v = curve_flow_v[-1]
        flow_at_min_head = (np.log(last_head + np.exp(4 * max_flow_v.m))) / 4
        flow_at_min_eff = (np.log(last_eff + np.exp(4 * max_flow_v.m))) / 4

        # Extrapolation code for choke region
        if flow_v <= max_flow_v:
            head = float(func_head(flow_v.m))
        elif flow_v.m < flow_at_min_head:
            head = round(
                last_head + np.exp(4 * last_flow_v) - np.exp(4 * flow_v.m),
                2,
            )
        else:
            head = 0.001

        if flow_v <= max_flow_v:
            eff = float(func_eff(flow_v.m))
        elif flow_v.m < flow_at_min_eff:
            eff = round(
                last_eff + np.exp(4 * last_flow_v) - np.exp(4 * flow_v.m),
                2,
            )
        else:
            eff = round(
                last_eff + np.exp(4 * flow_at_min_eff) - np.exp(4 * flow_at_min_eff),
                2,
            )

        # interpolate similarity parameters for converted curves
        if flow_v >= min_flow_v and flow_v <= max_flow_v and converted_curve:
            phi_ratio = float(ratio_funcs["phi_ratio"](flow_v.m))
            psi_ratio = float(ratio_funcs["psi_ratio"](flow_v.m))
            reynolds_ratio = float(ratio_funcs["reynolds_ratio"](flow_v.m))
            mach_diff = float(ratio_funcs["mach_diff"](flow_v.m))
            volume_ratio_ratio = float(ratio_funcs["volume_ratio_ratio"](flow_v.m))
        else:
            phi_ratio = None
            psi_ratio = None
            reynolds_ratio = None
            mach_diff = None
            volume_ratio_ratio = None
        power_losses = current_curve["power_losses"]

        point = Point(
            suc=p0.suc,
            head=head,
            eff=eff,
            flow_v=flow_v,
            speed=current_curve["speed"],
            b=p0.b,
            D=p0.D,
            power_losses=power_losses,
            phi_ratio=phi_ratio,
            psi_ratio=psi_ratio,
            reynolds_ratio=reynolds_ratio,
            mach_diff=mach_diff,
            volume_ratio_ratio=volume_ratio_ratio,
            extrapolated=extrapolated,
        )

        return point

    @check_units
    def curve(self, speed=None):
        """Calculate specific point in the performance map.

        Given a speed this method will calculate a curve in the
        impeller map according to these arguments.

        Parameters
        ----------
        speed : pint.Quantity, float
            Speed (rad/s).

        Returns
        -------
        curve : ccp.Curve
            Point in the performance map.
        """
        data = self._curve_data(speed)
        if "curve" in data:
            return data["curve"]
        extrapolated = data["extrapolated"]
        if data["points"] is not None:
            # fan-law extrapolation: the points were built by _curve_data
            points = data["points"]
        else:
            # interpolated between two curves: build the points from the
            # interpolated values (one head/eff solve per point)
            p0 = self.points[0]
            points = [
                Point(
                    suc=p0.suc,
                    head=data["head"][i],
                    eff=data["eff"][i],
                    flow_v=data["flow_v"][i],
                    speed=data["speed"],
                    power_losses=data["power_losses"],
                    b=p0.b,
                    D=p0.D,
                    phi_ratio=data["phi_ratio"][i],
                    psi_ratio=data["psi_ratio"][i],
                    volume_ratio_ratio=data["volume_ratio_ratio"][i],
                    reynolds_ratio=data["reynolds_ratio"][i],
                    mach_diff=data["mach_diff"][i],
                    extrapolated=extrapolated,
                )
                for i in range(len(data["flow_v"]))
            ]

        curve = Curve(points, extrapolated)
        data["curve"] = curve
        return curve

    @classmethod
    def convert_from(
        cls, original_impeller, suc=None, find="speed", speed=None, method="similarity"
    ):
        """Convert performance map from an impeller.

        Points are converted in a multiprocessing pool. Set
        ccp.config.PARALLEL = False (or CCP_PARALLEL=0) to run serially and
        ccp.config.POOL_SIZE (or CCP_POOL_SIZE) to limit worker processes.

        Parameters
        ----------
        original_impeller : ccp.Impeller, list
            The original impeller.
            A list of impeller can also be passed. In this case the curves will be
            converted based on the impeller with the closest suction speed of sound
            to the new suction condition.
            For ``method="gp_surrogate"`` a list is preferred (one impeller per measured
            suction/case): the surrogate is fit on the points of *all* the supplied maps.
        suc : ccp.State
            The new suction condition to which we want to convert to.
        find : str, optional
            The method in which the curves will be converted.
            For now only 'speed' is implemented, which means that, based on volume ratio,
            we calculate new values of speed for each curve and the respective discharge
            condition.
            Ignored when ``method="gp_surrogate"``.
        speed : float, pint.Quantity, str, optional
            Desired speed. If find="speed", this can be None or 'same' to keep the same
            speed values available in the original_impeller.
            For ``method="gp_surrogate"``: a number / ``pint.Quantity`` produces a single
            curve at that speed; ``None`` or ``"same"`` uses the speed lines of the most
            complete supplied map (the impeller with the most curves).
        method : str, optional
            Conversion method. Defaults to ``"similarity"``.

            - ``"similarity"``: physics similarity rescaling of the source map (the
              behaviour described above), unchanged.
            - ``"gp_surrogate"``: fit a Gaussian-process surrogate
              ``psi, eff = f(phi, M_tip)`` over the points of all supplied measured
              map(s) and re-dimensionalize it at ``suc``. The model is refit on every
              call (no persistence). Useful when several measured maps are available and
              for dense/supercritical suctions where the similarity flash diverges.
              Requires scikit-learn.

        Returns
        -------
        converted_impeller : ccp.Impeller
            The new impeller with the converted performance map for the required
            suction condition.

        Examples
        --------
        >>> import ccp
        >>> imp = ccp.impeller_example()
        >>> new_suc = imp.points[0].suc
        >>> converted = ccp.Impeller.convert_from(imp, suc=new_suc, speed="same")

        Fit a surrogate on a machine's measured maps and convert:

        >>> converted = ccp.Impeller.convert_from(  # doctest: +SKIP
        ...     [imp_case_a, imp_case_b, imp_case_c],
        ...     suc=new_suc,
        ...     method="gp_surrogate",
        ... )
        """
        if method == "gp_surrogate":
            return convert_from_gp_surrogate(
                cls, original_impeller, suc=suc, speed=speed
            )
        if method != "similarity":
            raise ValueError(
                f"unknown method {method!r}; expected 'similarity' or 'gp_surrogate'"
            )

        all_converted_points = []
        if isinstance(original_impeller, list):
            speed_sound_diff = []
            for impeller in original_impeller:
                speed_sound_diff.append(
                    impeller.points[0].suc.speed_sound().m - suc.speed_sound().m
                )
            original_impeller = original_impeller[np.argmin(np.abs(speed_sound_diff))]

        if suc is not None:
            _check_single_phase_suction(suc)

        # Collect all converter arguments from all curves. Workers receive a
        # scalar snapshot of each original point rather than the point itself:
        # unpickling a point re-flashes its three states and switches the
        # REFPROP mixture to the original fluid, which cost more than the
        # conversion work of a task.
        all_converter_args = []
        curve_lengths = []
        for curve in original_impeller.curves:
            converter_args = [(_PointRecord(p), suc, find) for p in curve]
            all_converter_args.extend(converter_args)
            curve_lengths.append(len(converter_args))

        # Convert all points in parallel using a single pool
        with create_pool(tasks=len(all_converter_args)) as pool:
            all_converted = pool.map(converter, all_converter_args)

        # Split results back into curves and apply speed correction
        start_idx = 0
        for curve_len in curve_lengths:
            converted_points = all_converted[start_idx : start_idx + curve_len]

            if speed is None or speed == "same":
                speed_mean = np.mean([p.speed.magnitude for p in converted_points])
            else:
                speed_mean = speed

            converted_points = [
                Point.convert_from(
                    p,
                    suc=p.suc,
                    find="volume_ratio",
                    speed=speed_mean,
                )
                for p in converted_points
            ]

            all_converted_points += converted_points
            start_idx += curve_len

        converted_impeller = cls(all_converted_points)
        if speed == "same":
            all_converted_points = []
            for curve in original_impeller.curves:
                converted_curve = converted_impeller.curve(curve.speed)
                all_converted_points += converted_curve.points

            converted_impeller = cls(all_converted_points)

        return converted_impeller

    def _calc_new_points(self):
        """Calculate new dimensional points based on the suction condition."""
        #  keep volume ratio constant
        all_points = []
        for curve in self.curves:
            new_points = []
            for point in curve:
                new_points.append(self._calc_from_non_dimensional(point))

            speed_mean = np.mean([p.speed.magnitude for p in new_points])

            new_points = [
                self._calc_from_speed(p, Q_(speed_mean, p.speed.units))
                for p in new_points
            ]

            all_points += new_points

        self.new = self.__class__(
            all_points,
            b=self.b,
            D=self.D,
            _suc=self.new_suc,
            _flow_v=self.flow_v,
            _speed=self.speed,
        )

    def export_to_excel(self, path_name=None):
        """Export curves to excel file."""
        wb = Workbook()
        for curve in self.curves:
            sheet_name = f"{curve.speed.to('RPM'):.0f~P}"
            ws = wb.create_sheet(sheet_name)
            for i, p in enumerate(curve):
                i += 1  # openpyxl index
                if i == 1:
                    ws.cell(row=i, column=1, value="Flow (m**3/s)")
                    ws.cell(row=i, column=2, value="Head (kJ/kg)")
                    ws.cell(row=i, column=3, value="Efficiency (%)")
                else:
                    ws.cell(row=i, column=1, value=p.flow_v.magnitude)
                    ws.cell(row=i, column=2, value=p.head.to("kJ/kg").magnitude)
                    ws.cell(row=i, column=3, value=p.eff.magnitude * 100)

        if path_name is None:
            file_name = f"{self.suc.p().to('bar'):.0f~P}.xlsx"
            file_name = file_name.replace(" ", "-")
            path_name = Path.cwd() / file_name

        wb.save(str(path_name))

    @classmethod
    def load_from_dict(
        cls,
        suc,
        head_curves=None,
        eff_curves=None,
        power_curves=None,
        power_shaft_curves=None,
        pressure_ratio_curves=None,
        disch_p_curves=None,
        disch_T_curves=None,
        b=Q_(0.005, "m"),
        D=Q_(0.5, "m"),
        number_of_points=10,
        flow_units="m**3/s",
        flow_units_head=None,
        flow_units_eff=None,
        flow_units_power=None,
        flow_units_power_shaft=None,
        flow_units_pressure_ratio=None,
        flow_units_disch_p=None,
        flow_units_disch_T=None,
        head_units="J/kg",
        eff_units="dimensionless",
        pressure_ratio_units="dimensionless",
        disch_p_units="Pa",
        disch_T_units="degK",
        power_units="W",
        power_shaft_units="W",
        power_losses_units="W",
        speed_units="RPM",
    ):
        """Create points from dict object.

        Points are created in a multiprocessing pool. Set
        ccp.config.PARALLEL = False (or CCP_PARALLEL=0) to run serially and
        ccp.config.POOL_SIZE (or CCP_POOL_SIZE) to limit worker processes.

        In this case the dict is in the following format:

        curve = {
            '10000': {
                'x1': [list with flow values],
                'x2': [list with head or eff values]
                'x3': power losses value},
            ...}
        Where 10000 is the speed for that curve.

        suc : ccp.State
            Suction state.
        head_curves : dict
            Dict with head/flow values.
        eff_curves : dict
            Dict with eff/flow values.
        power_curves : dict
            Dict with power/flow values.
        b : float, pint.Quantity
            Impeller width at the outer blade diameter (m).
        D : float, pint.Quantity
            Impeller outer diameter (m).
        number_of_points : int
            Number of points that will be interpolated.
        flow_units : str
            Flow units used in the dict.
        flow_units_head: str
            Flow units used in the dict for head curves.
            Only needed when flow units for head curve differs from other curves.
        flow_units_eff: str
            Flow units used  in the dict for efficiency curves.
            Only needed when flow units for efficiency curve differs from other curves.
        flow_units_power: str
            Flow units used  in the dict for power curves.
            Only needed when flow units for power curve differs from other curves.
        flow_units_power_shaft: str
            Flow units used in the dict for shaft power curves.
            Only needed when flow units for power curve differs from other curves.
        flow_units_pressure_ratio: str
            Flow units used  in the dict for pressure ratio curves.
            Only needed when flow units for efficiency curve differs from other curves.
        flow_units_disch_p: str
            Flow units used  in the dict for discharge pressure curves.
            Only needed when flow units for discharge pressure curve differs from other curves.
        flow_units_disch_T: str
            Flow units used  in the dict for discharge Temperature curves.
            Only needed when flow units for efficiency curve differs from other curves.
        head_units : str
            Head units used in the dict.
            If the curve head units are in meter you can use: head_units="m*g0".
        eff_units : str
            Dimensionless.
        power_units : str
            Power units used in the dict.
        power_shaft_units : str
            Shaft power units used in the dict.
        power_losses_units : str
            Mechanical power losses units used in the dict.
        pressure_ratio_units : str
            Pressure ratio units used in the dict.
        disch_p_units : str
            Discharge pressure units used in the dict.
        disch_T_units : str
            Discharge temperature units used in the dict.
        speed_units : str
            Speed units used in the dict.
        """
        # define if we have volume or mass flow
        args = locals().copy()

        flow_type = "volumetric"
        if list(Q_(1, flow_units).dimensionality.keys())[0] == "[mass]":
            flow_type = "mass"

        points = []

        curves = {}
        for k, v in args.items():
            if "curves" in k and v is not None:
                name_split = k.split("_")
                try:
                    curve_name = "_".join(name_split[:-1])
                except TypeError:
                    curve_name = name_split[0]
                curves[curve_name] = v

        parameters = list(curves)
        speeds = list(curves[parameters[0]])

        for param in parameters:
            if not args[f"flow_units_{param}"]:
                args[f"flow_units_{param}"] = flow_units

        flow_units_list = {
            f"flow_units_{param}": (
                "mass"
                if list(Q_(1, args[f"flow_units_{param}"]).dimensionality.keys())[0]
                == "[mass]"
                else "volumetric"
            )
            for param in parameters
        }

        if "eff" in curves:
            if max(curves["eff"][speeds[0]]["x2"]) > 1:
                for speed in speeds:
                    curves["eff"][speed]["x2"] = [
                        i / 100 for i in curves["eff"][speed]["x2"]
                    ]

        # create interpolated curves
        curves_interpolated = {}
        # dict to hold interpolated values for specific x values
        points_interpolated = {}

        for speed in speeds:
            min_x = 0
            max_x = 1e20
            # get min and max flow
            for n, curve in enumerate(curves):
                if n == 0:
                    power_losses = curves[curve][speed]["x3"]
                else:
                    if power_losses != curves[curve][speed]["x3"]:
                        raise ValueError(
                            f"There should be the same power losses values, for the same speed. \n"
                            f"Currently we have different values for {speed.to(speed_units):.2f~P} "
                            f"{speed_units}. \n"
                            "Please check and try again."
                        )
                if flow_units_list[f"flow_units_{curve}"] != flow_type:
                    if flow_units_list[f"flow_units_{curve}"] == "mass":
                        flow_curve = [
                            Q_(flow, args[f"flow_units_{curve}"]) / suc.rho()
                            for flow in curves[curve][speed]["x1"]
                        ]
                        curves[curve][speed]["x1"] = [
                            flow.to(flow_units).m for flow in flow_curve
                        ]
                    else:
                        flow_curve = [
                            Q_(flow, args[f"flow_units_{curve}"]) * suc.rho()
                            for flow in curves[curve][speed]["x1"]
                        ]
                        curves[curve][speed]["x1"] = [
                            flow.to(flow_units).m for flow in flow_curve
                        ]
                else:
                    flow_curve = [
                        Q_(flow, args[f"flow_units_{curve}"])
                        for flow in curves[curve][speed]["x1"]
                    ]
                    curves[curve][speed]["x1"] = [
                        flow.to(flow_units).m for flow in flow_curve
                    ]
                if curves[curve][speed]["x1"][0] > min_x:
                    min_x = curves[curve][speed]["x1"][0]
                if curves[curve][speed]["x1"][-1] < max_x:
                    max_x = curves[curve][speed]["x1"][-1]

            points_x = np.linspace(min_x, max_x, number_of_points)

            for curve in curves:
                curves_interpolated[curve] = {}
                points_interpolated[curve] = {}

                curves_interpolated[curve][speed] = PchipInterpolator(
                    curves[curve][speed]["x1"],
                    curves[curve][speed]["x2"],
                    extrapolate=True,
                )
                points_interpolated[curve][speed] = curves_interpolated[curve][speed](
                    points_x
                )

            args_list = []

            for flow, param0, param1 in zip(
                points_x,
                points_interpolated[parameters[0]][speed],
                points_interpolated[parameters[1]][speed],
            ):
                arg_dict = {
                    "suc": suc,
                    "speed": Q_(float(speed), speed_units),
                    # disch_p can be in a gauge unit
                    parameters[0]: _absolute(
                        Q_(param0, args[f"{parameters[0]}_units"])
                    ),
                    parameters[1]: _absolute(
                        Q_(param1, args[f"{parameters[1]}_units"])
                    ),
                    "power_losses": Q_(power_losses, power_losses_units),
                    "b": b,
                    "D": D,
                }
                if flow_type == "volumetric":
                    arg_dict["flow_v"] = Q_(flow, flow_units)
                elif flow_type == "mass":
                    arg_dict["flow_m"] = Q_(flow, flow_units)
                args_list.append(arg_dict)

            _check_single_phase_suction(suc)
            with create_pool() as pool:
                points += pool.map(create_points_parallel, args_list)

        return cls(points)

    @classmethod
    def load_from_dict_isis(
        cls,
        suc,
        head_curves,
        eff_curves,
        b=Q_(0.005, "m"),
        D=Q_(0.5, "m"),
        number_of_points=10,
        flow_units="m**3/s",
        head_units="J/kg",
        speed_units="RPM",
    ):
        """Create points from dict object available in the ISIS platform.

        The dict is in the following format::

            head_curves_dict = {
                "CURVES": [
                    {
                        "z": 11373,
                        "points": [
                            {"x": 94529, "y": 148.586},
                            {"x": 98641, "y": 148.211},
                            {"x": 101554, "y": 147.837},
                            ...
                        ],
                    },
                    ...
                ]
            }

        Where z is the speed and each point is described as a dict with x and y
        pair where x is the flow and y is the head or eff.

        suc : ccp.State
            Suction state.
        head_curves : dict
            Dict with head/flow curves.
        eff_curves : dict
            Dict with eff/flow curves.
        b : float, pint.Quantity
            Impeller width at the outer blade diameter (m).
        D : float, pint.Quantity
            Impeller outer diameter (m).
        number_of_points : int
            Number of points that will be interpolated.
        flow_units : str
            Flow units used in the dict.
        head_units : str
            Head units used in the dict.
            If the curve head units are in meter you can use: head_units="m*g0".
        speed_units : str
            Speed units used in the dict.

        Examples
        --------
        >>> import ccp
        >>> head_curves_dict = {
        ...    "CURVES": [
        ...        {
        ...            "z": 11373,
        ...            "points": [
        ...                {"x": 94529, "y": 148.586},
        ...                {"x": 98641, "y": 148.211},
        ...                {"x": 101554, "y": 147.837},
        ...            ],
        ...        },
        ...    ]
        ... }
        >>> eff_curves_dict = {
        ...    "CURVES": [
        ...        {
        ...            "z": 11373,
        ...            "points": [
        ...                {"x": 94529, "y": 82.767},
        ...                {"x": 98641, "y": 82.520},
        ...                {"x": 101554, "y": 82.270},
        ...            ],
        ...        },
        ...    ]
        ... }
        >>> composition_fd = dict(
        ...    n2=0.4,
        ...    co2=0.22,
        ...    methane=92.11,
        ...    ethane=4.94,
        ...    propane=1.71,
        ...    ibutane=0.24,
        ...    butane=0.3,
        ...    ipentane=0.04,
        ...    pentane=0.03,
        ...    hexane=0.01,
        ... )
        >>> suc_fd = State(p=Q_(3876, "kPa"), T=Q_(11, "degC"), fluid=composition_fd)
        >>> imp = ccp.Impeller.load_from_dict_isis(
        ...    suc=suc_fd,
        ...    head_curves=head_curves_dict,
        ...    eff_curves=eff_curves_dict,
        ...    b=Q_(10.6, "mm"),
        ...    D=Q_(390, "mm"),
        ...    number_of_points=6,
        ...    flow_units="kg/h",
        ...    head_units="kJ/kg",
        ... )  # doctest: +SKIP
        """
        # change dict format from isis to that handled by the ccp method.

        head_curve_ccp = {}
        for head_curve in head_curves["CURVES"]:
            speed = str(head_curve["z"])
            x = []
            y = []
            for point in head_curve["points"]:
                x.append(point["x"])
                y.append(point["y"])

            head_curve_ccp[speed] = {}
            head_curve_ccp[speed]["x1"] = x
            head_curve_ccp[speed]["x2"] = y
            head_curve_ccp[speed]["x3"] = 0

        eff_curve_ccp = {}
        for eff_curve in eff_curves["CURVES"]:
            speed = str(eff_curve["z"])
            x = []
            y = []
            for point in eff_curve["points"]:
                x.append(point["x"])
                y.append(point["y"])

            eff_curve_ccp[speed] = {}
            eff_curve_ccp[speed]["x1"] = x
            eff_curve_ccp[speed]["x2"] = y
            eff_curve_ccp[speed]["x3"] = 0

        return cls.load_from_dict(
            suc=suc,
            b=b,
            D=D,
            head_curves=head_curve_ccp,
            eff_curves=eff_curve_ccp,
            number_of_points=number_of_points,
            flow_units=flow_units,
            head_units=head_units,
            speed_units=speed_units,
        )

    @classmethod
    def load_from_engauge_csv(
        cls,
        suc,
        curve_name,
        curve_path,
        b=Q_(0.005, "m"),
        D=Q_(0.5, "m"),
        number_of_points=10,
        flow_units="m**3/s",
        flow_units_head=None,
        flow_units_eff=None,
        flow_units_power=None,
        flow_units_power_shaft=None,
        flow_units_pressure_ratio=None,
        flow_units_disch_p=None,
        flow_units_disch_T=None,
        head_units="J/kg",
        eff_units="dimensionless",
        power_units="W",
        power_shaft_units="W",
        power_losses_units="W",
        pressure_ratio_units="dimensionless",
        disch_p_units="Pa",
        disch_T_units="degK",
        speed_units="RPM",
        **kwargs,
    ):
        """Convert points from csv generated by engauge to csv with 6 points at same flow for use on hysys.

        The csv files should be generated with engauge with the following procedure:
        First, copy the image of the curve to your clipboard, then inside engauge digitizer:
            - Edit -> Paste as new
            - Name each curve with their respective speed value (e.g. 10322);
            - If the curve is for shaft power, you can add the power loss next to the speed value (e.g. 10322, 82);
            - On Axis Point -> add 3 reference points
            - Select the curve (e.g. 10322 would be the curve for 10322 RPM)
            - Select the points using the segment fill tool;
            - Select the next curve and points...
            - Settings -> Export Setup -> Select:
            - Raws X's and Y's ; One curve on each line
        Files should be saved with the following convention:
            - <curve-name>-head.csv
            - <curve-name>-eff.csv

        suc : ccp.State
            Suction state.
        curve_path : pathlib.Path
            Path to the curves.
        curve_name : str
            Name for head and efficiency curve.
            Curves should have names <curve_name>-head.csv and <curve-name>-eff.csv.
        b : float, pint.Quantity
            Impeller width at the outer blade diameter (m).
        D : float, pint.Quantity
            Impeller outer diameter (m).
        number_of_points : int
            Number of points that will be interpolated.
        flow_units : str
            Flow units used when extracting data with engauge.
        flow_units_head: str
            Flow units used when extracting data with engauge for head curves.
            Only needed when flow units for head curve differs from other curves.
        flow_units_eff: str
            Flow units used when extracting data with engauge for efficiency curves.
            Only needed when flow units for efficiency curve differs from other curves.
        flow_units_power: str
            Flow units used when extracting data with engauge for power curves.
            Only needed when flow units for power curve differs from other curves.
        flow_units_power_shaft: str
            Flow units used when extracting data with engauge for shaft power curves.
            Only needed when flow units for power curve differs from other curves.
        flow_units_pressure_ratio: str
            Flow units used when extracting data with engauge for pressure ratio curves.
            Only needed when flow units for power curve differs from other curves.
        flow_units_disch_T: str
            Flow units used when extracting data with engauge for discharge temperature curves.
            Only needed when flow units for efficiency curve differs from other curves.
        head_units : str
            Head units used when extracting data with engauge.
            If the curve head units are in meter you can use: head_units="m*g0".
        eff_units : str
            Dimensionless.
        power_units : str
            Power units used when extracting data with engauge.
        power_shaft_units : str
            Shaft power units used when extracting data with engauge.
        power_losses_units : str
            Power losses units used when extracting data with engauge.
        pressure_ratio_units : str
            Pressure ratio units used when extracting data with engauge.
        disch_T_units : str
            Discharge temperature units used when extracting data with engauge.
        speed_units : str
            Speed units used when extracting data with engauge.
        """
        curves_path_dict = {}

        for param in [
            "head",
            "eff",
            "power",
            "power_shaft",
            "pressure_ratio",
            "disch_p",
            "disch_T",
        ]:
            param_path = curve_path / (curve_name + f"-{param}.csv")
            if param_path.is_file():
                curves_path_dict[f"{param}_curves"] = read_data_from_engauge_csv(
                    param_path
                )

        if len(curves_path_dict) != 2:
            raise ValueError(
                f"There should be 2 curves, currently we have: \n"
                f" {[curve.removesuffix('_curves') for curve in curves_path_dict.keys()]}\n"
                "Please check the file names and path and try again."
            )

        return cls.load_from_dict(
            suc=suc,
            b=b,
            D=D,
            number_of_points=number_of_points,
            flow_units=flow_units,
            head_units=head_units,
            power_units=power_units,
            power_shaft_units=power_shaft_units,
            power_losses_units=power_losses_units,
            flow_units_head=flow_units_head,
            flow_units_eff=flow_units_eff,
            flow_units_power=flow_units_power,
            flow_units_power_shaft=flow_units_power_shaft,
            flow_units_pressure_ratio=flow_units_pressure_ratio,
            flow_units_disch_p=flow_units_disch_p,
            flow_units_disch_T=flow_units_disch_T,
            eff_units=eff_units,
            speed_units=speed_units,
            pressure_ratio_units=pressure_ratio_units,
            disch_p_units=disch_p_units,
            disch_T_units=disch_T_units,
            **curves_path_dict,
        )

    def to_dict(self):
        """Return a dict representation of the impeller.

        Returns
        -------
        dict
            Dict with a "points" key mapping to the dict representation
            (:meth:`ccp.Point.to_dict`) of each point in the impeller.
        """
        return {
            "points": {
                f"point{i}": point.to_dict() for i, point in enumerate(self.points)
            }
        }

    @classmethod
    def from_dict(cls, dict_parameters):
        """Create an impeller from a dict created with :meth:`to_dict`.

        Parameters
        ----------
        dict_parameters : dict
            Dict as generated by :meth:`to_dict`.

        Returns
        -------
        impeller : ccp.Impeller
            Impeller object.
        """
        points_dict = dict_parameters.get("points")
        if points_dict is None:
            # legacy format: point dicts at the top level of the file
            points_dict = {
                k: v for k, v in dict_parameters.items() if k != "ccp_version"
            }
        return cls([Point.from_dict(kwargs) for kwargs in points_dict.values()])

    def save_isis_txt(self, file, parameter):
        """Save curves to a csv with isis format.

        Parameters
        ----------
        file : str or pathlib.Path
            Filename to which the data is saved.
        parameter : str
            Parameter name. Can be "head", "eff", "power", "pressure_ratio" or "disch_T".

        Examples
        --------
        >>> import ccp
        >>> imp = ccp.impeller_example()  # doctest: +SKIP
        >>> imp.save_isis_txt("head.txt", parameter="head")  # doctest: +SKIP
        """
        # create dict with curves

        parameters_units = {
            "head": "kJ/kg",
            "eff": "percent",
        }
        curves_dict = {}
        for curve in self.curves:
            curves_dict[round(curve.speed.to("RPM").m)] = {
                "flow": getattr(curve, "flow_v").m,
                f"{parameter}": getattr(curve, parameter)
                .to(parameters_units[parameter])
                .m,
            }

        with open(file, mode="w", newline="") as f:
            for idx, (key, values) in enumerate(curves_dict.items(), start=1):
                f.write(f"curva{idx} {key}\n")
                for flow, param in zip(values["flow"], values[parameter]):
                    f.write(f"{flow:.5f} {param:.5f}\n")
                f.write("\n")  # empty line after each curve

    def save_hysys_csv(self, curve_dir):
        """Save curve to a csv with hysys format.

        curve_path: pathlib.Path
            Path for directory where the files will be saved.
        """
        curve_dir.mkdir(parents=True, exist_ok=True)
        surge = {"Speed (RPM)": [], "Volume Flow (m3/h)": []}
        stonewall = {"Speed (RPM)": [], "Volume Flow (m3/h)": []}

        for curve in self.curves:
            curve.save_hysys_csv(
                curve_dir / f"speed-{curve.speed.to('RPM').m:.0f}-RPM.csv"
            )
            surge["Speed (RPM)"].append(curve.speed.to("RPM").m)
            stonewall["Speed (RPM)"].append(curve.speed.to("RPM").m)
            surge["Volume Flow (m3/h)"].append(
                min(p.flow_v.to("m**3/h").m for p in curve)
            )
            stonewall["Volume Flow (m3/h)"].append(
                max(p.flow_v.to("m**3/h").m for p in curve)
            )

        for name, limit in zip(["surge", "stonewall"], [surge, stonewall]):
            with open(str(curve_dir / (name + ".csv")), mode="w") as csv_file:
                writer = csv.DictWriter(csv_file, fieldnames=list(limit.keys()))
                writer.writeheader()
                for speed, flow in zip(
                    limit["Speed (RPM)"], limit["Volume Flow (m3/h)"]
                ):
                    writer.writerow({"Speed (RPM)": speed, "Volume Flow (m3/h)": flow})


def find_closest_speeds(array, value):
    diff = array - value
    idx = np.abs(diff).argmin()

    if len(array) == 1:
        return [0, 0]

    if idx == 0:
        return [0, 1]
    elif idx == len(array) - 1:
        return [len(array) - 2, len(array) - 1]

    if diff[idx] > 0:
        idx = [idx - 1, idx]
    else:
        idx = [idx, idx + 1]

    return np.array(idx)


def get_interpolated_values(fac_0, fac_1, flow_0, val_0, flow_1, val_1):
    x0 = [flow_0, val_0]
    if fac_0 > 0.5:
        x0 = [flow_1, val_1]

    result = fsolve(
        system_to_interpolate, x0, args=(fac_0, fac_1, flow_0, val_0, flow_1, val_1)
    )

    flow_x = result[0]
    val_x = result[1]

    return flow_x, val_x


def system_to_interpolate(x, *args):
    fac_0, fac_1, flow_0, val_0, flow_1, val_1 = args
    if val_1 > val_0:
        eq_1 = -x[1] + val_0 + (x[0] - flow_0) * (val_1 - val_0) / (flow_1 - flow_0)
        eq_2 = -fac_0 * (flow_1 - flow_0) + x[0] - flow_0
    else:
        eq_1 = -x[1] + val_1 + (flow_1 - x[0]) * (val_0 - val_1) / (flow_1 - flow_0)
        eq_2 = -fac_1 * (flow_1 - flow_0) + flow_1 - x[0]

    return [eq_1, eq_2]


def calculate_power_losses(power_losses_ref, speed_ref, speed):
    return power_losses_ref * (speed / speed_ref) ** 2.5


def impeller_example():
    test_dir = Path(__file__).parent / "tests"
    data_dir = test_dir / "data"

    suc = State(
        p=Q_(4.08, "bar"),
        T=Q_(33.6, "degC"),
        fluid={
            "METHANE": 58.976,
            "ETHANE": 3.099,
            "PROPANE": 0.6,
            "N-BUTANE": 0.08,
            "I-BUTANE": 0.05,
            "N-PENTANE": 0.01,
            "I-PENTANE": 0.01,
            "NITROGEN": 0.55,
            "HYDROGEN SULFIDE": 0.02,
            "CARBON DIOXIDE": 36.605,
        },
    )
    imp = Impeller.load_from_engauge_csv(
        suc=suc,
        curve_name="lp-sec1-caso-a",
        curve_path=data_dir,
        b=Q_(5.7, "mm"),
        D=Q_(550, "mm"),
        head_units="kJ/kg",
        flow_units="m³/h",
        number_of_points=7,
    )

    return imp


class _PointRecord:
    """Scalar snapshot of a point, enough for ``Point.convert_from``.

    Holds the quantities the conversion reads from the original point and no
    thermodynamic state, so it pickles to a few floats and a worker never
    instantiates the original fluid.
    """

    _FIELDS = (
        "speed",
        "power_losses",
        "eff",
        "phi",
        "psi",
        "volume_ratio",
        "b",
        "D",
        "reynolds",
        "mach",
        "phi_ratio",
        "psi_ratio",
        "reynolds_ratio",
        "mach_diff",
        "volume_ratio_ratio",
    )

    def __init__(self, point):
        for name in self._FIELDS:
            setattr(self, name, getattr(point, name))

    def __repr__(self):
        return (
            f"_PointRecord(speed={self.speed:.0f~P}, phi={self.phi:.4f~P}, "
            f"psi={self.psi:.4f~P}, eff={self.eff:.3f~P})"
        )


def converter(x):
    """Helper function used to parallelize conversion of points.

    ``x`` is ``(point, suc, find)`` where ``point`` is a :class:`ccp.Point` or
    a :class:`_PointRecord` snapshot of one.
    """
    import traceback

    point, suc, find = x
    try:
        return Point.convert_from(point, suc=suc, find=find)
    except Exception as e:
        # Print full traceback before re-raising
        print(f"\n{'=' * 60}")
        print(f"ERROR in converter function (multiprocessing worker):")
        print(f"{'=' * 60}")
        print(f"Point: {point}")
        print(f"Suc: {suc}")
        print(f"Find: {find}")
        print(f"\nFull traceback:")
        traceback.print_exc()
        print(f"{'=' * 60}\n")
        raise


def create_points_parallel(x):
    """Helper function used to parallelize creation of points."""
    return Point(**x)


def calc_min_head_point(x, speed, imp, min_head):
    """Helper function to calculate min_head point."""
    try:
        p = imp.point(flow_v=x, speed=speed)
        head = p.head.m
    # if state does not converge, force head value just to keep the iterations going
    except ValueError:
        head = -x + min_head
    return head - min_head


def interpolate_between_curves(
    curves, speed, number_of_points, p0, power_losses, extrapolated
):
    """Function to interpolate between two given curves.

    Parameters
    ----------
    curves : list
        List of curves with the lower and upper curve where the interpolation is going to take place.
    speed : pint.Quantity
        Speed (rad/s) of the interpolated curve.
    number_of_points : int
        The number of points to be interpolated.
    p0 : ccp.Point
        Reference point to acquire suction conditions and geometric parameters.
    power_losses : pint.Quantity
        Mechanical power losses (Watt) which includes bearing and seal.
    extrapolated : bool
        If true, the point is an extrapolation from other curves or its flow is
        outside surge and choke limits.

    Returns
    -------
        current_curve : list
            List with the interpolated points.
    """
    # calculate factor
    speed_range = curves[1].speed.m - curves[0].speed.m
    factor_0 = (speed.m - curves[0].speed.m) / speed_range
    factor_1 = (curves[1].speed.m - speed.m) / speed_range

    current_curve = []

    for i in range(number_of_points):
        flow_eff, eff = get_interpolated_values(
            factor_0,
            factor_1,
            curves[0][i].flow_v.magnitude,
            curves[0][i].eff.m,
            curves[1][i].flow_v.magnitude,
            curves[1][i].eff.m,
        )
        flow_head, head = get_interpolated_values(
            factor_0,
            factor_1,
            curves[0][i].flow_v.magnitude,
            curves[0][i].head.m,
            curves[1][i].flow_v.magnitude,
            curves[1][i].head.m,
        )

        phi_ratio = (
            factor_1 * curves[0][i].phi_ratio + factor_0 * curves[1][i].phi_ratio
        )
        psi_ratio = (
            factor_1 * curves[0][i].psi_ratio + factor_0 * curves[1][i].psi_ratio
        )
        volume_ratio_ratio = (
            factor_1 * curves[0][i].volume_ratio_ratio
            + factor_0 * curves[1][i].volume_ratio_ratio
        )
        reynolds_ratio = (
            factor_1 * curves[0][i].reynolds_ratio
            + factor_0 * curves[1][i].reynolds_ratio
        )
        mach_diff = (
            factor_1 * curves[0][i].mach_diff + factor_0 * curves[1][i].mach_diff
        )

        p = Point(
            suc=p0.suc,
            head=head,
            eff=eff,
            flow_v=(flow_eff + flow_head) / 2,
            speed=speed,
            power_losses=power_losses,
            b=p0.b,
            D=p0.D,
            phi_ratio=phi_ratio,
            psi_ratio=psi_ratio,
            volume_ratio_ratio=volume_ratio_ratio,
            reynolds_ratio=reynolds_ratio,
            mach_diff=mach_diff,
            extrapolated=extrapolated,
        )

        current_curve.append(p)

    return current_curve


def extrapolated_curve(curve, speed, number_of_points, p0, power_losses, extrapolated):
    """Function to extrapolate a curve based on another. The efficiency and volume ratio is considered the same, therefore the polytropic head is calculated through the fan law.

    Parameters
    ----------
    curve : ccp.Curve
        Curve on which the extrapolation will occur.
    speed : pint.Quantity
        Speed (rad/s) of the interpolated curve.
    number_of_points : int
        The number of points to be interpolated.
    p0 : ccp.Point
        Reference point to acquire suction conditions and geometric parameters.
    power_losses : pint.Quantity
        Mechanical power losses (Watt) which includes bearing and seal.
    extrapolated : bool
        If true, the point is an extrapolation from other curves or its flow is
        outside surge and choke limits.

    Returns
    -------
        current_curve : list
            List with the extrapolated points.
    """
    current_curve = []

    for i in range(number_of_points):
        flow_v = (speed.m / curve.speed.m) * curve[i].flow_v.m
        head = ((speed.m / curve.speed.m) ** 2) * curve[i].head.m
        eff = curve[i].eff.m

        p = Point(
            suc=p0.suc,
            head=head,
            eff=eff,
            flow_v=flow_v,
            speed=speed,
            power_losses=power_losses,
            b=p0.b,
            D=p0.D,
            extrapolated=extrapolated,
        )

        # similarity ratios relative to the point the fan law was applied to
        # (set on the solved point instead of solving an identical one again)
        p.phi_ratio = (p.phi / curve[i].phi).to("dimensionless")
        p.psi_ratio = (p.psi / curve[i].psi).to("dimensionless")
        p.reynolds_ratio = (p.reynolds / curve[i].reynolds).to("dimensionless")
        p.mach_diff = (p.mach - curve[i].mach).to("dimensionless")
        p.volume_ratio_ratio = (p.volume_ratio / curve[i].volume_ratio).to(
            "dimensionless"
        )

        current_curve.append(p)

    return current_curve
