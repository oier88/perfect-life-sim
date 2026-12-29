#!/usr/bin/env node
/**
 * Generador editorial de Print & Play para Perfect Life (v1.3.3).
 * Produce 5 PDFs listos para imprimir en pnp_output/ con las 128 ilustraciones
 * de cartas y 21 ilustraciones del tablero, y audita automaticamente:
 *  - 0 emojis
 *  - 0 abreviaturas prohibidas (D, TL, SM, SF, 1d6, 2d6, pts, [Hogar])
 *  - 0 apariciones de "undefined" o "NaN"
 *  - 4 eventos positivos correctamente etiquetados
 *  - 154/154 cartas sin desbordamiento de texto (scrollHeight <= clientHeight)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const ART_DIR = path.join(PUBLIC_DIR, 'art');
const BOARD_ART_DIR = path.join(ART_DIR, 'board');
const OUT_DIR = path.join(ROOT, 'pnp_output');
const JPG_CACHE_DIR = '/tmp/pnp_jpg_cache';

const data = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'perfect_life_v1.3.3.json'), 'utf8'));
const texts = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'card_texts_v1.3.3.json'), 'utf8'));

fs.mkdirSync(OUT_DIR, { recursive: true });
// Limpiar posible archivo antiguo de Fase 3A
const legacyMatPdf = path.join(OUT_DIR, '03_tarjetones_jugador_A4.pdf');
if (fs.existsSync(legacyMatPdf)) fs.unlinkSync(legacyMatPdf);

// Generar cache JPEG (calidad 88, 300 DPI) en /tmp para que Chromium incruste PDFs ligeros (<15 MB) sin tocar los PNG originales
execFileSync('python3', [
  '-c',
  `
import pathlib
from PIL import Image
art_dir = pathlib.Path(${JSON.stringify(ART_DIR)})
board_dir = pathlib.Path(${JSON.stringify(BOARD_ART_DIR)})
cache = pathlib.Path(${JSON.stringify(JPG_CACHE_DIR)})
(cache / 'cards').mkdir(parents=True, exist_ok=True)
(cache / 'board').mkdir(parents=True, exist_ok=True)
for src in art_dir.glob('*.png'):
    dst = cache / 'cards' / (src.stem + '.jpg')
    if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime:
        with Image.open(src).convert('RGB') as im:
            im.save(dst, format='JPEG', quality=88, optimize=True)
for src in board_dir.glob('*.png'):
    dst = cache / 'board' / (src.stem + '.jpg')
    if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime:
        with Image.open(src).convert('RGB') as im:
            if src.stem == 'centro' and im.size[0] > 1600:
                im.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            im.save(dst, format='JPEG', quality=88, optimize=True)
`,
]);

// ==================== PALETA EDITORIAL CALIDA Y RECURSOS ====================

const GOOGLE_FONTS_LINK =
  '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Nunito:ital,wght@0,500;0,600;0,700;0,800;1,500;1,600&display=swap" rel="stylesheet">';

const RESOURCE_META = {
  D: { name: 'Dinero', main: '#c98a12', bg: '#fdf3d7', cell: '#fbe7b2', border: '#c98a12', text: '#6e4704' },
  TL: { name: 'Tiempo Libre', main: '#1f78b4', bg: '#e1f0fa', cell: '#cbe4f7', border: '#1f78b4', text: '#0f4469' },
  SF: { name: 'Salud Física', main: '#278a52', bg: '#e0f4e8', cell: '#c4ebd4', border: '#278a52', text: '#134d2c' },
  SM: { name: 'Salud Mental', main: '#8e44ad', bg: '#f3e6fa', cell: '#e5ccf4', border: '#8e44ad', text: '#511f66' },
};

const BLOCK_META = {
  contratos: { name: 'Contratos', color: '#445263', bg: '#edf1f5', border: '#5c6c80' },
  economia: { name: 'Economía', color: '#b87a0e', bg: '#fdf3d7', border: '#c98a12' },
  vivienda: { name: 'Vivienda', color: '#ba4f1d', bg: '#fce8dc', border: '#cf612d' },
  ocio_salud: { name: 'Ocio y Salud', color: '#1b7699', bg: '#e1f2f7', border: '#2489b0' },
  relaciones: { name: 'Relaciones', color: '#8a3d9e', bg: '#f3e6fa', border: '#9c4fb0' },
};

const TYPE_META = {
  bombilla: { name: 'Oportunidad', color: '#946200', bg: '#fef6d4', border: '#d9a426' },
  diablillo: { name: 'Perrería', color: '#a82222', bg: '#fde2e2', border: '#d44848' },
  escudo: { name: 'Escudo', color: '#1a569e', bg: '#deecfc', border: '#3b7ac4' },
  pacto: { name: 'Pacto', color: '#156e5f', bg: '#d9f5ef', border: '#289482' },
};

const BOARD_FLAVORS = {
  1: '«Venga, que esto ya parece vida de adulto.»',
  2: '«Te las compensamos con pizza tibia en la oficina.»',
  3: '«Quince euros por no fregar una sartén.»',
  4: '«Pagar a alguien para que te grite mientras sufres.»',
  5: '«Tres días en silencio rezando para que no haya mosquitos.»',
  6: '«Somos todos, pero hoy te toca pasar por caja a ti.»',
  7: '«El sueldo entra puntual; las ganas de vivir, no tanto.»',
  8: '«Solo cinco minutos más y recojo la cocina.»',
  9: '«O te sientes deportista de élite o vuelves en muletas.»',
  10: '«Burbujas calientes para olvidar los correos del lunes.»',
  11: '«¿Cambio de vida, moto nueva o flequillo?»',
  12: '«Cobra bien, pero ya no sabes qué día de la semana es.»',
  13: '«Mochila al coche y que sea lo que el tráfico quiera.»',
  14: '«Diez minutos de gloria y tres días con agujetas.»',
  15: '«Te despiertas en pijama sin saber en qué siglo vives.»',
  16: '«Lo importante es la salud, pero un pellizco no estorba.»',
  17: '«Sin contrato, sin factura y con fe en la humanidad.»',
  18: '«Un capítulo más y a dormir. Spoiler: son las tres.»',
  19: '«Pechuga a la plancha mirando con odio a los hidratos.»',
  20: '«Arreglando el país entre risas y copas de más.»',
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCardArtUrl(id) {
  const pngPath = path.join(ART_DIR, `${id}.png`);
  if (!fs.existsSync(pngPath)) {
    throw new Error(`Falta ilustracion de carta obligatoria: ${pngPath}`);
  }
  const jpgPath = path.join(JPG_CACHE_DIR, 'cards', `${id}.jpg`);
  return pathToFileURL(fs.existsSync(jpgPath) ? jpgPath : pngPath).href;
}

function getBoardArtUrl(name) {
  const pngPath = path.join(BOARD_ART_DIR, `${name}.png`);
  if (!fs.existsSync(pngPath)) {
    throw new Error(`Falta ilustracion de tablero obligatoria: ${pngPath}`);
  }
  const jpgPath = path.join(JPG_CACHE_DIR, 'board', `${name}.jpg`);
  return pathToFileURL(fs.existsSync(jpgPath) ? jpgPath : pngPath).href;
}

// ==================== ICONOS SVG VECTORIALES ====================

function svgBlockIcon(icon, size = 12, color = 'currentColor') {
  switch (icon) {
    case 'contratos':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
    case 'economia':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.6-.9-1.6-1.5-2.8-1.5-1.9 0-3.2 1.1-3.2 2.5 0 3.2 6.5 1.2 6.5 4.4 0 1.4-1.3 2.6-3.3 2.6-1.4 0-2.5-.6-3.2-1.6"/><line x1="12" y1="6.5" x2="12" y2="17.5"/></svg>`;
    case 'vivienda':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><rect x="9.5" y="13.5" width="5" height="6.5"/></svg>`;
    case 'ocio_salud':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"/><line x1="12" y1="2.5" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="21.5"/><line x1="4.8" y1="4.8" x2="6.6" y2="6.6"/><line x1="17.4" y1="17.4" x2="19.2" y2="19.2"/><line x1="2.5" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="21.5" y2="12"/><line x1="4.8" y1="19.2" x2="6.6" y2="17.4"/><line x1="17.4" y1="6.6" x2="19.2" y2="4.8"/></svg>`;
    case 'relaciones':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.5-9-8.8C1.6 8.1 3.7 5 6.8 5c1.9 0 3.5 1 4.2 2.4.7-1.4 2.3-2.4 4.2-2.4 3.1 0 5.2 3.1 3.8 6.2C19 15.5 12 20 12 20z"/></svg>`;
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2"><circle cx="12" cy="12" r="8"/></svg>`;
  }
}

function svgTypeIcon(type, size = 11, color = 'currentColor') {
  switch (type) {
    case 'bombilla':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"/></svg>`;
    case 'diablillo':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7L3 3l4.5 2"/><path d="M19 7l2-4-4.5 2"/><circle cx="12" cy="13" r="7.5"/><path d="M9 12l1.5 1"/><path d="M15 12l-1.5 1"/><path d="M9 16.5c1 .8 5 .8 6 0"/></svg>`;
    case 'escudo':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l8 3.2v6c0 5.2-3.4 9.1-8 10.3-4.6-1.2-8-5.1-8-10.3v-6l8-3.2z"/></svg>`;
    case 'pacto':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 12l2 2a2.2 2.2 0 0 0 3.1 0l4.4-4.4a2.2 2.2 0 0 0 0-3.1l-1.4-1.4a2.2 2.2 0 0 0-3.1 0L14 7"/><path d="M13 12l-2-2a2.2 2.2 0 0 0-3.1 0L3.5 14.4a2.2 2.2 0 0 0 0 3.1l1.4 1.4a2.2 2.2 0 0 0 3.1 0L10 17"/></svg>`;
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.8 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
  }
}

function svgStarIcon(size = 18, color = 'currentColor') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 14.9 8.6 21.6 9.5 16.7 14.2 17.9 20.9 12 17.7 6.1 20.9 7.3 14.2 2.4 9.5 9.1 8.6 12 2.5"/></svg>`;
}

function svgDieIcon(size = 9, color = 'currentColor') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="3.5"/><circle cx="8.5" cy="8.5" r="1.5" fill="${color}"/><circle cx="15.5" cy="8.5" r="1.5" fill="${color}"/><circle cx="12" cy="12" r="1.5" fill="${color}"/><circle cx="8.5" cy="15.5" r="1.5" fill="${color}"/><circle cx="15.5" cy="15.5" r="1.5" fill="${color}"/></svg>`;
}

function formatCostPills(cost) {
  const entries = Object.entries(cost || {}).filter(([, v]) => v > 0);
  if (entries.length === 0) return '<span class="pill pill-neutral">Sin coste</span>';
  return entries
    .map(([k, v]) => {
      const m = RESOURCE_META[k];
      return `<span class="pill" style="background:${m.bg}; border-color:${m.border}; color:${m.text};">${v} ${m.name}</span>`;
    })
    .join('');
}

function formatMechanicSections(text) {
  const safe = esc(text);
  return safe.replace(
    /(Inicio:|Ventaja:|Debilidad:|Multiplicador:|Objetivo:|Al comprarlo:|Pasivo:|Al jubilarte:|Reacción:|Plan B[^:]*:|Pacto[^:]*:|Nivel 1:|Nivel 2:)/g,
    '<strong>$1</strong>',
  );
}

// ==================== PDF 1: 154 CARTAS ILUSTRADAS (63 x 88 mm) ====================

function buildAllCardsHtml() {
  const cards = [];

  // 1. 10 Personajes Publicos
  for (const ch of data.characters) {
    const t = texts.characters[ch.id];
    const art = getCardArtUrl(ch.id);
    const parts = t.mechanic.split(/(?=(?:Inicio:|Ventaja:|Debilidad:))/g).map((s) => s.trim()).filter(Boolean);
    cards.push(`
      <div class="card-slot-wrap">
        <article class="card card-character" data-card-id="${esc(ch.id)}">
          <header class="card-header" style="background:#2c3540; color:#fbf7ef;">
            <span class="card-title">${esc(ch.name)}</span>
            <span class="card-pill" style="background:#465362; color:#fdf3d7;">Personaje</span>
          </header>
          <div class="art-frame art-character">
            <img src="${art}" alt="${esc(ch.name)}" />
          </div>
          <div class="card-body">
            <div class="mech-box mech-character">
              ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
            </div>
            <div class="flavor-box">${esc(t.flavor)}</div>
          </div>
        </article>
      </div>
    `);
  }

  // 2. 12 Suenos Secretos
  for (const dr of data.secret_dreams) {
    const t = texts.secret_dreams[dr.id];
    const isThreePlus = dr.min_players && dr.min_players >= 3;
    const art = getCardArtUrl(dr.id);
    const parts = t.mechanic.split(/(?=(?:Multiplicador:|Objetivo:))/g).map((s) => s.trim()).filter(Boolean);
    cards.push(`
      <div class="card-slot-wrap">
        <article class="card card-dream" data-card-id="${esc(dr.id)}">
          <header class="card-header" style="background:#382e6e; color:#fdf3d7;">
            <span class="card-title">${esc(dr.name)}</span>
            <span class="card-pill" style="background:#524496; color:#fef0c3;">Sueño Secreto</span>
          </header>
          <div class="art-frame art-standard">
            <img src="${art}" alt="${esc(dr.name)}" />
            ${isThreePlus ? `<span class="overlay-badge-3plus">3+ jugadores</span>` : ''}
          </div>
          <div class="card-body">
            <div class="mech-box mech-dream">
              ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
            </div>
            <div class="flavor-box">${esc(t.flavor)}</div>
          </div>
        </article>
      </div>
    `);
  }

  // 3. 24 Hitos de Vida (leyendo h.pts y tags lowercase "hogar")
  for (const h of data.hitos) {
    const t = texts.hitos[h.id];
    const isHogar = (h.tags || []).some((tag) => String(tag).toLowerCase() === 'hogar');
    const ptsVal = h.pts ?? h.points ?? h.victory_points;
    if (typeof ptsVal !== 'number') {
      throw new Error(`Hito sin campo numerico de puntos: ${h.id}`);
    }
    const levelColor = h.level === 2 ? '#8f3915' : '#166e5e';
    const levelSoft = h.level === 2 ? '#fce8dc' : '#dff5ef';
    const art = getCardArtUrl(h.id);
    const parts = t.mechanic.split(/(?=(?:Al comprarlo:|Pasivo:|Al jubilarte:))/g).map((s) => s.trim()).filter(Boolean);
    cards.push(`
      <div class="card-slot-wrap">
        <article class="card card-hito" data-card-id="${esc(h.id)}">
          <header class="card-header" style="background:${levelColor}; color:#ffffff;">
            <span class="card-title">${esc(h.name)}</span>
            <span class="card-pill" style="background:rgba(255,255,255,0.2); color:#ffffff;">Nivel ${h.level}</span>
          </header>
          <div class="art-frame art-hito">
            <img src="${art}" alt="${esc(h.name)}" />
            <span class="overlay-pts">+${ptsVal} puntos</span>
            ${isHogar ? `<span class="overlay-hogar">Hogar</span>` : ''}
          </div>
          <div class="hito-cost-bar" style="background:${levelSoft};">
            <span class="cost-label">Coste:</span>
            ${formatCostPills(h.cost)}
          </div>
          <div class="card-body">
            <div class="mech-box mech-hito">
              ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
            </div>
            <div class="flavor-box">${esc(t.flavor)}</div>
          </div>
        </article>
      </div>
    `);
  }

  // 4. 16 Eventos del Sistema (exactamente los 4 positivos especificados)
  const POSITIVE_EVENT_IDS = new Set(['apagon_redes', 'puente_mayo', 'devolucion_hacienda', 'black_friday']);
  let positiveEventsCount = 0;
  for (const ev of data.system_events) {
    const t = texts.system_events[ev.id];
    const bm = BLOCK_META[ev.icon] || BLOCK_META.contratos;
    const isPos = POSITIVE_EVENT_IDS.has(ev.id);
    if (isPos) positiveEventsCount++;
    const art = getCardArtUrl(ev.id);
    const headerBg = isPos ? '#227848' : bm.color;
    cards.push(`
      <div class="card-slot-wrap">
        <article class="card card-event ${isPos ? 'event-positive' : 'event-negative'}" data-card-id="${esc(ev.id)}" data-event-positive="${isPos}">
          <header class="card-header" style="background:${headerBg}; color:#ffffff;">
            <span class="header-icon">${svgBlockIcon(ev.icon, 12, '#ffffff')}</span>
            <span class="card-title">${esc(ev.name)}</span>
            <span class="card-pill" style="background:rgba(255,255,255,0.22); color:#ffffff;">Evento</span>
          </header>
          <div class="event-subbar" style="background:${isPos ? '#e0f4e8' : bm.bg}; border-bottom-color:${isPos ? '#278a52' : bm.border};">
            <span class="event-block-name" style="color:${isPos ? '#134d2c' : bm.color};">${bm.name}</span>
            <span class="sentiment-badge ${isPos ? 'sent-pos' : 'sent-neg'}">${isPos ? 'Evento positivo' : 'Evento negativo'}</span>
          </div>
          <div class="art-frame art-event">
            <img src="${art}" alt="${esc(ev.name)}" />
          </div>
          <div class="card-body">
            <div class="mech-box mech-event">
              <div class="mech-line">${formatMechanicSections(t.mechanic)}</div>
            </div>
            <div class="flavor-box">${esc(t.flavor)}</div>
          </div>
        </article>
      </div>
    `);
  }
  if (positiveEventsCount !== 4) {
    throw new Error(`Se esperaban 4 eventos positivos y se detectaron ${positiveEventsCount}`);
  }

  // 5. 92 Cartas del Mazo Principal (con arte propio para las 3 variantes de abogado_picapleitos)
  for (const c of data.main_deck) {
    const t = texts.main_deck[c.id];
    const bm = BLOCK_META[c.icon] || BLOCK_META.contratos;
    const tm = TYPE_META[c.type] || TYPE_META.bombilla;

    const instances = [];
    if (c.id === 'abogado_picapleitos' && Array.isArray(t.variants)) {
      const variantArtMap = {
        'Abogado picapleitos': 'abogado_picapleitos',
        'Letra pequeña del contrato': 'abogado_picapleitos_letra',
        'Cuñado que estudió Derecho': 'abogado_picapleitos_cunado',
      };
      for (const v of t.variants) {
        const artId = variantArtMap[v.name] || 'abogado_picapleitos';
        for (let k = 0; k < v.copies; k++) {
          instances.push({ name: v.name, flavor: v.flavor, artId });
        }
      }
    } else {
      for (let k = 0; k < c.copies; k++) {
        instances.push({ name: t.name || c.name, flavor: t.flavor, artId: c.id });
      }
    }

    for (let idx = 0; idx < instances.length; idx++) {
      const inst = instances[idx];
      const art = getCardArtUrl(inst.artId);
      cards.push(`
        <div class="card-slot-wrap">
          <article class="card card-main" data-card-id="${esc(c.id)}_${idx}" style="border-color:${bm.border};">
            <div class="main-top-bar" style="background:${bm.color}; color:#ffffff;">
              <span class="corner-block">
                ${svgBlockIcon(c.icon, 11, '#ffffff')}
                <span>${bm.name}</span>
              </span>
              <span class="corner-type" style="background:${tm.bg}; color:${tm.color}; border-color:${tm.border};">
                ${svgTypeIcon(c.type, 10, tm.color)}
                <span>${tm.name}</span>
              </span>
            </div>
            <div class="main-title-bar" style="background:${bm.bg}; border-bottom-color:${bm.border};">
              <div class="main-card-title">${esc(inst.name)}</div>
            </div>
            <div class="art-frame art-main">
              <img src="${art}" alt="${esc(inst.name)}" />
            </div>
            <div class="card-body">
              <div class="mech-box mech-main">
                <div class="mech-line">${formatMechanicSections(t.mechanic)}</div>
              </div>
              <div class="flavor-box">${esc(inst.flavor)}</div>
            </div>
          </article>
        </div>
      `);
    }
  }

  if (cards.length !== 154) {
    throw new Error(`Se esperaban 154 cartas fisicas y se generaron ${cards.length}`);
  }

  const pages = [];
  for (let i = 0; i < cards.length; i += 9) {
    const slice = cards.slice(i, i + 9);
    const pageNum = Math.floor(i / 9) + 1;
    const totalPages = Math.ceil(cards.length / 9);
    pages.push(`
      <section class="a4-sheet">
        <div class="crop-layer">
          ${[0, 63, 126, 189]
            .map(
              (x) => `
            <span class="crop-v" style="left:${10.5 + x}mm; top:9.5mm; height:5mm;"></span>
            <span class="crop-v" style="left:${10.5 + x}mm; top:282.5mm; height:5mm;"></span>
          `,
            )
            .join('')}
          ${[0, 88, 176, 264]
            .map(
              (y) => `
            <span class="crop-h" style="top:${16.5 + y}mm; left:4mm; width:5mm;"></span>
            <span class="crop-h" style="top:${16.5 + y}mm; left:201mm; width:5mm;"></span>
          `,
            )
            .join('')}
        </div>
        <div class="sheet-footer">Perfect Life · Cartas (63 x 88 mm) · Hoja ${pageNum} de ${totalPages}</div>
        <div class="cards-grid">
          ${slice.join('\n')}
        </div>
      </section>
    `);
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life — 154 Cartas</title>
${GOOGLE_FONTS_LINK}
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Nunito', 'Liberation Sans', sans-serif;
    color: #26231f;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-sheet {
    position: relative;
    width: 210mm;
    height: 297mm;
    page-break-after: always;
    overflow: hidden;
    background: #ffffff;
  }
  .a4-sheet:last-child { page-break-after: auto; }
  .crop-layer { position: absolute; inset: 0; pointer-events: none; }
  .crop-v { position: absolute; width: 0.22mm; background: #9c9487; }
  .crop-h { position: absolute; height: 0.22mm; background: #9c9487; }
  .sheet-footer {
    position: absolute;
    bottom: 4.5mm;
    left: 10.5mm;
    right: 10.5mm;
    font-size: 7pt;
    color: #7c7468;
    text-align: right;
  }
  .cards-grid {
    position: absolute;
    top: 16.5mm;
    left: 10.5mm;
    width: 189mm;
    height: 264mm;
    display: grid;
    grid-template-columns: repeat(3, 63mm);
    grid-template-rows: repeat(3, 88mm);
  }
  .card-slot-wrap {
    width: 63mm;
    height: 88mm;
    padding: 0.7mm;
    display: flex;
  }
  .card {
    width: 100%;
    height: 100%;
    border-radius: 3.5mm;
    border: 0.48mm solid #26231f;
    background: #fbf7ef;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }
  .card-header {
    display: flex;
    align-items: center;
    gap: 1.2mm;
    padding: 1.5mm 2.2mm;
    min-height: 7mm;
  }
  .header-icon { display: inline-flex; align-items: center; flex-shrink: 0; }
  .card-title {
    font-family: 'Baloo 2', 'Nunito', sans-serif;
    font-size: 8.8pt;
    font-weight: 800;
    line-height: 1.05;
    flex: 1;
  }
  .card-pill {
    font-size: 5.5pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.25px;
    padding: 0.45mm 1.3mm;
    border-radius: 1.2mm;
    white-space: nowrap;
  }

  /* Marcos de ilustracion protagonista */
  .art-frame {
    position: relative;
    width: 100%;
    overflow: hidden;
    background: #efe8da;
    border-bottom: 0.35mm solid #26231f;
    flex-shrink: 0;
  }
  .art-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .art-character { height: 29mm; }
  .art-standard { height: 32mm; }
  .art-hito { height: 27.5mm; }
  .art-event { height: 27.5mm; }
  .art-main { height: 27mm; }

  /* Insignias sobre ilustracion */
  .overlay-badge-3plus {
    position: absolute;
    top: 1.4mm;
    right: 1.6mm;
    background: #b52424;
    color: #ffffff;
    font-family: 'Baloo 2', sans-serif;
    font-size: 6.4pt;
    font-weight: 700;
    padding: 0.3mm 1.8mm;
    border-radius: 1.4mm;
    border: 0.3mm solid #ffffff;
  }
  .overlay-pts {
    position: absolute;
    bottom: 1.3mm;
    right: 1.5mm;
    background: #26231f;
    color: #fdf3d7;
    font-family: 'Baloo 2', sans-serif;
    font-size: 7.4pt;
    font-weight: 800;
    padding: 0.25mm 2mm;
    border-radius: 1.6mm;
    border: 0.32mm solid #fdf3d7;
    line-height: 1.15;
  }
  .overlay-hogar {
    position: absolute;
    top: 1.3mm;
    left: 1.5mm;
    background: #fce8dc;
    color: #8f3915;
    font-family: 'Baloo 2', sans-serif;
    font-size: 6.5pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    padding: 0.2mm 1.8mm;
    border-radius: 1.4mm;
    border: 0.35mm solid #ba4f1d;
    line-height: 1.15;
  }

  /* Barra de coste en Hitos */
  .hito-cost-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.9mm;
    padding: 1.1mm 2mm;
    border-bottom: 0.3mm solid #d8cfc0;
    flex-shrink: 0;
  }
  .cost-label {
    font-size: 6pt;
    font-weight: 800;
    color: #4a443b;
  }
  .pill {
    font-size: 5.9pt;
    font-weight: 800;
    padding: 0.3mm 1.3mm;
    border-radius: 1.1mm;
    border: 0.28mm solid #c9c0b0;
    line-height: 1.1;
  }
  .pill-neutral { background: #f2ece0; color: #3d3830; }

  /* Eventos */
  .event-subbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.9mm 2mm;
    border-bottom: 0.3mm solid #c9c0b0;
    flex-shrink: 0;
  }
  .event-block-name {
    font-size: 6pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.25px;
  }
  .sentiment-badge {
    font-size: 5.8pt;
    font-weight: 800;
    padding: 0.25mm 1.4mm;
    border-radius: 1.2mm;
  }
  .sent-pos { background: #278a52; color: #ffffff; }
  .sent-neg { background: #b82929; color: #ffffff; }

  /* Mazo Principal */
  .main-top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1.1mm 2mm;
    min-height: 5.6mm;
    flex-shrink: 0;
  }
  .corner-block {
    display: inline-flex;
    align-items: center;
    gap: 0.9mm;
    font-size: 5.9pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.2px;
  }
  .corner-type {
    display: inline-flex;
    align-items: center;
    gap: 0.7mm;
    font-size: 5.6pt;
    font-weight: 800;
    padding: 0.3mm 1.3mm;
    border-radius: 1.1mm;
    border: 0.25mm solid transparent;
  }
  .main-title-bar {
    padding: 1.1mm 2.1mm;
    border-bottom: 0.3mm solid #c9c0b0;
    min-height: 6.4mm;
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }
  .main-card-title {
    font-family: 'Baloo 2', 'Nunito', sans-serif;
    font-size: 8.6pt;
    font-weight: 800;
    line-height: 1.05;
    color: #26231f;
  }

  /* Cuerpo mecanico y frase satirica */
  .card-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 1.5mm 1.9mm 1.5mm;
    gap: 1mm;
    min-height: 0;
    overflow: hidden;
  }
  .mech-box {
    background: #ffffff;
    border: 0.28mm solid #dcd3c4;
    border-radius: 1.6mm;
    padding: 1.3mm 1.6mm;
    font-size: 6.25pt;
    line-height: 1.22;
    color: #26231f;
    display: flex;
    flex-direction: column;
    gap: 0.75mm;
  }
  .mech-character {
    font-size: 5.85pt;
    line-height: 1.18;
    padding: 1.15mm 1.45mm;
    gap: 0.6mm;
  }
  .mech-dream {
    font-size: 6.35pt;
    line-height: 1.22;
    gap: 0.9mm;
  }
  .mech-hito {
    font-size: 6.1pt;
    line-height: 1.2;
    padding: 1.15mm 1.45mm;
    gap: 0.65mm;
  }
  .mech-event {
    font-size: 6.35pt;
    line-height: 1.22;
  }
  .mech-main {
    font-size: 6.25pt;
    line-height: 1.2;
  }
  .flavor-box {
    font-size: 5.65pt;
    line-height: 1.15;
    font-style: italic;
    font-weight: 600;
    color: #5c5346;
    padding-top: 0.8mm;
    border-top: 0.22mm dashed #d6ccbc;
  }
  .card-character .flavor-box {
    font-size: 5.35pt;
    line-height: 1.12;
  }
