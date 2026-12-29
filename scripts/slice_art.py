#!/usr/bin/env python3
"""
Recorta automaticamente las 20 hojas de ilustraciones de Perfect Life v1.3.3
en 128 PNGs de cartas (incluyendo los 10 personajes ya recortados en public/art/)
y 21 PNGs de tablero en public/art/board/.
"""

import json
import sys
import unicodedata
from pathlib import Path
from PIL import Image

ROOT = Path("/home/antigravity/perfect-life-sim")
RAW_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/raw_art_sheets")
ART_DIR = ROOT / "public" / "art"
BOARD_DIR = ART_DIR / "board"
GAME_JSON = ROOT / "public" / "perfect_life_v1.3.3.json"


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
    return " ".join(s.lower().strip().split())


def build_name_to_id_map() -> dict[str, str]:
    data = json.loads(GAME_JSON.read_text(encoding="utf-8"))
    mapping: dict[str, str] = {}
    for section in ("characters", "secret_dreams", "system_events", "hitos", "main_deck"):
        for item in data[section]:
            mapping[norm(item["name"])] = item["id"]
    # Variantes de abogado_picapleitos
    mapping[norm("Abogado picapleitos")] = "abogado_picapleitos"
    mapping[norm("Letra pequeña del contrato")] = "abogado_picapleitos_letra"
    mapping[norm("Cuñado que estudió Derecho")] = "abogado_picapleitos_cunado"
    return mapping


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


