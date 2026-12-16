"""Printable table PNGs in pure Python (no Pillow): the QR on a card (1200x1800) or alone with the
table name (1000x1120). Text uses a built-in 5x7 bitmap font, so the logo and the web font of the
Figma card are not reproduced (see docs). Neutral module like ``qr_codes.py``."""

import struct
import unicodedata
import zlib

import segno

from backend.qr_codes import BORDER, ERROR

CARD_SIZE = (1200, 1800)
QR_SIZE = (1000, 1120)

# Palette indexes (PNG colour type 3).
CREAM, WHITE, INK, MUTED, EDGE = 0, 1, 2, 3, 4
PALETTE = [(0xFA, 0xF7, 0xF3), (0xFF, 0xFF, 0xFF), (0x1C, 0x17, 0x14), (0x77, 0x6C, 0x64),
           (0xEC, 0xE5, 0xDD)]  # fmt: skip

# 5x7 glyphs, one string of 35 bits per character (row by row).
_FONT = {
    "A": "01110100011000110001111111000110001", "B": "11110100011000111110100011000111110",
    "C": "01110100011000010000100001000101110", "D": "11110100011000110001100011000111110",
    "E": "11111100001000011110100001000011111", "F": "11111100001000011110100001000010000",
    "G": "01110100011000010111100011000101111", "H": "10001100011000111111100011000110001",
    "I": "01110001000010000100001000010001110", "J": "00111000100001000010000101001001100",
    "K": "10001100101010011000101001001010001", "L": "10000100001000010000100001000011111",
    "M": "10001110111010110101100011000110001", "N": "10001110011010110011100011000110001",
    "O": "01110100011000110001100011000101110", "P": "11110100011000111110100001000010000",
    "Q": "01110100011000110001101011001001101", "R": "11110100011000111110101001001010001",
    "S": "01111100001000001110000010000111110", "T": "11111001000010000100001000010000100",
    "U": "10001100011000110001100011000101110", "V": "10001100011000110001100010101000100",
    "W": "10001100011000110101101011101110001", "X": "10001100010101000100010101000110001",
    "Y": "10001100010101000100001000010000100", "Z": "11111000010001000100010001000011111",
    "0": "01110100011001110101110011000101110", "1": "00100011000010000100001000010001110",
    "2": "01110100010000100010001000100011111", "3": "11110000010000101110000010000111110",
    "4": "00010001100101010010111110001000010", "5": "11111100001111000001000001000111110",
    "6": "00110010001000011110100011000101110", "7": "11111000010001000100010000100001000",
    "8": "01110100011000101110100011000101110", "9": "01110100011000101111000010001001100",
    "-": "00000000000000011111000000000000000", ".": "00000000000000000000000000110001100",
    "?": "01110100010000100010001000000000100", " ": "0" * 35,
}  # fmt: skip


def _plain(text: str) -> str:
    """Upper case ASCII: accents are dropped, anything the font lacks becomes ``?``."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper()
    return "".join(c if c in _FONT else "?" for c in text)


class Canvas:
    def __init__(self, width: int, height: int, background: int):
        self.w, self.h = width, height
        self.rows = [bytearray([background]) * width for _ in range(height)]

    def rect(self, x: int, y: int, w: int, h: int, color: int) -> None:
        x0, x1 = max(0, x), min(self.w, x + w)
        if x1 <= x0:
            return
        line = bytes([color]) * (x1 - x0)
        for yy in range(max(0, y), min(self.h, y + h)):
            self.rows[yy][x0:x1] = line

    def text_width(self, text: str, scale: int) -> int:
        return max(0, len(text) * 6 * scale - scale)

    def text(self, text: str, cx: int, y: int, scale: int, color: int) -> None:
        """Centered on ``cx``; ``y`` is the top of the glyphs."""
        text = _plain(text)
        x = cx - self.text_width(text, scale) // 2
        for char in text:
            bits = _FONT[char]
            for i, bit in enumerate(bits):
                if bit == "1":
                    self.rect(x + (i % 5) * scale, y + (i // 5) * scale, scale, scale, color)
            x += 6 * scale

    def fit_scale(self, text: str, max_scale: int, max_width: int) -> int:
        scale = max_scale
        while scale > 1 and self.text_width(_plain(text), scale) > max_width:
            scale -= 1
        return scale

    def qr(self, matrix, x: int, y: int, module: int) -> None:
        """Dark modules; the quiet zone is whatever white surrounds ``x, y``."""
        for r, row in enumerate(matrix):
            c = 0
            while c < len(row):  # merge horizontal runs
                if row[c]:
                    start = c
                    while c < len(row) and row[c]:
                        c += 1
                    self.rect(x + start * module, y + r * module, (c - start) * module, module, INK)
                else:
                    c += 1

    def png(self) -> bytes:
        def chunk(kind: bytes, data: bytes) -> bytes:
            body = kind + data
            return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

        raw = b"".join(b"\x00" + bytes(row) for row in self.rows)
        header = struct.pack(">IIBBBBB", self.w, self.h, 8, 3, 0, 0, 0)
        palette = b"".join(bytes(c) for c in PALETTE)
        return (
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", header)
            + chunk(b"PLTE", palette)
            + chunk(b"IDAT", zlib.compress(raw, 6))
            + chunk(b"IEND", b"")
        )


def _matrix(url: str) -> list[tuple[int, ...]]:
    return [tuple(row) for row in segno.make(url, error=ERROR).matrix]


def _qr_area(canvas: Canvas, matrix, box_x: int, box_y: int, box: int) -> None:
    """Paint the QR centered in a white box, keeping the 4-module quiet zone on every side."""
    modules = len(matrix) + 2 * BORDER
    module = box // modules
    side = module * modules
    ox = box_x + (box - side) // 2 + BORDER * module
    oy = box_y + (box - side) // 2 + BORDER * module
    canvas.qr(matrix, ox, oy, module)


def card_png(url: str, table_name: str) -> bytes:
    """PNG 1 of the design: cream card, heading, QR in a white box, dark pill with the table."""
    c = Canvas(*CARD_SIZE, CREAM)
    c.text("Scan to order", 600, 300, c.fit_scale("Scan to order", 16, 1040), INK)
    c.text("Escanea para ordenar", 600, 470, 7, MUTED)
    c.rect(155, 552, 890, 890, EDGE)
    c.rect(156, 553, 888, 888, WHITE)
    _qr_area(c, _matrix(url), 156, 553, 888)
    c.rect(97, 1504, 1006, 196, INK)
    scale = c.fit_scale(table_name, 20, 900)
    c.text(table_name, 600, 1504 + (196 - 7 * scale) // 2, scale, WHITE)
    return c.png()


def qr_only_png(url: str, table_name: str) -> bytes:
    """PNG 2 of the design: the QR on white with the table name under it."""
    c = Canvas(*QR_SIZE, WHITE)
    _qr_area(c, _matrix(url), 0, 0, 1000)
    scale = c.fit_scale(table_name, 8, 800)
    c.text(table_name, 500, 1000 + (120 - 7 * scale) // 2, scale, INK)
    return c.png()
