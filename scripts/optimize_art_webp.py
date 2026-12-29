#!/usr/bin/env python3
"""
Genera versiones WebP ligeras para la web jugable sin modificar los PNG originales de alta resolucion:
- public/art/webp/{id}.webp (128 cartas, ancho max 480px, calidad 82)
- public/art/webp/board/centro.webp (ancho max 1024px, calidad 82)
- public/art/webp/board/casilla_1..20.webp (ancho max 480px, calidad 82)
"""

from pathlib import Path
from PIL import Image

ROOT = Path("/home/antigravity/perfect-life-sim")
ART_DIR = ROOT / "public" / "art"
BOARD_DIR = ART_DIR / "board"
OUT_CARDS = ART_DIR / "webp"
OUT_BOARD = OUT_CARDS / "board"


def convert_image(src: Path, dst: Path, max_w: int, quality: int = 82) -> int:
    with Image.open(src).convert("RGB") as im:
        if im.width > max_w:
            ratio = max_w / im.width
            im = im.resize((max_w, max(1, round(im.height * ratio))), Image.Resampling.LANCZOS)
        im.save(dst, format="WEBP", quality=quality, method=6)
    return dst.stat().st_size


def main() -> None:
    OUT_CARDS.mkdir(parents=True, exist_ok=True)
    OUT_BOARD.mkdir(parents=True, exist_ok=True)

    card_pngs = sorted(ART_DIR.glob("*.png"))
    board_pngs = sorted(BOARD_DIR.glob("*.png"))

    total_bytes = 0
    for src in card_pngs:
        dst = OUT_CARDS / f"{src.stem}.webp"
        total_bytes += convert_image(src, dst, max_w=480, quality=82)

    for src in board_pngs:
        dst = OUT_BOARD / f"{src.stem}.webp"
        max_w = 1024 if src.stem == "centro" else 480
        total_bytes += convert_image(src, dst, max_w=max_w, quality=82)

    assert len(card_pngs) == 128, f"Se esperaban 128 PNGs de cartas, encontrados {len(card_pngs)}"
    assert len(board_pngs) == 21, f"Se esperaban 21 PNGs de tablero, encontrados {len(board_pngs)}"

    print(f"WebP generados: {len(card_pngs)} cartas + {len(board_pngs)} tablero = {len(card_pngs) + len(board_pngs)} archivos")
    print(f"Peso total public/art/webp/: {total_bytes / (1024 * 1024):.2f} MB ({total_bytes // 1024} KB)")


if __name__ == "__main__":
    main()