def detect_grid_boxes(img: Image.Image, cols: int, rows: int) -> list[tuple[int, int, int, int]]:
    """
    Detecta los paneles de una cuadricula cols x rows buscando huecos claros
    entre marcos negros, con respaldo proporcional limpio + recorte interior del 2.5%.
    """
    w, h = img.size
    gray = img.convert("L")
    px = gray.load()

    # Estimar densidad de pixeles no-blancos (< 225) por columna y fila
    col_density = []
    step_y = max(1, h // 400)
    ys = range(0, h, step_y)
    for x in range(w):
        non_bg = sum(1 for y in ys if px[x, y] < 225)
        col_density.append(non_bg / len(ys))

    row_density = []
    step_x = max(1, w // 400)
    xs = range(0, w, step_x)
    for y in range(h):
        non_bg = sum(1 for x in xs if px[x, y] < 225)
        row_density.append(non_bg / len(xs))

    col_runs = find_runs([d > 0.20 for d in col_density], min_len=int(w / cols * 0.45))
    row_runs = find_runs([d > 0.20 for d in row_density], min_len=int(h / rows * 0.45))

    use_detected = len(col_runs) == cols and len(row_runs) == rows
    if not use_detected:
        # Respaldo geometrico exacto
        cw = w / cols
        ch = h / rows
        col_runs = [(int(round(c * cw)), int(round((c + 1) * cw)) - 1) for c in range(cols)]
        row_runs = [(int(round(r * ch)), int(round((r + 1) * ch)) - 1) for r in range(rows)]

    boxes: list[tuple[int, int, int, int]] = []
    for r in range(rows):
        y0, y1 = row_runs[r]
        for c in range(cols):
            x0, x1 = col_runs[c]
            # Recorte de seguridad hacia el interior (2.5% por lado) para eliminar marcos negros y margenes blancos
            pw = x1 - x0 + 1
            ph = y1 - y0 + 1
            pad_x = max(4, int(round(pw * 0.025)))
            pad_y = max(4, int(round(ph * 0.025)))
            boxes.append((x0 + pad_x, y0 + pad_y, x1 - pad_x + 1, y1 - pad_y + 1))

    return boxes


# Especificacion exacta de las 20 hojas (orden: izquierda->derecha, arriba->abajo)
BOARD_SHEETS = [
    ("tablero_centro.jpg", 1, 1, ["centro"]),
    ("tablero_esquinas.jpg", 2, 2, ["casilla_1", "casilla_6", "casilla_11", "casilla_16"]),
    (
        "tablero_casillas_1.jpg",
        2,
        4,
        ["casilla_2", "casilla_3", "casilla_4", "casilla_5", "casilla_7", "casilla_8", "casilla_9", "casilla_10"],
    ),
    (
        "tablero_casillas_2.jpg",
        2,
        4,
        ["casilla_12", "casilla_13", "casilla_14", "casilla_15", "casilla_17", "casilla_18", "casilla_19", "casilla_20"],
    ),
]

CARD_SHEETS = [
    # Suenos Secretos (12)
    (
        "suenos_1.jpg",
        2,
        3,
        [
            "El Rentista",
            "Que me quiten lo bailao",
            "Paz Interior",
            "Alma Libre",
            "Millonario en Terapia",
            "Nómada Digital",
        ],
    ),
    (
        "suenos_2.jpg",
        2,
        3,
        [
            "Bohemio",
            "Eterna Juventud",
            "Coleccionista de Logros",
            "El Equilibrista",
            "Señor/a de su Casa",
            "Compartir es vivir",
        ],
    ),
    # Eventos del Sistema (16)
    (
        "eventos_1.jpg",
        2,
        4,
        [
            "Inflación galopante",
            "Fondo buitre en el barrio",
            "Inspección masiva",
            "Ola de calor de 45 grados",
            "Boda de un primo segundo",
            "Caída de servidores",
            "Contagio de gastroenteritis",
            "Derrama en la comunidad",
        ],
    ),
    (
        "eventos_2.jpg",
        2,
        4,
        [
            "Apagón de redes sociales",
            "Puente de mayo",
            "Devolución de Hacienda",
            "Black Friday",
            "Calle cortada por obras",
            "Reforma legal",
            "Crisis existencial colectiva",
            "Burocracia infernal",
        ],
    ),
    # Hitos de Vida (24)
    (
        "hitos_1.jpg",
        2,
        4,
        [
            "Perro adoptado",
            "Huerto urbano",
            "Hacer la 13-14",
            "Grupo de WhatsApp que sí queda",
            "Círculo de amigos sanos",
            "Teletrabajo 100%",
            "Fondo indexado",
            "Robot aspirador",
        ],
    ),
    (
        "hitos_2.jpg",
        2,
        4,
        [
            "Gimnasio al que sí vas",
            "Gestor de confianza",
            "Certificado digital",
            "Vecino que te recoge los paquetes",
            "Voluntariado",
            "Piso en propiedad",
            "Coche familiar",
            "Año en el extranjero",
        ],
    ),
    (
        "hitos_3.jpg",
        2,
        4,
        [
            "Plan de pensiones privado",
            "Terapia semanal",
            "Furgoneta camperizada",
            "Negocio propio",
            "Fisio en nómina",
            "Jornada de 4 días",
            "Hipoteca a tipo fijo",
            "Aprobar las oposiciones",
        ],
    ),
    # Mazo Principal (66 = 64 cartas + 2 variantes de abogado_picapleitos)
    (
        "mazo_1_contratos_eco.jpg",
        2,
        4,
        [
            "Startup en el garaje",
            "Matrimonio",
            "Viaje de colegas",
            "Puñalada trapera",
            "Abogado picapleitos",
            "Letra pequeña del contrato",
            "Cuñado que estudió Derecho",
            "Herencia de la tía abuela",
        ],
    ),
    (
        "mazo_2_economia.jpg",
        2,
        4,
        [
            "Paga extra de verano",
            "Paga extra de Navidad",
            "Sobrino enchufado",
            "Chollo en Wallapop",
            "Vender ropa en Vinted",
            "Subvención europea",
            "Cripto-pelotazo",
            "Factura de la luz en ola de frío",
        ],
    ),
    (
        "mazo_3_economia.jpg",
        2,
        3,
        [
            "Cena a escote",
            "Multa por aparcamiento",
            "El príncipe nigeriano",
            "Paralela de Hacienda",
            "Primo lejano",
            "Dinero en B",
        ],
    ),
    (
        "mazo_4_vivienda.jpg",
        2,
        4,
        [
            "Piso con luz natural",
            "Vivir a 5 minutos del curro",
            "Colchón viscoelástico",
            "Casero que no sube el alquiler",
            "Mudanza pagada",
            "Reforma exprés",
            "Vecino con taladro a las 8:00",
            "Mudanza de un colega en domingo",
        ],
    ),
    (
        "mazo_5_vivienda.jpg",
        2,
        3,
        [
            "Mueble de IKEA sin instrucciones",
            "Subida abusiva del alquiler",
            "Gotera en casa",
            "Tapones para los oídos",
            "Seguro del hogar",
            "Volverse a casa de los padres",
        ],
    ),
    (
        "mazo_6_ocio.jpg",
        2,
        4,
        [
            "Domingo sin planes",
            "Gim bros",
            "Acoplado de última hora",
            "Festival de verano",
            "Analítica perfecta",
            "Escapada rural",
            "Baja médica justificada",
            "Deporte de riesgo",
        ],
    ),
    (
        "mazo_7_ocio_rel.jpg",
        2,
        4,
        [
            "Resaca de dos días",
            "Lumbalgia por estornudar",
            "Vuelo cancelado por overbooking",
            "Intoxicación en el buffet libre",
            "Ibuprofeno de 600",
            "Seguro de cancelación",
            "Contagiar el catarro",
            "Amistad de las de verdad",
        ],
    ),
    (
        "mazo_8_relaciones.jpg",
        2,
        4,
        [
            "Amante secreta",
            "Tarde de cañas que se alarga",
            "Comida en casa de los padres",
            "Amigo con furgoneta",
            "Desahogo terapéutico",
            "Cita Tinder",
            "Metemierda",
            "Audio de WhatsApp de 8 minutos",
        ],
    ),
    (
        "mazo_9_relaciones.jpg",
        2,
        3,
        [
            "Te meten en el grupo del regalo conjunto",
            "Cena de Nochebuena con el cuñado",
            "Despedida de soltero en Ibiza",
            "Hacer ghosting",
            "Poner límites sanos",
            "Es que justo ese finde trabajo",
        ],
    ),
]


def main() -> None:
    ART_DIR.mkdir(parents=True, exist_ok=True)
    BOARD_DIR.mkdir(parents=True, exist_ok=True)
    name_to_id = build_name_to_id_map()

    # 1. Tablero (21 PNGs)
    board_count = 0
    for filename, cols, rows, ids in BOARD_SHEETS:
        src = RAW_DIR / filename
        assert src.exists(), f"Falta hoja de tablero: {src}"
        img = Image.open(src).convert("RGB")
        if cols == 1 and rows == 1:
            out = BOARD_DIR / f"{ids[0]}.png"
            img.save(out, format="PNG", optimize=True)
            board_count += 1
            print(f"[TABLERO] {filename} -> {out.name} ({img.size[0]}x{img.size[1]})")
            continue

        boxes = detect_grid_boxes(img, cols, rows)
        assert len(boxes) == len(ids), f"Mismatch en {filename}"
        for box, target_id in zip(boxes, ids):
            crop = img.crop(box)
            # Redimensionar ligeramente si es > 720px para mantener PDF ligero y nítido (300dpi en 60mm ~ 708px)
            if crop.size[0] > 720 or crop.size[1] > 720:
                crop.thumbnail((720, 720), Image.Resampling.LANCZOS)
            out = BOARD_DIR / f"{target_id}.png"
            crop.save(out, format="PNG", optimize=True)
            board_count += 1
        print(f"[TABLERO] {filename} -> {len(ids)} casillas recortadas")

    # 2. Cartas (118 nuevas + 10 personajes existentes = 128 PNGs)
    card_written = 0
    for filename, cols, rows, names in CARD_SHEETS:
        src = RAW_DIR / filename
        assert src.exists(), f"Falta hoja de cartas: {src}"
        img = Image.open(src).convert("RGB")
        boxes = detect_grid_boxes(img, cols, rows)
        assert len(boxes) == len(names), f"Mismatch en {filename}"
        for box, label in zip(boxes, names):
            card_id = name_to_id.get(norm(label))
            assert card_id is not None, f"Nombre no encontrado en JSON: '{label}' (de {filename})"
            crop = img.crop(box)
            if crop.size[0] > 640 or crop.size[1] > 640:
                crop.thumbnail((640, 640), Image.Resampling.LANCZOS)
            out = ART_DIR / f"{card_id}.png"
            crop.save(out, format="PNG", optimize=True)
            card_written += 1
        print(f"[CARTAS]  {filename} -> {len(names)} ilustraciones recortadas")

    # 3. Validacion estricta con assert: 128 PNGs de cartas + 21 PNGs de tablero
    data = json.loads(GAME_JSON.read_text(encoding="utf-8"))
    expected_card_ids = (
        [c["id"] for c in data["characters"]]
        + [d["id"] for d in data["secret_dreams"]]
        + [e["id"] for e in data["system_events"]]
        + [h["id"] for h in data["hitos"]]
        + [m["id"] for m in data["main_deck"]]
        + ["abogado_picapleitos_letra", "abogado_picapleitos_cunado"]
    )
    assert len(expected_card_ids) == 128, f"Esperados 128 IDs de cartas, hay {len(expected_card_ids)}"
    missing_cards = [cid for cid in expected_card_ids if not (ART_DIR / f"{cid}.png").exists() or (ART_DIR / f"{cid}.png").stat().st_size == 0]
    assert not missing_cards, f"Faltan PNGs de cartas: {missing_cards}"

    expected_board_ids = ["centro"] + [f"casilla_{i}" for i in range(1, 21)]
    assert len(expected_board_ids) == 21
    missing_board = [bid for bid in expected_board_ids if not (BOARD_DIR / f"{bid}.png").exists() or (BOARD_DIR / f"{bid}.png").stat().st_size == 0]
    assert not missing_board, f"Faltan PNGs de tablero: {missing_board}"

    # Generar muestra de contacto visual de 12 recortes aleatorios representativos en /tmp/slice_sample.png
    sample_paths = [
        ART_DIR / "rentista.png",
        ART_DIR / "alma_libre.png",
        ART_DIR / "inflacion.png",
        ART_DIR / "puente_mayo.png",
        ART_DIR / "perro_adoptado.png",
        ART_DIR / "teletrabajo.png",
        ART_DIR / "abogado_picapleitos.png",
        ART_DIR / "abogado_picapleitos_cunado.png",
        BOARD_DIR / "casilla_1.png",
        BOARD_DIR / "casilla_6.png",
        BOARD_DIR / "casilla_2.png",
        BOARD_DIR / "casilla_20.png",
    ]
    tw, th = 220, 220
    contact = Image.new("RGB", (tw * 4 + 50, th * 3 + 40), (245, 240, 232))
    for i, sp in enumerate(sample_paths):
        im = Image.open(sp).convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
        r, c = divmod(i, 4)
        contact.paste(im, (10 + c * (tw + 10), 10 + r * (th + 10)))
    contact.save("/tmp/slice_sample.png", format="PNG")

    print(f"\nVALIDACION OK: {len(expected_card_ids)}/128 PNGs de cartas + {len(expected_board_ids)}/21 PNGs de tablero generados y verificados.")


if __name__ == "__main__":
    main()
