"""Benchmarks for ``ccp.digitize`` (PDF vector and raster OCR curve extraction)."""

from __future__ import annotations

import ctypes
import math

import numpy as np
import pytest

pdfium = pytest.importorskip("pypdfium2")
pdfium_c = pytest.importorskip("pypdfium2.raw")
pytest.importorskip("skimage")
pytest.importorskip("pytesseract")

from benchmarks._helpers import run_perturbed  # noqa: E402
from ccp.digitize import DigitizedDocument, digitize_pdf  # noqa: E402
from ccp.digitize._ocr import ocr_available  # noqa: E402

pytestmark = [
    pytest.mark.digitize,
    pytest.mark.skipif(not ocr_available(), reason="tesseract not installed"),
]

SPEEDS = [12000, 11000, 9500, 8000]
N0 = 12000
Q_SURGE, Q_CHOKE = 6000, 11000


class _Point(tuple):
    def __new__(cls, x, y):
        return super().__new__(cls, (x, y))

    x = property(lambda self: self[0])
    y = property(lambda self: self[1])

    def __add__(self, other):
        return _Point(self[0] + other[0], self[1] + other[1])


class _Rect:
    def __init__(self, x0, y0, x1, y1):
        self.x0, self.y0, self.x1, self.y1 = x0, y0, x1, y1
        self.width, self.height = x1 - x0, y1 - y0


class _Sheet:
    """Synthetic one-page vendor curve sheet rendered with pypdfium2."""

    def __init__(self, width=595, height=842):
        self.pdf = pdfium.PdfDocument.new()
        self.page = self.pdf.new_page(width, height)
        self.height = height
        self.font = pdfium_c.FPDFText_LoadStandardFont(self.pdf, b"Helvetica")

    def _y(self, y):
        return self.height - y

    @staticmethod
    def _rgb(color):
        return [round(255 * c) for c in color]

    def _stroke(self, obj, color, width, dashes=None, fill=None):
        pdfium_c.FPDFPageObj_SetStrokeColor(obj, *self._rgb(color), 255)
        pdfium_c.FPDFPageObj_SetStrokeWidth(obj, width)
        if dashes:
            array = (ctypes.c_float * len(dashes))(*dashes)
            pdfium_c.FPDFPageObj_SetDashArray(obj, array, len(dashes), 0)
        if fill is not None:
            pdfium_c.FPDFPageObj_SetFillColor(obj, *self._rgb(fill), 255)
        mode = pdfium_c.FPDF_FILLMODE_ALTERNATE if fill is not None else 0
        pdfium_c.FPDFPath_SetDrawMode(obj, mode, True)
        pdfium_c.FPDFPage_InsertObject(self.page, obj)

    def draw_polyline(self, points, color=(0, 0, 0), width=1, dashes=None):
        (x, y), *rest = points
        obj = pdfium_c.FPDFPageObj_CreateNewPath(x, self._y(y))
        for x, y in rest:
            pdfium_c.FPDFPath_LineTo(obj, x, self._y(y))
        self._stroke(obj, color, width, dashes)

    def draw_line(self, p0, p1, color=(0, 0, 0), width=1, dashes=None):
        self.draw_polyline([p0, p1], color, width, dashes)

    def draw_rect(self, r, color=(0, 0, 0), width=1, fill=None):
        obj = pdfium_c.FPDFPageObj_CreateNewRect(r.x0, self._y(r.y1), r.width, r.height)
        self._stroke(obj, color, width, fill=fill)

    def insert_text(self, point, text, fontsize=11, rotate=0, color=(0, 0, 0)):
        obj = pdfium_c.FPDFPageObj_CreateTextObj(self.pdf, self.font, fontsize)
        buffer = ctypes.create_string_buffer((text + "\0").encode("utf-16-le"))
        pdfium_c.FPDFText_SetText(obj, ctypes.cast(buffer, pdfium_c.FPDF_WIDESTRING))
        pdfium_c.FPDFPageObj_SetFillColor(obj, *self._rgb(color), 255)
        a = math.radians(rotate)
        cos, sin = math.cos(a), math.sin(a)
        x, y = point
        pdfium_c.FPDFPageObj_Transform(obj, cos, sin, -sin, cos, x, self._y(y))
        pdfium_c.FPDFPage_InsertObject(self.page, obj)

    def save(self, path):
        self.page.gen_content()
        self.pdf.save(str(path))


def _head(q, n):
    r = n / N0
    qn = q / r
    return r**2 * (220 - 60 * (max(qn - Q_SURGE, 0) / (Q_CHOKE - Q_SURGE)) ** 2.2)


def _eff(q, n):
    r = n / N0
    qn = q / r
    x = (qn - 8000) / 4000
    return 0.84 - 0.2 * x**2 - 0.25 * max(x, 0) ** 4


def _flow_range(n):
    r = n / N0
    return Q_SURGE * r, Q_CHOKE * r


