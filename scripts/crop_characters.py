#!/usr/bin/env python3
"""
Recorta automaticamente la hoja JPEG de 10 personajes (cuadricula 2x5 con marcos oscuros)
en 10 retratos individuales en public/art/{id}.png.
"""

import sys
from pathlib import Path
from PIL import Image

GRID_MAP = [
    # (col, row, id)
    (0, 0, "criptobro"),
    (0, 1, "influencer"),
    (0, 2, "perroflauta"),
    (0, 3, "montanero"),
    (0, 4, "tradicional"),
    (1, 0, "coach_linkedin"),
    (1, 1, "amigo_rata"),
    (1, 2, "fiestera"),
    (1, 3, "funcionaria"),
    (1, 4, "hippie"),
]


def find_runs(mask: list[bool], min_len: int) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    start = None
    for i, val in enumerate(mask):
        if val and start is None:
            start = i
        elif not val and start is not None:
            if i - start >= min_len:
                runs.append((start, i - 1))
            start = None
    if start is not None and len(mask) - start >= min_len:
        runs.append((start, len(mask) - 1))
    return runs


def detect_panel_boxes(img: Image.Image) -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
    """Detecta las 2 bandas horizontales (columnas) y 5 bandas verticales (filas) de los paneles."""
    gray = img.convert("L")
    w, h = gray.size
    px = gray.load()

    # El fondo crema exterior es muy claro (> 225). Detectamos pixeles no-fondo (< 215).
    col_density = []
    for x in range(w):
        non_bg = 0
        for y in range(0, h, 4):
            if px[x, y] < 215:
                non_bg += 1
        col_density.append(non_bg / (h / 4))

    row_density = []
    for y in range(h):
        non_bg = 0
        for x in range(0, w, 4):
            if px[x, y] < 215:
                non_bg += 1
        row_density.append(non_bg / (w / 4))

    # Una columna pertenece a un panel si > 25% de su altura tiene contenido no-crema
    col_runs = find_runs([d > 0.25 for d in col_density], min_len=int(w * 0.25))
    row_runs = find_runs([d > 0.25 for d in row_density], min_len=int(h * 0.10))

    if len(col_runs) != 2 or len(row_runs) != 5:
        raise RuntimeError(
            f"Se esperaban 2 columnas y 5 filas, detectadas {len(col_runs)} cols ({col_runs}) y {len(row_runs)} filas ({row_runs})"
        )

    return col_runs, row_runs


def trim_panel_border(img: Image.Image, box: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    """Refina los 4 bordes de un panel individual entrando justo 4px dentro del marco negro exterior."""
    x0, y0, x1, y1 = box
    gray = img.convert("L")
    px = gray.load()

    # El marco negro de cada panel tiene ~2-3px de grosor en el borde exacto de (x0, y0, x1, y1).
    def is_border_hline(y: int) -> bool:
        pts = [px[x, y] for x in range(x0 + 12, x1 - 12, 3)]
        dark_ratio = sum(1 for v in pts if v < 95) / max(1, len(pts))
        return dark_ratio > 0.70

    def is_border_vline(x: int) -> bool:
        pts = [px[x, y] for y in range(y0 + 12, y1 - 12, 3)]
        dark_ratio = sum(1 for v in pts if v < 95) / max(1, len(pts))
        return dark_ratio > 0.70

    top = y0
    for y in range(y0, min(y0 + 10, y1)):
        if is_border_hline(y):
            top = y + 1

    bottom = y1
    for y in range(y1, max(y1 - 10, y0), -1):
        if is_border_hline(y):
            bottom = y - 1

    left = x0
    for x in range(x0, min(x0 + 10, x1)):
        if is_border_vline(x):
            left = x + 1

    right = x1
    for x in range(x1, max(x1 - 10, x0), -1):
        if is_border_vline(x):
            right = x - 1

    # 2px extra hacia el interior para asegurar borde limpio sin restos de tinta negra
    return (left + 2, top + 2, right - 2, bottom - 2)


def main() -> None:
    src_path = Path(
        sys.argv[1]
        if len(sys.argv) > 1
        else "/home/antigravity/upload/fd2fc117-e17e-46ac-b4ec-ee8d3359f191/Gemini_Generated_Image_5da5bcbe84e9d25b.jpeg"
    )
    out_dir = Path("/home/antigravity/perfect-life-sim/public/art")
    out_dir.mkdir(parents=True, exist_ok=True)

    img = Image.open(src_path).convert("RGB")
    print(f"Fuente: {src_path.name} ({img.size[0]}x{img.size[1]})")

    col_runs, row_runs = detect_panel_boxes(img)
    print(f"Columnas detectadas: {col_runs}")
    print(f"Filas detectadas: {row_runs}")

    crops: list[tuple[str, Image.Image]] = []
    for col, row, char_id in GRID_MAP:
        x0, x1 = col_runs[col]
        y0, y1 = row_runs[row]
        refined = trim_panel_border(img, (x0, y0, x1, y1))
        cropped = img.crop((refined[0], refined[1], refined[2] + 1, refined[3] + 1))
        out_path = out_dir / f"{char_id}.png"
        cropped.save(out_path, format="PNG", optimize=True)
        size_kb = out_path.stat().st_size // 1024
        ratio = cropped.size[0] / cropped.size[1]
        print(f"  {char_id}.png -> {cropped.size[0]}x{cropped.size[1]} (ratio {ratio:.2f}, {size_kb} KB)")
        crops.append((char_id, cropped))

    # Generar hoja de contacto en /tmp para verificacion visual
    thumb_w, thumb_h = 360, 240
    sheet = Image.new("RGB", (thumb_w * 2 + 30, thumb_h * 5 + 60), (245, 240, 232))
    for idx, (col, row, char_id) in enumerate(GRID_MAP):
        _, cimg = crops[idx]
        resized = cimg.resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        sheet.paste(resized, (10 + col * (thumb_w + 10), 10 + row * (thumb_h + 10)))
    sheet.save("/tmp/art_contact_sheet.png", format="PNG")
    print("Hoja de contacto guardada en /tmp/art_contact_sheet.png")


if __name__ == "__main__":
    main()