</style>
</head>
<body>
${pages.join('\n')}
</body>
</html>`;
}

// ==================== PDF 2A & 2B: TABLERO 42 x 42 CM (ALTERNADO + ILUSTRADO) ====================

function getTileResourceKey(sp) {
  if (sp.type === 'corner') return null;
  if (sp.type === 'exchange') {
    return Object.keys(sp.params.gain || {})[0] || 'D';
  }
  // Dice tile: buscar el recurso con ganancia positiva
  for (const resObj of Object.values(sp.params || {})) {
    if (resObj && typeof resObj === 'object') {
      for (const [k, v] of Object.entries(resObj)) {
        if (typeof v === 'number' && v > 0 && RESOURCE_META[k]) return k;
      }
    }
  }
  return 'D';
}

function getBoardSpaceAccent(sp) {
  if (sp.type === 'corner') {
    return { bg: '#2c3540', soft: '#f1ece2', border: '#26231f', text: '#fdf3d7', tag: 'Esquina' };
  }
  const rk = getTileResourceKey(sp);
  const rm = RESOURCE_META[rk] || RESOURCE_META.D;
  return { bg: rm.main, soft: rm.bg, border: rm.border, text: '#ffffff', tag: rm.name };
}

function formatBoardSpaceBody(sp) {
  const p = sp.params || {};
  if (sp.type === 'corner') {
    if (sp.number === 1) {
      return `<div class="tile-mech"><strong>Al pasar o caer:</strong> compra hasta 2 Hitos. <strong>Si caes exacto:</strong> -1 recurso en el primero.</div>`;
    }
    if (sp.number === 6) {
      return `<div class="tile-mech"><strong>Pagas:</strong> 1 Dinero por cada 5 de Dinero (mín. 1 si tienes). Si tienes 0: -1 Salud Mental.</div>`;
    }
    if (sp.number === 11) {
      return `<div class="tile-mech"><strong>Elige:</strong> cambia hasta 2 recursos normales 1 por 1, o roba 2 cartas.</div>`;
    }
    if (sp.number === 16) {
      return `<div class="tile-mech"><strong>1 Dinero y un dado:</strong> 1-3 nada; 4-5 +2 Dinero; 6 +4 Dinero. <strong>O pasa:</strong> +1 Salud Mental.</div>`;
    }
  }
  if (sp.type === 'exchange') {
    const payTxt = Object.entries(p.pay || {})
      .map(([k, v]) => `${v} ${RESOURCE_META[k].name}`)
      .join(' y ');
    const gainTxt = Object.entries(p.gain || {})
      .map(([k, v]) => `+${v} ${RESOURCE_META[k].name}`)
      .join(' y ');
    return `
      <div class="tile-ex">
        <span class="ex-chip ex-pay">Pagas ${payTxt}</span>
        <span class="ex-chip ex-gain">Ganas ${gainTxt}</span>
      </div>
    `;
  }
  if (sp.type === 'dice') {
    const rows = Object.entries(p).map(([range, resObj]) => {
      const rangeLabel = range.includes('-') ? range.replace('-', ' a ') : range;
      const eff = Object.entries(resObj)
        .map(([k, v]) => `${v > 0 ? `+${v}` : v} ${RESOURCE_META[k].name}`)
        .join(', ');
      return `<div class="dice-line"><strong>${rangeLabel}:</strong> ${eff}</div>`;
    });
    return `<div class="tile-dice"><div class="dice-tag">${svgDieIcon(8, '#26231f')} Un dado</div>${rows.join('')}</div>`;
  }
  return '';
}

function buildBoardInnerMarkup() {
  const coords = {
    1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [1, 4], 5: [1, 5], 6: [1, 6],
    7: [2, 6], 8: [3, 6], 9: [4, 6], 10: [5, 6],
    11: [6, 6], 12: [6, 5], 13: [6, 4], 14: [6, 3], 15: [6, 2], 16: [6, 1],
    17: [5, 1], 18: [4, 1], 19: [3, 1], 20: [2, 1],
  };

  const tilesHtml = data.board
    .map((sp) => {
      const [row, col] = coords[sp.number];
      const ac = getBoardSpaceAccent(sp);
      const art = getBoardArtUrl(`casilla_${sp.number}`);
      const flavor = BOARD_FLAVORS[sp.number] || '';
      return `
        <div class="board-tile" style="grid-row:${row}; grid-column:${col}; border-color:${ac.border};">
          <div class="tile-head" style="background:${ac.bg}; color:${ac.text};">
            <span class="tile-num">${sp.number}</span>
            <span class="tile-title-inline">${esc(sp.name)}</span>
          </div>
          <div class="tile-art-wrap">
            <img src="${art}" alt="${esc(sp.name)}" />
          </div>
          <div class="tile-lower" style="background:${ac.soft};">
            ${formatBoardSpaceBody(sp)}
            <div class="tile-flavor">${esc(flavor)}</div>
          </div>
        </div>
      `;
    })
    .join('\n');

  const ages = [25, 30, 35, 40, 45, 50, 55, 60];
  const agingSet = new Set([30, 40, 50, 60]);
  const roundsHtml = ages
    .map(
      (age) => `
      <div class="round-slot ${agingSet.has(age) ? 'round-aging' : ''}">
        <div class="round-age">${age}</div>
        <div class="round-sub">${agingSet.has(age) ? 'Envejecimiento' : 'años'}</div>
      </div>
    `,
    )
    .join('');

  const centerBg = getBoardArtUrl('centro');

  return `
    <div class="board-frame">
      <div class="board-grid">
        ${tilesHtml}
        <div class="board-center" style="background-image:url('${centerBg}');">
          <div class="center-scrim">
            <div class="center-header-row">
              <div class="brand-title">PERFECT LIFE</div>
            </div>

            <div class="center-market-block">
              <div class="center-label">Mercado de Hitos</div>
              <div class="hitos-slots">
                <div class="card-slot-empty"></div>
                <div class="card-slot-empty"></div>
                <div class="card-slot-empty"></div>
              </div>
            </div>

            <div class="center-mid-row">
              <div class="event-slot-col">
                <div class="center-label">Evento del Sistema</div>
                <div class="card-slot-empty card-slot-event"></div>
              </div>
              <div class="center-rounds-col">
                <div class="center-rounds-box">
                  <div class="rounds-title">Rondas</div>
                  <div class="rounds-track">
                    ${roundsHtml}
                    <div class="round-slot round-retire">
                      <div class="round-age">65</div>
                      <div class="round-sub">Jubilación</div>
                    </div>
                  </div>
                  <div class="rounds-note">Al llegar a los 30, 40, 50 y 60 años, todos los jugadores pierden 1 de Salud Física.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