class _Axes:
    def __init__(self, page, rect, xlim, ylim):
        self.page, self.rect, self.xlim, self.ylim = page, rect, xlim, ylim

    def p(self, x, y):
        r = self.rect
        px = r.x0 + (x - self.xlim[0]) / (self.xlim[1] - self.xlim[0]) * r.width
        py = r.y1 - (y - self.ylim[0]) / (self.ylim[1] - self.ylim[0]) * r.height
        return _Point(px, py)

    def frame(self, xticks, yticks, ytitle, xtitle):
        pg, r = self.page, self.rect
        for x in xticks:
            pg.draw_line(
                self.p(x, self.ylim[0]),
                self.p(x, self.ylim[1]),
                color=(0.3, 0.3, 0.3),
                width=0.4,
                dashes=(1, 2),
            )
            s = f"{x:g}"
            pg.insert_text(self.p(x, self.ylim[0]) + (-2.1 * len(s), 10), s, fontsize=7)
        for y in yticks:
            pg.draw_line(
                self.p(self.xlim[0], y),
                self.p(self.xlim[1], y),
                color=(0.3, 0.3, 0.3),
                width=0.4,
                dashes=(1, 2),
            )
            s = f"{y:g}"
            pg.insert_text(
                self.p(self.xlim[0], y) + (-4 - 4 * len(s), 2.5), s, fontsize=7
            )
        pg.draw_rect(r, color=(0, 0, 0), width=0.8)
        pg.insert_text(_Point(r.x0 - 34, r.y1 - 20), ytitle, fontsize=7, rotate=90)
        pg.insert_text(_Point(r.x0 + r.width * 0.3, r.y1 + 22), xtitle, fontsize=7)

    def legend(self):
        r = self.rect
        box = _Rect(r.x1 - 110, r.y0 + 6, r.x1 - 6, r.y0 + 12 + 10 * (len(SPEEDS) + 1))
        self.page.draw_rect(box, color=(0, 0, 0), width=0.6, fill=(1, 1, 1))
        for i, n in enumerate(SPEEDS):
            y = box.y0 + 10 + 10 * i
            self.page.draw_line(
                (box.x0 + 4, y - 2), (box.x0 + 30, y - 2), color=(0, 0, 0), width=1
            )
            self.page.insert_text((box.x0 + 34, y), f"{'ABCD'[i]}  {n} RPM", fontsize=7)
        y = box.y0 + 10 + 10 * len(SPEEDS)
        self.page.draw_line(
            (box.x0 + 4, y - 2), (box.x0 + 30, y - 2), color=(1, 0, 0), width=1
        )
        self.page.insert_text((box.x0 + 34, y), "Surge Line", fontsize=7)

    def curve(self, f, n, letter):
        q0, q1 = _flow_range(n)
        q = np.linspace(q0, q1, 80)
        pts = [self.p(qi, f(qi, n)) for qi in q]
        self.page.draw_polyline(pts, color=(0.1, 0.1, 0.1), width=1.1)
        self.page.insert_text(pts[-1] + (3, 6), letter, fontsize=8)
        return pts


def _make_sheet(path):
    page = _Sheet()
    page.insert_text((60, 40), "TEST-1 CASE A", fontsize=10)
    top = _Axes(page, _Rect(140, 60, 520, 330), (0, 14000), (40, 240))
    top.frame(
        range(0, 14001, 2000),
        range(40, 241, 20),
        "POLYTROPIC HEAD  kJ/kg",
        "INLET VOLUME FLOW  m3/h",
    )
    surge = []
    for i, n in enumerate(SPEEDS):
        surge.append(top.curve(_head, n, "ABCD"[i])[0])
    page.draw_polyline(surge, color=(1, 0, 0), width=1.2)
    c = top.p(9000, _head(9000, SPEEDS[0]))
    page.draw_rect(
        _Rect(c.x - 3, c.y - 3, c.x + 3, c.y + 3), color=(0, 0, 0), width=0.6
    )
    top.legend()

    bot = _Axes(page, _Rect(140, 380, 520, 650), (0, 14000), (0.6, 0.9))
    bot.frame(
        range(0, 14001, 2000),
        [round(0.6 + 0.05 * k, 2) for k in range(7)],
        "POLYTROPIC EFFICIENCY  fraction",
        "INLET VOLUME FLOW  m3/h",
    )
    for i, n in enumerate(SPEEDS):
        bot.curve(_eff, n, "ABCD"[i])
    bot.legend()

    lines = [
        "SUCTION CONDITIONS",
        "GAS HANDLED : TEST GAS",
        "MOLECULAR WEIGHT : 20.50 g/mol",
        "INLET PRESSURE : 12.50 BAR-A",
        "INLET TEMPERATURE : 32.50 C",
    ]
    for k, text in enumerate(lines):
        page.insert_text((60, 690 + 11 * k), text, fontsize=8)
    page.save(path)


@pytest.fixture(scope="module")
def vendor_sheet_pdf(tmp_path_factory):
    path = tmp_path_factory.mktemp("bench_digitize") / "sheet.pdf"
    _make_sheet(path)
    return path


@pytest.fixture(scope="module")
def digitized_doc(vendor_sheet_pdf):
    return digitize_pdf(vendor_sheet_pdf, mode="auto")


@pytest.mark.benchmark(group="digitize")
def bench_digitize_pdf_vector(benchmark, vendor_sheet_pdf):
    run_perturbed(
        benchmark,
        lambda _i: digitize_pdf(vendor_sheet_pdf, mode="auto"),
        rounds=5,
    )


@pytest.mark.slow
@pytest.mark.benchmark(group="digitize")
def bench_digitize_pdf_raster(benchmark, vendor_sheet_pdf):
    run_perturbed(
        benchmark,
        lambda _i: digitize_pdf(vendor_sheet_pdf, mode="raster"),
        rounds=3,
        warmup_rounds=0,
    )


@pytest.mark.benchmark(group="digitize")
def bench_digitize_roundtrip_dict(benchmark, digitized_doc):
    run_perturbed(
        benchmark,
        lambda _i: DigitizedDocument.from_dict(digitized_doc.to_dict()),
        rounds=30,
    )
