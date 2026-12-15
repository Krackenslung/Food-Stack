"""QR codes drawn on the server (pure Python, ``segno``): an SVG for screens and a PNG for print.
Neutral module like ``lang.py``: controllers and services may import it."""

import io
import re

import segno

#: Error correction M and a 4-module quiet zone, as the table cards and CoDi screens require.
ERROR = "m"
BORDER = 4


def qr_svg(text: str) -> str:
    """Dark modules on white, with the quiet zone, as a self-contained SVG string."""
    buffer = io.BytesIO()
    segno.make(text, error=ERROR).save(
        buffer, kind="svg", border=BORDER, scale=1, dark="#000000", light="#ffffff", xmldecl=False
    )
    svg = buffer.getvalue().decode("utf-8")
    # No fixed size: a viewBox lets the screen scale it, and crisp edges keep it scannable.
    return re.sub(
        r'width="(\d+)" height="(\d+)"',
        lambda m: f'viewBox="0 0 {m.group(1)} {m.group(2)}" shape-rendering="crispEdges"',
        svg,
        count=1,
    )


def qr_png(text: str, scale: int = 10) -> bytes:
    buffer = io.BytesIO()
    segno.make(text, error=ERROR).save(
        buffer, kind="png", border=BORDER, scale=scale, dark="#000000", light="#ffffff"
    )
    return buffer.getvalue()