const BOARD_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Nunito', 'Liberation Sans', sans-serif;
    color: #26231f;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  /* 6 x 6 casillas -> tablero activo 384 x 384 mm (64 mm por casilla; centro 256 x 256 mm) */
  .board-frame {
    width: 384mm;
    height: 384mm;
    background: #26231f;
    padding: 1mm;
    border-radius: 3mm;
  }
  .board-grid {
    width: 382mm;
    height: 382mm;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    grid-template-rows: repeat(6, 1fr);
    gap: 0.8mm;
    background: #d8cfc0;
    padding: 0.8mm;
    border-radius: 2mm;
  }
  .board-tile {
    background: #fbf7ef;
    border: 0.45mm solid #26231f;
    border-radius: 2mm;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .tile-head {
    display: flex;
    align-items: center;
    gap: 1.4mm;
    padding: 1mm 1.5mm;
    min-height: 6.2mm;
    flex-shrink: 0;
  }
  .tile-num {
    font-family: 'Baloo 2', sans-serif;
    font-size: 9.5pt;
    font-weight: 800;
    background: rgba(255,255,255,0.22);
    border-radius: 1.2mm;
    padding: 0 1.4mm;
    line-height: 1.15;
    flex-shrink: 0;
  }
  .tile-title-inline {
    font-family: 'Baloo 2', sans-serif;
    font-size: 7.4pt;
    font-weight: 800;
    line-height: 1.02;
    flex: 1;
  }
  .tile-art-wrap {
    height: 27mm;
    width: 100%;
    overflow: hidden;
    border-bottom: 0.35mm solid #26231f;
    flex-shrink: 0;
  }
  .tile-art-wrap img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .tile-lower {
    flex: 1;
    padding: 1.2mm 1.4mm 1mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 0.7mm;
    overflow: hidden;
  }
  .tile-mech {
    font-size: 6pt;
    line-height: 1.16;
    color: #26231f;
  }
  .tile-ex {
    display: flex;
    flex-direction: column;
    gap: 0.8mm;
  }
  .ex-chip {
    display: block;
    font-size: 6.3pt;
    font-weight: 800;
    padding: 0.65mm 1.4mm;
    border-radius: 1.1mm;
    line-height: 1.1;
  }
  .ex-pay { background: #fde2e2; color: #941b1b; border: 0.25mm solid #e09191; }
  .ex-gain { background: #dcf4e6; color: #13542f; border: 0.25mm solid #6ec291; }
  .tile-dice {
    display: flex;
    flex-direction: column;
    gap: 0.45mm;
    font-size: 5.9pt;
    line-height: 1.12;
  }
  .dice-tag {
    display: inline-flex;
    align-items: center;
    gap: 0.8mm;
    font-weight: 800;
    font-size: 6pt;
    color: #3d3830;
  }
  .dice-line { color: #26231f; }
  .tile-flavor {
    font-size: 5.3pt;
    line-height: 1.12;
    font-style: italic;
    font-weight: 600;
    color: #544b3e;
    border-top: 0.2mm dashed rgba(38,35,31,0.22);
    padding-top: 0.6mm;
  }

  /* Centro del tablero (4 x 4 = ~253 x 253 mm) */
  .board-center {
    grid-row: 2 / 6;
    grid-column: 2 / 6;
    background-size: cover;
    background-position: center;
    border: 0.45mm solid #26231f;
    border-radius: 2mm;
    overflow: hidden;
    position: relative;
  }
  .center-scrim {
    width: 100%;
    height: 100%;
    background: rgba(251, 247, 239, 0.42);
    padding: 4.5mm 6mm 5mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .center-header-row {
    text-align: center;
  }
  .brand-title {
    display: inline-block;
    font-family: 'Baloo 2', sans-serif;
    font-size: 30pt;
    font-weight: 800;
    letter-spacing: 1.5px;
    color: #26231f;
    background: rgba(251, 247, 239, 0.9);
    border: 0.6mm solid #26231f;
    border-radius: 3.5mm;
    padding: 0.5mm 8mm;
    line-height: 1.05;
  }
  .center-label {
    font-family: 'Baloo 2', sans-serif;
    font-size: 10.5pt;
    font-weight: 800;
    color: #26231f;
    background: rgba(251, 247, 239, 0.88);
    display: inline-block;
    padding: 0.3mm 3mm;
    border-radius: 1.6mm;
    border: 0.35mm solid rgba(38,35,31,0.35);
    margin-bottom: 1.8mm;
  }
  .center-market-block {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .hitos-slots {
    display: flex;
    justify-content: center;
    gap: 8mm;
  }
  .card-slot-empty {
    width: 65mm;
    height: 90mm;
    border: 0.7mm dashed #26231f;
    border-radius: 4mm;
    background: rgba(255, 255, 255, 0.52);
  }
  .card-slot-event {
    border-color: #b87a0e;
    background: rgba(253, 243, 215, 0.55);
  }
  .center-mid-row {
    display: flex;
    align-items: flex-end;
    gap: 6mm;
  }
  .event-slot-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex-shrink: 0;
  }
  .center-rounds-col {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .center-rounds-box {
    background: rgba(251, 247, 239, 0.94);
    border: 0.55mm solid #26231f;
    border-radius: 3mm;
    padding: 3mm 3.5mm;
  }
  .rounds-title {
    font-family: 'Baloo 2', sans-serif;
    font-size: 11pt;
    font-weight: 800;
    color: #26231f;
    margin-bottom: 1.8mm;
  }
  .rounds-track {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1.8mm;
  }
  .round-slot {
    border: 0.45mm solid #a89f91;
    border-radius: 2mm;
    background: #ffffff;
    padding: 2mm 1mm;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 15.5mm;
  }
  .round-aging {
    background: #fde2e2;
    border-color: #b82929;
    border-width: 0.65mm;
  }
  .round-retire {
    background: #26231f;
    border-color: #26231f;
    color: #fdf3d7;
  }
  .round-age {
    font-family: 'Baloo 2', sans-serif;
    font-size: 14pt;
    font-weight: 800;
    line-height: 1;
  }
  .round-aging .round-age { color: #9c1c1c; }
  .round-sub {
    font-size: 6pt;
    font-weight: 700;
    margin-top: 0.6mm;
    color: #6b6358;
  }
  .round-aging .round-sub { color: #9c1c1c; }
  .round-retire .round-sub { color: #fbe7b2; }
  .rounds-note {
    margin-top: 2.2mm;
    font-size: 7.4pt;
    font-weight: 800;
    color: #9c1c1c;
    text-align: center;
    line-height: 1.25;
  }
`;

function buildBoard42x42Html() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life — Tablero 42 x 42 cm</title>
${GOOGLE_FONTS_LINK}
<style>
  @page { size: 420mm 420mm; margin: 0; }
  ${BOARD_CSS}
  body {
    width: 420mm;
    height: 420mm;
    background: #ede5d5;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
</head>
<body>
${buildBoardInnerMarkup()}
</body>
</html>`;
}

function buildBoard4xA4Html() {
  const quadrants = [
    { label: 'Hoja 1 de 4 · Superior izquierda', offsetX: 0, offsetY: 0, w: 198, h: 198, glueRight: true, glueBottom: true },
    { label: 'Hoja 2 de 4 · Superior derecha', offsetX: -186, offsetY: 0, w: 198, h: 198, glueLeft: true, glueBottom: true },
    { label: 'Hoja 3 de 4 · Inferior izquierda', offsetX: 0, offsetY: -186, w: 198, h: 198, glueRight: true, glueTop: true },
    { label: 'Hoja 4 de 4 · Inferior derecha', offsetX: -186, offsetY: -186, w: 198, h: 198, glueLeft: true, glueTop: true },
  ];

  const boardMarkup = buildBoardInnerMarkup();
  const pages = quadrants
    .map(
      (q) => `
      <section class="a4-tile-page">
        <div class="tile-page-header">
          <strong>Perfect Life — Tablero casero (4 hojas A4)</strong> · ${q.label} · Recorta por la línea exterior y pega usando el solape de 6 mm.
        </div>
        <div class="tile-viewport" style="width:${q.w}mm; height:${q.h}mm;">
          <div class="tile-inner" style="transform:translate(${q.offsetX}mm, ${q.offsetY}mm);">
            ${boardMarkup}
          </div>
          ${q.glueRight ? `<div class="seam-guide seam-right">Solape 6 mm</div>` : ''}
          ${q.glueLeft ? `<div class="seam-guide seam-left">Solape 6 mm</div>` : ''}
          ${q.glueBottom ? `<div class="seam-guide seam-bottom">Solape 6 mm</div>` : ''}
          ${q.glueTop ? `<div class="seam-guide seam-top">Solape 6 mm</div>` : ''}
        </div>
      </section>
    `,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life — Tablero 4 x A4</title>
${GOOGLE_FONTS_LINK}
<style>
  @page { size: 210mm 297mm; margin: 0; }
  ${BOARD_CSS}
  body { background: #ffffff; }
  .a4-tile-page {
    position: relative;
    width: 210mm;
    height: 297mm;
    page-break-after: always;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5mm;
    background: #ffffff;
  }
  .a4-tile-page:last-child { page-break-after: auto; }
  .tile-page-header {
    font-size: 8pt;
    color: #4a443b;
    text-align: center;
    width: 198mm;
  }
  .tile-viewport {
    position: relative;
    overflow: hidden;
    border: 0.35mm dashed #7c7468;
    background: #f5efe3;
  }
  .tile-inner {
    position: absolute;
    top: 0;
    left: 0;
    width: 384mm;
    height: 384mm;
  }
  .seam-guide {
    position: absolute;
    font-size: 6pt;
    font-weight: 800;
    color: #4a443b;
    background: rgba(255,255,255,0.82);
    padding: 0.5mm 1.5mm;
    pointer-events: none;
  }
  .seam-right { top: 50%; right: 0; border-left: 0.3mm dashed #b82929; transform: translateY(-50%); }
  .seam-left { top: 50%; left: 0; border-right: 0.3mm dashed #b82929; transform: translateY(-50%); }
  .seam-bottom { bottom: 0; left: 50%; border-top: 0.3mm dashed #b82929; transform: translateX(-50%); }
  .seam-top { top: 0; left: 50%; border-bottom: 0.3mm dashed #b82929; transform: translateX(-50%); }
</style>
</head>
<body>
${pages}
</body>
</html>`;
}

// ==================== PDF 3: TARJETA DE JUGADOR NEUTRA (1 HOJA A4 = 2 COPIAS A5) ====================

function buildResourceTrack(key) {
  const m = RESOURCE_META[key];
  const topCells = Array.from(
    { length: 10 },
    (_, i) => `<div class="track-cell" style="background:${m.bg}; border-color:${m.border}; color:${m.text};">${i + 1}</div>`,
  ).join('');
  const botCells = Array.from(
    { length: 10 },
    (_, i) => `<div class="track-cell" style="background:${m.cell}; border-color:${m.border}; color:${m.text};">${i + 11}</div>`,
  ).join('');
  return `
    <div class="res-track-grid" style="border-color:${m.border};">
      <div class="track-zero" style="background:${m.main}; color:#ffffff; border-color:${m.border};">
        <span class="zero-name">${m.name}</span>
        <span class="zero-num">0</span>
      </div>
      ${topCells}
      ${botCells}
    </div>
  `;
}

function buildSfTrack() {
  const m = RESOURCE_META.SF;
  const cells = Array.from({ length: 10 }, (_, i) => {
    const n = i + 1;
    const is8 = n === 8;
    return `
      <div class="sf-cell ${is8 ? 'sf-eight' : ''}" style="background:${is8 ? '#9adbb5' : m.bg}; border-color:${m.border}; color:${m.text};">
        ${n}
      </div>
    `;
  }).join('');

  return `
    <div class="sf-track-grid" style="border-color:${m.border};">
      <div class="sf-zero" style="background:${m.main}; color:#ffffff; border-color:${m.border};">
        <span class="sf-zero-name">Salud Física</span>
        <span class="sf-zero-num">0</span>
      </div>
      ${cells}
    </div>
  `;
}

function buildSinglePlayerCard() {
  return `
    <article class="player-mat">
      <header class="mat-header">
        <div class="mat-header-left">
          <span class="mat-game">PERFECT LIFE</span>
          <span class="mat-sub">Tarjeta de jugador</span>
        </div>
        <span class="mat-badge">Inicio estándar: 2 Dinero, 2 Tiempo Libre, 2 Salud Mental, 10 Salud Física</span>
      </header>
      <div class="mat-content">
        <div class="tracks-section">
          ${buildResourceTrack('D')}
          ${buildResourceTrack('TL')}
          ${buildResourceTrack('SM')}
          <div class="tracks-note">Si superas 20, coloca 2 fichas juntas desde el 1 (21 a 40). Si vuelves a 20 o menos, deja 1 sola ficha.</div>
          ${buildSfTrack()}
          <div class="sf-note">Umbral de jubilación en 8: pierdes 1 punto por cada punto faltante. Al ganar Salud Física estando en 10, cada sobrante da +1 de Dinero, Tiempo Libre o Salud Mental.</div>
        </div>
        <div class="mat-reference">
          <div class="ref-title">Estructura de ronda y turno</div>
          <div class="ref-cols">
            <div><strong>1. Fase del Sistema:</strong> avanza la edad (en 30, 40, 50 y 60 años todos pierden 1 de Salud Física), revela Evento (Rondas 2 a 8) y cobra rentas de Pactos.</div>
            <div><strong>2. Movimiento y Mercado:</strong> tira dos dados y avanza. Al pasar o caer en Mercado de Hitos compra hasta 2 Hitos (máximo 4 en total; 1 recurso menos en el primero si caes exacto).</div>
            <div><strong>3. Casilla (o Plan B):</strong> resuelve la casilla o usa Plan B en casillas de intercambio: gana +1 del recurso de la casilla o roba 1 carta.</div>
            <div><strong>4. Cartas y cierre:</strong> juega 1 carta, un Combo de 2 o 3 del mismo bloque, descarta 2 para robar 1 o pasa. Al cerrar roba 1 carta y ajusta a límite 5. Voltea boca abajo habilidades usadas hasta la siguiente ronda.</div>
          </div>
        </div>
      </div>
    </article>
  `;
}

function buildPlayerCardA4Html() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life — Tarjeta de jugador</title>
${GOOGLE_FONTS_LINK}
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Nunito', 'Liberation Sans', sans-serif;
    color: #26231f;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-mat-page {
    position: relative;
    width: 210mm;
    height: 297mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 7mm 6mm;
  }
  .mat-stack {
    width: 198mm;
    display: flex;
    flex-direction: column;
    gap: 3mm;
  }
  .cut-line {
    border-top: 0.35mm dashed #9c9487;
    text-align: center;
    font-size: 6.2pt;
    color: #8c8376;
    line-height: 1;
    padding-top: 0.7mm;
  }
  .player-mat {
    width: 198mm;
    height: 136mm;
    border: 0.65mm solid #26231f;
    border-radius: 3.5mm;
    background: #fbf7ef;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .mat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2mm 3.5mm;
    background: #2c3540;
    color: #fbf7ef;
  }
  .mat-header-left { display: flex; align-items: baseline; gap: 2.5mm; }
  .mat-game {
    font-family: 'Baloo 2', sans-serif;
    font-size: 13pt;
    font-weight: 800;
    letter-spacing: 0.8px;
    color: #fdf3d7;
    line-height: 1;
  }
  .mat-sub {
    font-family: 'Baloo 2', sans-serif;
    font-size: 9pt;
    font-weight: 700;
    color: #e2dacd;
  }
  .mat-badge {
    font-size: 6.2pt;
    font-weight: 700;
    background: rgba(255,255,255,0.14);
    border: 0.25mm solid rgba(255,255,255,0.22);
    padding: 0.7mm 2.2mm;
    border-radius: 1.4mm;
    color: #fbf7ef;
  }
  .mat-content {
    flex: 1;
    padding: 2.4mm 3mm 2.2mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 1.8mm;
  }
  .tracks-section {
    display: flex;
    flex-direction: column;
    gap: 1.6mm;
  }
  .res-track-grid {
    display: grid;
    grid-template-columns: 33mm repeat(10, 1fr);
    grid-template-rows: 9.1mm 9.1mm;
    border: 0.48mm solid #26231f;
    border-radius: 2mm;
    overflow: hidden;
  }
  .track-zero {
    grid-row: 1 / 3;
    grid-column: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-right: 0.48mm solid #26231f;
    padding: 1mm;
    text-align: center;
  }
  .zero-name { font-family: 'Baloo 2', sans-serif; font-size: 8.2pt; font-weight: 800; line-height: 1.05; }
  .zero-num { font-family: 'Baloo 2', sans-serif; font-size: 12pt; font-weight: 800; line-height: 1; margin-top: 0.5mm; }
  .track-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'Baloo 2', sans-serif;
    font-size: 10.5pt;
    font-weight: 800;
    border-right: 0.28mm solid rgba(38,35,31,0.22);
    border-bottom: 0.28mm solid rgba(38,35,31,0.22);
  }
  .tracks-note {
    font-size: 6.4pt;
    font-weight: 700;
    color: #544b3e;
    text-align: center;
  }
  .sf-track-grid {
    display: grid;
    grid-template-columns: 33mm repeat(10, 1fr);
    height: 11.4mm;
    border: 0.48mm solid #278a52;
    border-radius: 2mm;
    overflow: hidden;
  }
  .sf-zero {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.5mm;
    border-right: 0.48mm solid #278a52;
    padding: 0 1.5mm;
  }
  .sf-zero-name { font-family: 'Baloo 2', sans-serif; font-size: 7.8pt; font-weight: 800; }
  .sf-zero-num { font-family: 'Baloo 2', sans-serif; font-size: 10.5pt; font-weight: 800; }
  .sf-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'Baloo 2', sans-serif;
    font-size: 10.5pt;
    font-weight: 800;
    border-right: 0.28mm solid rgba(39,138,82,0.35);
  }
  .sf-eight {
    border-left: 0.65mm solid #134d2c;
    border-right: 0.65mm solid #134d2c;
    font-size: 11.5pt;
  }
  .sf-note {
    font-size: 6.2pt;
    font-weight: 700;
    color: #134d2c;
    text-align: center;
    line-height: 1.2;
  }
  .mat-reference {
    background: #f3ede0;
    border: 0.38mm solid #c9c0b0;
    border-radius: 2mm;
    padding: 1.7mm 2.6mm;
  }
  .ref-title {
    font-family: 'Baloo 2', sans-serif;
    font-size: 7.6pt;
    font-weight: 800;
    color: #26231f;
    margin-bottom: 1mm;
  }
  .ref-cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1mm 3.2mm;
    font-size: 6pt;
    line-height: 1.22;
    color: #2e2a24;
  }
</style>
</head>
<body>
  <section class="a4-mat-page">
    <div class="mat-stack">
      ${buildSinglePlayerCard()}
      <div class="cut-line">Línea de corte</div>
      ${buildSinglePlayerCard()}
    </div>
  </section>
</body>
</html>`;
}

// ==================== PDF 4: HOJAS DE PUNTUACION Y FICHA INICIAL ====================

function buildScoreSheetsHtml() {
  const sheetCard = (idx) => `
    <article class="score-sheet">
      <header class="ss-head">
        <span class="ss-title">PERFECT LIFE · Puntuación Final</span>
        <span class="ss-num">Hoja ${idx}</span>
      </header>
      <table class="ss-table">
        <thead>
          <tr>
            <th class="col-concept">Concepto</th>
            <th>J1</th><th>J2</th><th>J3</th><th>J4</th><th>J5</th><th>J6</th>
          </tr>
        </thead>
        <tbody>
          <tr><td class="col-concept"><strong>Jugador</strong></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept"><strong>Personaje</strong></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept"><strong>Sueño Secreto</strong></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Dinero final</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Tiempo Libre final</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Salud Mental final</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Salud Física final</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept"><strong>Recursos con multiplicador</strong><br/><span class="tiny">Redondea medios puntos hacia arriba</span></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Hitos de Vida (y multiplicador)</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Bonus de Sueño Secreto</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr><td class="col-concept">Penalización Salud Física</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
          <tr class="row-total"><td class="col-concept"><strong>PUNTUACIÓN TOTAL</strong></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        </tbody>
      </table>
      <div class="ss-tiebreakers">
        <strong>Desempates:</strong> 1. Más Hitos de Vida · 2. Mayor Salud Física · 3. Mayor suma de Dinero + Tiempo Libre + Salud Mental (si persiste, victoria compartida).
      </div>
    </article>
  `;

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life — Hojas de Puntuación y Ficha Inicial</title>
${GOOGLE_FONTS_LINK}
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Nunito', 'Liberation Sans', sans-serif;
    color: #26231f;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-score-page {
    width: 210mm;
    height: 297mm;
    padding: 8mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .sheets-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5mm;
  }
  .score-sheet {
    border: 0.45mm dashed #8c8376;
    border-radius: 3mm;
    background: #fbf7ef;
    padding: 3mm;
    display: flex;
    flex-direction: column;
    gap: 2mm;
  }
  .ss-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #2c3540;
    color: #fdf3d7;
    padding: 1.4mm 2.4mm;
    border-radius: 1.8mm;
  }
  .ss-title { font-family: 'Baloo 2', sans-serif; font-size: 8.2pt; font-weight: 800; }
  .ss-num { font-size: 6.4pt; opacity: 0.88; }
  .ss-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 6.3pt;
    background: #ffffff;
  }
  .ss-table th, .ss-table td {
    border: 0.25mm solid #b8afa0;
    padding: 1.2mm 1mm;
    text-align: center;
  }
  .ss-table th { background: #f3ede0; font-weight: 800; }
  .ss-table .col-concept { text-align: left; padding-left: 1.5mm; width: 43%; }
  .tiny { font-size: 5.2pt; color: #6b6358; font-weight: 500; }
  .row-total td { background: #fdf3d7; font-size: 7pt; padding: 1.6mm 1mm; }
  .ss-tiebreakers {
    font-size: 5.8pt;
    line-height: 1.25;
    color: #4a443b;
  }
  .token-zone {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10mm;
    padding-top: 3.5mm;
    border-top: 0.35mm dashed #c9c0b0;
  }
  .first-player-token {
    width: 56mm;
    height: 56mm;
    border-radius: 50%;
    border: 0.7mm dashed #5c5346;
    padding: 2.2mm;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .token-inner {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: radial-gradient(circle at 50% 35%, #fdf3d7 0%, #f5d887 100%);
    border: 1mm solid #b87a0e;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 4mm;
    gap: 1.4mm;
  }
  .token-title {
    font-family: 'Baloo 2', sans-serif;
    font-size: 11.5pt;
    font-weight: 800;
    color: #6e4704;
    line-height: 1.05;
  }
  .token-sub {
    font-size: 6.8pt;
    font-weight: 700;
    color: #7a4f06;
    line-height: 1.22;
  }
  .token-note {
    max-width: 96mm;
    font-size: 7.5pt;
    line-height: 1.4;
    color: #4a443b;
  }
</style>
</head>
<body>
  <section class="a4-score-page">
    <div class="sheets-grid">
      ${sheetCard(1)}
      ${sheetCard(2)}
      ${sheetCard(3)}
      ${sheetCard(4)}
    </div>
    <div class="token-zone">
      <div class="first-player-token">
        <div class="token-inner">
          ${svgStarIcon(20, '#b87a0e')}
          <div class="token-title">Jugador Inicial</div>
          <div class="token-sub">Pasa en sentido horario al empezar cada ronda en 3 a 6 jugadores</div>
        </div>
      </div>
      <div class="token-note">
        <strong>Ficha de Jugador Inicial (recortable):</strong><br/>
        Recorta por la línea exterior discontinua. En partidas de 2 jugadores el orden de turno permanece fijo; en partidas de 3 a 6 jugadores esta ficha pasa al jugador de la izquierda al comienzo de cada nueva ronda.
      </div>
    </div>
  </section>
</body>
</html>`;
}

// ==================== AUDITORIA AUTOMATICA Y EXPORTACION PDF ====================

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const ABBREV_RE = /\b(D|TL|SM|SF|1d6|2d6|pts)\b|\[Hogar\]/g;
const BAD_TOKEN_RE = /\b(undefined|NaN)\b/i;

function auditTextContent(label, text) {
  const emojiMatch = text.match(EMOJI_RE);
  if (emojiMatch) {
    throw new Error(`[AUDITORIA FALLIDA] Emoji detectado en ${label}: "${emojiMatch[0]}"`);
  }
  const abbrevMatches = text.match(ABBREV_RE);
  if (abbrevMatches) {
    throw new Error(`[AUDITORIA FALLIDA] Abreviaturas prohibidas en ${label}: ${[...new Set(abbrevMatches)].join(', ')}`);
  }
  const badMatch = text.match(BAD_TOKEN_RE);
  if (badMatch) {
    throw new Error(`[AUDITORIA FALLIDA] Token invalido en ${label}: "${badMatch[0]}"`);
  }
}

async function renderAndAuditPdf(browser, { name, html, pdfPath, width, height, checkCardOverflow = false, screenshotPath = null }) {
  const tmpHtmlPath = path.join('/tmp', `pnp_${name.replace(/[^a-z0-9]/gi, '_')}.html`);
  fs.writeFileSync(tmpHtmlPath, html, 'utf8');

  const page = await browser.newPage({ viewport: { width: 1400, height: 1800 } });
  await page.goto(pathToFileURL(tmpHtmlPath).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Auditoria de texto renderizado visible
  const visibleText = await page.evaluate(() => document.body.innerText);
  auditTextContent(name, visibleText);

  // 2. Auditoria de desbordamiento y verificacion de imagenes en las 154 cartas
  if (checkCardOverflow) {
    const check = await page.evaluate(() => {
      const bad = [];
      const brokenImgs = [];
      const cards = document.querySelectorAll('.card');
      cards.forEach((card) => {
        const id = card.getAttribute('data-card-id') || 'unknown';
        const body = card.querySelector('.card-body');
        const img = card.querySelector('img');
        if (!img || !img.complete || img.naturalWidth === 0) {
          brokenImgs.push(id);
        }
        if (card.scrollHeight > card.clientHeight + 1) {
          bad.push({ id, where: 'card', scrollH: card.scrollHeight, clientH: card.clientHeight });
        } else if (body && body.scrollHeight > body.clientHeight + 1) {
          bad.push({ id, where: 'card-body', scrollH: body.scrollHeight, clientH: body.clientHeight });
        }
      });
      const posEvents = document.querySelectorAll('.card-event[data-event-positive="true"]').length;
      return { total: cards.length, bad, brokenImgs, posEvents };
    });
    if (check.total !== 154) {
      throw new Error(`[AUDITORIA FALLIDA] Se esperaban 154 cartas y hay ${check.total}`);
    }
    if (check.brokenImgs.length > 0) {
      throw new Error(`[AUDITORIA FALLIDA] Imagenes sin cargar en ${check.brokenImgs.length} cartas: ${check.brokenImgs.slice(0, 10).join(', ')}`);
    }
    if (check.posEvents !== 4) {
      throw new Error(`[AUDITORIA FALLIDA] Se esperaban 4 eventos positivos y hay ${check.posEvents}`);
    }
    if (check.bad.length > 0) {
      throw new Error(`[AUDITORIA FALLIDA] Desbordamiento en ${check.bad.length} cartas: ${JSON.stringify(check.bad.slice(0, 15))}`);
    }
    console.log(`  [OK] 154/154 cartas ilustradas, 0 desbordamientos, 4 eventos positivos verificados.`);
  }

  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath, fullPage: false });
  }

  // 3. Exportar PDF
  await page.pdf({
    path: pdfPath,
    width,
    height,
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
    preferCSSPageSize: true,
  });

  const sizeKb = Math.round(fs.statSync(pdfPath).size / 1024);
  console.log(`  [PDF] ${path.relative(ROOT, pdfPath)} (${sizeKb} KB) — 0 emojis, 0 abreviaturas, 0 undefined`);
  await page.close();
}

async function main() {
  console.log('Generando Print & Play editorial ilustrado de Perfect Life...');
  const chromePath = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) =>
    fs.existsSync(p),
  );
  if (!chromePath) {
    throw new Error('No se encontro Chromium ni Google Chrome instalado en el sistema.');
  }

  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--allow-file-access-from-files'],
  });

  try {
    await renderAndAuditPdf(browser, {
      name: '01_cartas_154_A4.pdf',
      html: buildAllCardsHtml(),
      pdfPath: path.join(OUT_DIR, '01_cartas_154_A4.pdf'),
      width: '210mm',
      height: '297mm',
      checkCardOverflow: true,
      screenshotPath: '/tmp/preview_cards_p1.png',
    });

    await renderAndAuditPdf(browser, {
      name: '02a_tablero_42x42_imprenta.pdf',
      html: buildBoard42x42Html(),
      pdfPath: path.join(OUT_DIR, '02a_tablero_42x42_imprenta.pdf'),
      width: '420mm',
      height: '420mm',
      screenshotPath: '/tmp/preview_board.png',
    });

    await renderAndAuditPdf(browser, {
      name: '02b_tablero_4xA4_casero.pdf',
      html: buildBoard4xA4Html(),
      pdfPath: path.join(OUT_DIR, '02b_tablero_4xA4_casero.pdf'),
      width: '210mm',
      height: '297mm',
    });

    await renderAndAuditPdf(browser, {
      name: '03_tarjeta_jugador_A4.pdf',
      html: buildPlayerCardA4Html(),
      pdfPath: path.join(OUT_DIR, '03_tarjeta_jugador_A4.pdf'),
      width: '210mm',
      height: '297mm',
      screenshotPath: '/tmp/preview_mat.png',
    });

    await renderAndAuditPdf(browser, {
      name: '04_hojas_puntuacion_y_ficha_inicial_A4.pdf',
      html: buildScoreSheetsHtml(),
      pdfPath: path.join(OUT_DIR, '04_hojas_puntuacion_y_ficha_inicial_A4.pdf'),
      width: '210mm',
      height: '297mm',
    });
  } finally {
    await browser.close();
  }

  console.log('Print & Play editorial generado y auditado con exito en pnp_output/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
