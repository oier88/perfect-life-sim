#!/usr/bin/env node
/**
 * Generador automatico de Print & Play para Perfect Life v1.3.3.
 * Produce 5 PDFs listos para imprimir en pnp_output/ y audita:
 *  - 0 emojis
 *  - 0 abreviaturas prohibidas (D, TL, SM, SF, 1d6, 2d6, pts, [Hogar])
 *  - 0 desbordamientos de texto en las 154 cartas (scrollHeight <= clientHeight)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const ART_DIR = path.join(PUBLIC_DIR, 'art');
const OUT_DIR = path.join(ROOT, 'pnp_output');

const data = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'perfect_life_v1.3.3.json'), 'utf8'));
const texts = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'card_texts_v1.3.3.json'), 'utf8'));

fs.mkdirSync(OUT_DIR, { recursive: true });

// ==================== UTILIDADES Y COLORES ====================

const RESOURCE_META = {
  D: { name: 'Dinero', bg: '#fef3c7', border: '#d97706', text: '#92400e', accent: '#b45309' },
  TL: { name: 'Tiempo Libre', bg: '#e0f2fe', border: '#0284c7', text: '#075985', accent: '#0369a1' },
  SM: { name: 'Salud Mental', bg: '#f3e8ff', border: '#9333ea', text: '#6b21a8', accent: '#7e22ce' },
  SF: { name: 'Salud Física', bg: '#dcfce7', border: '#16a34a', text: '#166534', accent: '#15803d' },
};

const BLOCK_META = {
  contratos: { name: 'Contratos', color: '#475569', bg: '#f1f5f9', border: '#64748b' },
  economia: { name: 'Economía', color: '#b45309', bg: '#fef3c7', border: '#d97706' },
  vivienda: { name: 'Vivienda', color: '#9a3412', bg: '#ffedd5', border: '#ea580c' },
  ocio_salud: { name: 'Ocio y Salud', color: '#0369a1', bg: '#e0f2fe', border: '#0284c7' },
  relaciones: { name: 'Relaciones', color: '#7e22ce', bg: '#f3e8ff', border: '#9333ea' },
};

const TYPE_META = {
  bombilla: { name: 'Oportunidad', color: '#a16207', bg: '#fef9c3' },
  diablillo: { name: 'Perrería', color: '#b91c1c', bg: '#fee2e2' },
  escudo: { name: 'Escudo', color: '#1d4ed8', bg: '#dbeafe' },
  pacto: { name: 'Pacto', color: '#0f766e', bg: '#ccfbf1' },
};

const PLAYER_COLORS = [
  { name: 'Azul cobalto', main: '#1d4ed8', soft: '#eff6ff', border: '#93c5fd' },
  { name: 'Terracota', main: '#c2410c', soft: '#fff7ed', border: '#fdba74' },
  { name: 'Verde bosque', main: '#15803d', soft: '#f0fdf4', border: '#86efac' },
  { name: 'Mostaza ocre', main: '#a16207', soft: '#fefce8', border: '#fde047' },
  { name: 'Ciruela', main: '#7e22ce', soft: '#faf5ff', border: '#d8b4fe' },
  { name: 'Turquesa', main: '#0f766e', soft: '#f0fdfa', border: '#5eead4' },
];

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const artCache = new Map();
function getArtDataUri(id) {
  if (artCache.has(id)) return artCache.get(id);
  const p = path.join(ART_DIR, `${id}.png`);
  if (!fs.existsSync(p)) {
    artCache.set(id, null);
    return null;
  }
  const b64 = fs.readFileSync(p).toString('base64');
  const uri = `data:image/png;base64,${b64}`;
  artCache.set(id, uri);
  return uri;
}

// ==================== ICONOS SVG VECTORIALES (CERO EMOJIS) ====================

function svgBlockIcon(icon, size = 14, color = 'currentColor') {
  switch (icon) {
    case 'contratos':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
    case 'economia':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.6-.9-1.6-1.5-2.8-1.5-1.9 0-3.2 1.1-3.2 2.5 0 3.2 6.5 1.2 6.5 4.4 0 1.4-1.3 2.6-3.3 2.6-1.4 0-2.5-.6-3.2-1.6"/><line x1="12" y1="6.5" x2="12" y2="17.5"/></svg>`;
    case 'vivienda':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><rect x="9.5" y="13.5" width="5" height="6.5"/></svg>`;
    case 'ocio_salud':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"/><line x1="12" y1="2.5" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="21.5"/><line x1="4.8" y1="4.8" x2="6.6" y2="6.6"/><line x1="17.4" y1="17.4" x2="19.2" y2="19.2"/><line x1="2.5" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="21.5" y2="12"/><line x1="4.8" y1="19.2" x2="6.6" y2="17.4"/><line x1="17.4" y1="6.6" x2="19.2" y2="4.8"/></svg>`;
    case 'relaciones':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.5-9-8.8C1.6 8.1 3.7 5 6.8 5c1.9 0 3.5 1 4.2 2.4.7-1.4 2.3-2.4 4.2-2.4 3.1 0 5.2 3.1 3.8 6.2C19 15.5 12 20 12 20z"/></svg>`;
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1"><circle cx="12" cy="12" r="8"/></svg>`;
  }
}

function svgTypeIcon(type, size = 14, color = 'currentColor') {
  switch (type) {
    case 'bombilla':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"/></svg>`;
    case 'diablillo':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7L3 3l4.5 2"/><path d="M19 7l2-4-4.5 2"/><circle cx="12" cy="13" r="7.5"/><path d="M9 12l1.5 1"/><path d="M15 12l-1.5 1"/><path d="M9 16.5c1 .8 5 .8 6 0"/></svg>`;
    case 'escudo':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l8 3.2v6c0 5.2-3.4 9.1-8 10.3-4.6-1.2-8-5.1-8-10.3v-6l8-3.2z"/></svg>`;
    case 'pacto':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M11 12l2 2a2.2 2.2 0 0 0 3.1 0l4.4-4.4a2.2 2.2 0 0 0 0-3.1l-1.4-1.4a2.2 2.2 0 0 0-3.1 0L14 7"/><path d="M13 12l-2-2a2.2 2.2 0 0 0-3.1 0L3.5 14.4a2.2 2.2 0 0 0 0 3.1l1.4 1.4a2.2 2.2 0 0 0 3.1 0L10 17"/></svg>`;
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.1"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.8 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
  }
}

function svgStarIcon(size = 16, color = 'currentColor') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 14.9 8.6 21.6 9.5 16.7 14.2 17.9 20.9 12 17.7 6.1 20.9 7.3 14.2 2.4 9.5 9.1 8.6 12 2.5"/></svg>`;
}

function svgDieIcon(size = 12, color = 'currentColor') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3.5"/><circle cx="8.5" cy="8.5" r="1.4" fill="${color}"/><circle cx="15.5" cy="8.5" r="1.4" fill="${color}"/><circle cx="12" cy="12" r="1.4" fill="${color}"/><circle cx="8.5" cy="15.5" r="1.4" fill="${color}"/><circle cx="15.5" cy="15.5" r="1.4" fill="${color}"/></svg>`;
}

// ==================== FORMATO DE TEXTOS SIN ABREVIATURAS ====================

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
  // Resalta etiquetas clave como "Ventaja:", "Debilidad:", "Inicio:", "Multiplicador:", "Objetivo:", "Al comprarlo:", "Pasivo:", "Reacción:", "Plan B"
  const safe = esc(text);
  return safe.replace(
    /(Inicio:|Ventaja:|Debilidad:|Multiplicador:|Objetivo:|Al comprarlo:|Pasivo:|Al jubilarte:|Reacción:|Plan B[^:]*:|Pacto[^:]*:|Nivel 1:|Nivel 2:)/g,
    '<strong>$1</strong>',
  );
}

// ==================== CONSTRUCCION DE LAS 154 CARTAS ====================

function buildAllCardsHtml() {
  const cards = [];

  // 1. 10 Personajes Publicos
  for (const ch of data.characters) {
    const t = texts.characters[ch.id];
    const art = getArtDataUri(ch.id);
    const parts = t.mechanic.split(/(?=(?:Inicio:|Ventaja:|Debilidad:))/g).map((s) => s.trim()).filter(Boolean);
    cards.push(`
      <article class="card card-character" data-card-id="${esc(ch.id)}">
        <header class="card-header" style="background:#1e293b; color:#f8fafc;">
          <span class="card-title">${esc(ch.name)}</span>
          <span class="card-tag" style="background:#334155; color:#f8fafc;">Personaje</span>
        </header>
        <div class="card-art-frame card-art-character">
          ${art ? `<img src="${art}" alt="${esc(ch.name)}" />` : `<div class="art-placeholder">${svgStarIcon(32, '#475569')}</div>`}
        </div>
        <div class="card-body">
          <div class="mech-box mech-character">
            ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
          </div>
          <div class="flavor-box">${esc(t.flavor)}</div>
        </div>
      </article>
    `);
  }

  // 2. 12 Suenos Secretos
  for (const dr of data.secret_dreams) {
    const t = texts.secret_dreams[dr.id];
    const isThreePlus = dr.min_players && dr.min_players >= 3;
    const parts = t.mechanic.split(/(?=(?:Multiplicador:|Objetivo:))/g).map((s) => s.trim()).filter(Boolean);
    const art = getArtDataUri(dr.id);
    cards.push(`
      <article class="card card-dream" data-card-id="${esc(dr.id)}">
        <header class="card-header" style="background:#312e81; color:#fef3c7;">
          <span class="card-title">${esc(dr.name)}</span>
          <span class="card-tag" style="background:#4338ca; color:#fde68a;">Sueño Secreto</span>
        </header>
        <div class="dream-banner">
          ${art ? `<img src="${art}" alt="${esc(dr.name)}" class="banner-img" />` : `
            <div class="dream-emblem">
              <div class="emblem-ring">${svgStarIcon(26, '#4338ca')}</div>
              <div class="dream-subtitle">Objetivo secreto hasta los 65 años</div>
            </div>
          `}
          ${isThreePlus ? `<span class="badge-3plus">3+ jugadores</span>` : ''}
        </div>
        <div class="card-body">
          <div class="mech-box mech-dream">
            ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
          </div>
          <div class="flavor-box">${esc(t.flavor)}</div>
        </div>
      </article>
    `);
  }

  // 3. 24 Hitos de Vida
  for (const h of data.hitos) {
    const t = texts.hitos[h.id];
    const isHogar = (h.tags || []).includes('Hogar');
    const levelColor = h.level === 2 ? '#7c2d12' : '#0f766e';
    const levelSoft = h.level === 2 ? '#ffedd5' : '#ccfbf1';
    const art = getArtDataUri(h.id);
    const parts = t.mechanic.split(/(?=(?:Al comprarlo:|Pasivo:|Al jubilarte:))/g).map((s) => s.trim()).filter(Boolean);
    cards.push(`
      <article class="card card-hito" data-card-id="${esc(h.id)}">
        <header class="card-header" style="background:${levelColor}; color:#ffffff;">
          <span class="card-title">${esc(h.name)}</span>
          <span class="card-tag" style="background:rgba(255,255,255,0.18); color:#ffffff;">Nivel ${h.level}</span>
        </header>
        <div class="hito-meta-row" style="background:${levelSoft};">
          <div class="hito-cost-group">
            <span class="meta-label">Coste:</span>
            ${formatCostPills(h.cost)}
          </div>
          <div class="hito-badges-right">
            ${isHogar ? `<span class="badge-hogar">Hogar</span>` : ''}
            <span class="badge-points">+${h.victory_points} puntos</span>
          </div>
        </div>
        ${art ? `<div class="card-art-frame card-art-hito"><img src="${art}" alt="${esc(h.name)}" /></div>` : `
          <div class="hito-emblem-strip">
            ${isHogar ? svgBlockIcon('vivienda', 22, levelColor) : svgStarIcon(22, levelColor)}
            <span class="emblem-caption">Hito de Vida de Nivel ${h.level}${isHogar ? ' · Hogar' : ''}</span>
          </div>
        `}
        <div class="card-body">
          <div class="mech-box mech-hito">
            ${parts.map((p) => `<div class="mech-line">${formatMechanicSections(p)}</div>`).join('')}
          </div>
          <div class="flavor-box">${esc(t.flavor)}</div>
        </div>
      </article>
    `);
  }

  // 4. 16 Eventos del Sistema
  for (const ev of data.system_events) {
    const t = texts.system_events[ev.id];
    const bm = BLOCK_META[ev.icon] || BLOCK_META.contratos;
    const isPos = ev.sentiment === 'positive';
    const art = getArtDataUri(ev.id);
    cards.push(`
      <article class="card card-event" data-card-id="${esc(ev.id)}">
        <header class="card-header" style="background:${bm.color}; color:#ffffff;">
          <span class="header-left-icon">${svgBlockIcon(ev.icon, 13, '#ffffff')}</span>
          <span class="card-title">${esc(ev.name)}</span>
          <span class="card-tag" style="background:rgba(255,255,255,0.2); color:#ffffff;">Evento</span>
        </header>
        <div class="event-strip" style="background:${bm.bg}; border-bottom-color:${bm.border};">
          <span class="event-block-label" style="color:${bm.color};">${bm.name}</span>
          <span class="sentiment-pill ${isPos ? 'sentiment-pos' : 'sentiment-neg'}">${isPos ? 'Evento positivo' : 'Evento negativo'}</span>
        </div>
        <div class="event-art-zone" style="background:linear-gradient(135deg, ${bm.bg} 0%, #fbf8f2 100%);">
          ${art ? `<img src="${art}" alt="${esc(ev.name)}" class="banner-img" />` : `
            <div class="editorial-motif" style="border-color:${bm.border}; color:${bm.color};">
              ${svgBlockIcon(ev.icon, 28, bm.color)}
            </div>
          `}
        </div>
        <div class="card-body">
          <div class="mech-box mech-event">
            <div class="mech-line">${formatMechanicSections(t.mechanic)}</div>
          </div>
          <div class="flavor-box">${esc(t.flavor)}</div>
        </div>
      </article>
    `);
  }

  // 5. 92 Cartas del Mazo Principal (respetando copies y variantes de abogado_picapleitos)
  for (const c of data.main_deck) {
    const t = texts.main_deck[c.id];
    const bm = BLOCK_META[c.icon] || BLOCK_META.contratos;
    const tm = TYPE_META[c.type] || TYPE_META.bombilla;
    const art = getArtDataUri(c.id);

    const instances = [];
    if (t.variants && Array.isArray(t.variants)) {
      for (const v of t.variants) {
        for (let k = 0; k < v.copies; k++) {
          instances.push({ name: v.name, flavor: v.flavor });
        }
      }
    } else {
      for (let k = 0; k < c.copies; k++) {
        instances.push({ name: t.name || c.name, flavor: t.flavor });
      }
    }

    for (let idx = 0; idx < instances.length; idx++) {
      const inst = instances[idx];
      cards.push(`
        <article class="card card-main" data-card-id="${esc(c.id)}_${idx}" style="border-color:${bm.border};">
          <div class="main-top-bar" style="background:${bm.color}; color:#ffffff;">
            <span class="corner-block">
              ${svgBlockIcon(c.icon, 12, '#ffffff')}
              <span>${bm.name}</span>
            </span>
            <span class="corner-type" style="background:${tm.bg}; color:${tm.color};">
              ${svgTypeIcon(c.type, 11, tm.color)}
              <span>${tm.name}</span>
            </span>
          </div>
          <div class="main-title-band" style="background:${bm.bg}; border-bottom-color:${bm.border};">
            <div class="main-card-title">${esc(inst.name)}</div>
          </div>
          <div class="main-art-zone" style="background:radial-gradient(circle at 50% 45%, #ffffff 0%, ${bm.bg} 100%);">
            ${art ? `<img src="${art}" alt="${esc(inst.name)}" class="banner-img" />` : `
              <div class="main-editorial-emblem" style="border-color:${bm.border};">
                <div class="emblem-inner" style="color:${bm.color};">
                  ${svgBlockIcon(c.icon, 24, bm.color)}
                </div>
                <div class="emblem-type-dot" style="background:${tm.bg}; border-color:${tm.color}; color:${tm.color};">
                  ${svgTypeIcon(c.type, 13, tm.color)}
                </div>
              </div>
            `}
          </div>
          <div class="card-body">
            <div class="mech-box mech-main">
              <div class="mech-line">${formatMechanicSections(t.mechanic)}</div>
            </div>
            <div class="flavor-box">${esc(inst.flavor)}</div>
          </div>
        </article>
      `);
    }
  }

  if (cards.length !== 154) {
    throw new Error(`Se esperaban 154 cartas fisicas y se generaron ${cards.length}`);
  }

  // Paginar de 9 en 9 (cuadricula 3x3 por hoja A4)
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
            <span class="crop-v" style="left:${10.5 + x}mm; top:9mm; height:5.5mm;"></span>
            <span class="crop-v" style="left:${10.5 + x}mm; top:282.5mm; height:5.5mm;"></span>
          `,
            )
            .join('')}
          ${[0, 88, 176, 264]
            .map(
              (y) => `
            <span class="crop-h" style="top:${16.5 + y}mm; left:3.5mm; width:5.5mm;"></span>
            <span class="crop-h" style="top:${16.5 + y}mm; left:201mm; width:5.5mm;"></span>
          `,
            )
            .join('')}
        </div>
        <div class="sheet-footer">Perfect Life v1.3.3 · Mazo completo (154 cartas · 63 x 88 mm) · Hoja ${pageNum} de ${totalPages}</div>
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
<title>Perfect Life v1.3.3 — 154 Cartas Print & Play</title>
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Liberation Sans', 'DejaVu Sans', 'Helvetica Neue', Arial, sans-serif;
    color: #1e293b;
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
  .crop-v { position: absolute; width: 0.2mm; background: #94a3b8; }
  .crop-h { position: absolute; height: 0.2mm; background: #94a3b8; }
  .sheet-footer {
    position: absolute;
    bottom: 4.5mm;
    left: 10.5mm;
    right: 10.5mm;
    font-size: 7pt;
    color: #64748b;
    text-align: right;
    letter-spacing: 0.2px;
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
  .card {
    width: 63mm;
    height: 88mm;
    border: 0.35mm solid #cbd5e1;
    background: #fbf8f2;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }
  .card-header {
    display: flex;
    align-items: center;
    gap: 1.4mm;
    padding: 1.8mm 2.2mm;
    min-height: 7.4mm;
  }
  .header-left-icon { display: inline-flex; align-items: center; flex-shrink: 0; }
  .card-title {
    font-size: 8.2pt;
    font-weight: 700;
    line-height: 1.1;
    flex: 1;
    letter-spacing: -0.1px;
  }
  .card-tag {
    font-size: 6pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    padding: 0.6mm 1.4mm;
    border-radius: 1mm;
    white-space: nowrap;
  }

  /* Personajes */
  .card-art-frame {
    width: 100%;
    overflow: hidden;
    background: #f1ece1;
    border-bottom: 0.3mm solid #d6cfc2;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .card-art-character { height: 30.5mm; }
  .card-art-character img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .card-art-hito { height: 22mm; }
  .card-art-hito img { width: 100%; height: 100%; object-fit: cover; display: block; }

  /* Suenos */
  .dream-banner {
    position: relative;
    height: 21mm;
    background: radial-gradient(circle at 50% 45%, #eef2ff 0%, #e0e7ff 100%);
    border-bottom: 0.3mm solid #c7d2fe;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dream-emblem {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1.2mm;
  }
  .emblem-ring {
    width: 11mm;
    height: 11mm;
    border-radius: 50%;
    border: 0.45mm solid #6366f1;
    background: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dream-subtitle {
    font-size: 6.2pt;
    color: #3730a3;
    font-weight: 600;
    letter-spacing: 0.2px;
  }
  .badge-3plus {
    position: absolute;
    top: 1.5mm;
    right: 1.8mm;
    background: #b91c1c;
    color: #ffffff;
    font-size: 6pt;
    font-weight: 700;
    padding: 0.6mm 1.6mm;
    border-radius: 1mm;
    letter-spacing: 0.2px;
  }

  /* Hitos */
  .hito-meta-row {
    padding: 1.6mm 2.2mm;
    border-bottom: 0.3mm solid #cbd5e1;
    display: flex;
    flex-direction: column;
    gap: 1.2mm;
  }
  .hito-cost-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1mm;
  }
  .meta-label {
    font-size: 6.3pt;
    font-weight: 700;
    color: #334155;
    margin-right: 0.4mm;
  }
  .pill {
    font-size: 6.2pt;
    font-weight: 700;
    padding: 0.45mm 1.4mm;
    border-radius: 1mm;
    border: 0.25mm solid #cbd5e1;
    line-height: 1.1;
  }
  .pill-neutral { background: #f1f5f9; color: #334155; }
  .hito-badges-right {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2mm;
  }
  .badge-hogar {
    font-size: 6.2pt;
    font-weight: 700;
    background: #ffedd5;
    color: #9a3412;
    border: 0.25mm solid #ea580c;
    padding: 0.45mm 1.6mm;
    border-radius: 1mm;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .badge-points {
    font-size: 7pt;
    font-weight: 800;
    background: #1e293b;
    color: #fef3c7;
    padding: 0.5mm 1.8mm;
    border-radius: 1mm;
    margin-left: auto;
  }
  .hito-emblem-strip {
    height: 10.5mm;
    background: #f5f0e6;
    border-bottom: 0.25mm solid #e2d9c8;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.8mm;
  }
  .emblem-caption {
    font-size: 6.3pt;
    font-weight: 600;
    color: #475569;
  }

  /* Eventos */
  .event-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1.2mm 2.2mm;
    border-bottom: 0.3mm solid #cbd5e1;
  }
  .event-block-label {
    font-size: 6.4pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .sentiment-pill {
    font-size: 6pt;
    font-weight: 700;
    padding: 0.4mm 1.4mm;
    border-radius: 1mm;
  }
  .sentiment-pos { background: #dcfce7; color: #166534; border: 0.25mm solid #16a34a; }
  .sentiment-neg { background: #fee2e2; color: #991b1b; border: 0.25mm solid #dc2626; }
  .event-art-zone {
    height: 17mm;
    border-bottom: 0.25mm solid #e2d9c8;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .editorial-motif {
    width: 12mm;
    height: 12mm;
    border-radius: 2.5mm;
    border: 0.4mm solid #94a3b8;
    background: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Mazo principal */
  .main-top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1.3mm 2mm;
    min-height: 6.2mm;
  }
  .corner-block {
    display: inline-flex;
    align-items: center;
    gap: 1mm;
    font-size: 6.2pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.25px;
  }
  .corner-type {
    display: inline-flex;
    align-items: center;
    gap: 0.8mm;
    font-size: 5.9pt;
    font-weight: 700;
    padding: 0.45mm 1.3mm;
    border-radius: 1mm;
  }
  .main-title-band {
    padding: 1.5mm 2.2mm;
    border-bottom: 0.3mm solid #cbd5e1;
    min-height: 7.5mm;
    display: flex;
    align-items: center;
  }
  .main-card-title {
    font-size: 8.3pt;
    font-weight: 800;
    line-height: 1.12;
    color: #0f172a;
  }
  .main-art-zone {
    height: 17.5mm;
    border-bottom: 0.25mm solid #e2d9c8;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .banner-img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .main-editorial-emblem {
    position: relative;
    width: 12.5mm;
    height: 12.5mm;
    border-radius: 50%;
    border: 0.4mm solid #94a3b8;
    background: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .emblem-type-dot {
    position: absolute;
    right: -2.2mm;
    bottom: -1.4mm;
    width: 6mm;
    height: 6mm;
    border-radius: 50%;
    border: 0.35mm solid #475569;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Cuerpo mecanico + sabor */
  .card-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 2mm 2.2mm 1.8mm;
    gap: 1.4mm;
    min-height: 0;
    overflow: hidden;
  }
  .mech-box {
    background: #ffffff;
    border: 0.28mm solid #d6cfc2;
    border-radius: 1.4mm;
    padding: 1.6mm 1.8mm;
    font-size: 6.7pt;
    line-height: 1.26;
    color: #0f172a;
    display: flex;
    flex-direction: column;
    gap: 1mm;
  }
  .mech-character {
    font-size: 6.2pt;
    line-height: 1.22;
    padding: 1.4mm 1.6mm;
    gap: 0.8mm;
  }
  .mech-main {
    font-size: 6.9pt;
    line-height: 1.28;
  }
  .mech-dream {
    font-size: 7.1pt;
    line-height: 1.3;
    gap: 1.4mm;
  }
  .mech-hito {
    font-size: 6.8pt;
    line-height: 1.26;
  }
  .mech-event {
    font-size: 7pt;
    line-height: 1.28;
  }
  .flavor-box {
    font-size: 6pt;
    line-height: 1.2;
    font-style: italic;
    color: #475569;
    padding-top: 1mm;
    border-top: 0.22mm dashed #d6cfc2;
  }
  .card-character .flavor-box {
    font-size: 5.7pt;
    line-height: 1.16;
  }
</style>
</head>
<body>
${pages.join('\n')}
</body>
</html>`;
}

// ==================== CONSTRUCCION DEL TABLERO 42x42 CM (2A y 2B) ====================

function formatBoardSpaceBody(space) {
  const p = space.params || {};
  if (space.type === 'corner') {
    if (space.number === 1) {
      return `<div class="tile-effect"><strong>Al pasar o caer:</strong> compra hasta 2 Hitos de Vida.<br/><strong>Si caes exacto:</strong> 1 recurso menos en el primero.</div>`;
    }
    if (space.number === 6) {
      return `<div class="tile-effect"><strong>Pagas:</strong> 1 de Dinero por cada 5 de Dinero que tengas (mínimo 1 si tienes Dinero).<br/>Si tienes 0 de Dinero: pierdes 1 de Salud Mental.</div>`;
    }
    if (space.number === 11) {
      return `<div class="tile-effect"><strong>Elige una opción:</strong><br/>Cambia hasta 2 recursos normales 1 por 1, o roba 2 cartas.</div>`;
    }
    if (space.number === 16) {
      return `<div class="tile-effect"><strong>Paga 1 de Dinero y tira un dado:</strong> 1 a 3 nada; 4 a 5 ganas 2 de Dinero; 6 ganas 4 de Dinero.<br/><strong>O pasa:</strong> ganas 1 de Salud Mental.</div>`;
    }
  }
  if (space.type === 'exchange') {
    const payEntries = Object.entries(p.pay || {});
    const gainEntries = Object.entries(p.gain || {});
    const payTxt = payEntries.map(([k, v]) => `${v} de ${RESOURCE_META[k].name}`).join(' y ');
    const gainTxt = gainEntries.map(([k, v]) => `+${v} de ${RESOURCE_META[k].name}`).join(' y ');
    return `
      <div class="tile-exchange">
        <div class="ex-row ex-pay"><span class="ex-label">Pagas</span><span>${payTxt}</span></div>
        <div class="ex-row ex-gain"><span class="ex-label">Ganas</span><span>${gainTxt}</span></div>
      </div>
    `;
  }
  if (space.type === 'dice') {
    const rows = Object.entries(p).map(([range, resObj]) => {
      const rangeLabel = range.includes('-') ? range.replace('-', ' a ') : range;
      const eff = Object.entries(resObj)
        .map(([k, v]) => `${v > 0 ? `+${v}` : v} ${RESOURCE_META[k].name}`)
        .join(', ');
      return `<div class="dice-row"><span class="dice-range">${rangeLabel}:</span> <span>${eff}</span></div>`;
    });
    return `<div class="tile-dice"><div class="dice-head">${svgDieIcon(10, '#334155')} Tira un dado</div>${rows.join('')}</div>`;
  }
  return '';
}

function getBoardSpaceAccent(space) {
  if (space.type === 'corner') {
    return { bg: '#1e293b', soft: '#f1f5f9', border: '#334155', text: '#ffffff', tag: 'Esquina' };
  }
  // Color segun el recurso principal que produce la zona del tablero
  if (space.number >= 2 && space.number <= 5) {
    return { bg: '#b45309', soft: '#fef3c7', border: '#d97706', text: '#ffffff', tag: 'Dinero' };
  }
  if (space.number >= 7 && space.number <= 10) {
    return { bg: '#0369a1', soft: '#e0f2fe', border: '#0284c7', text: '#ffffff', tag: 'Tiempo Libre' };
  }
  if (space.number >= 12 && space.number <= 15) {
    return { bg: '#15803d', soft: '#dcfce7', border: '#16a34a', text: '#ffffff', tag: 'Salud Física' };
  }
  return { bg: '#7e22ce', soft: '#f3e8ff', border: '#9333ea', text: '#ffffff', tag: 'Salud Mental' };
}

function buildBoardInnerMarkup() {
  // Mapa de casillas 1..20 en una cuadricula 6x6 (filas 1..6, cols 1..6) en sentido horario empezando en esquina superior izquierda (1)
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
      return `
        <div class="board-tile ${sp.type === 'corner' ? 'tile-corner' : ''}" style="grid-row:${row}; grid-column:${col}; border-color:${ac.border};">
          <div class="tile-head" style="background:${ac.bg}; color:${ac.text};">
            <span class="tile-num">${sp.number}</span>
            <span class="tile-zone">${ac.tag}</span>
          </div>
          <div class="tile-title" style="background:${ac.soft}; border-bottom-color:${ac.border};">${esc(sp.name)}</div>
          <div class="tile-body">${formatBoardSpaceBody(sp)}</div>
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

  return `
    <div class="board-frame">
      <div class="board-grid">
        ${tilesHtml}
        <div class="board-center">
          <div class="center-top-row">
            <div class="center-section-label">Mercado de Hitos</div>
            <div class="hitos-slots">
              <div class="card-slot"><span class="slot-title">Hito 1</span><span class="slot-sub">63 x 88 mm</span></div>
              <div class="card-slot"><span class="slot-title">Hito 2</span><span class="slot-sub">63 x 88 mm</span></div>
              <div class="card-slot"><span class="slot-title">Hito 3</span><span class="slot-sub">63 x 88 mm</span></div>
            </div>
          </div>

          <div class="center-mid-row">
            <div class="event-slot-wrap">
              <div class="center-section-label">Evento del Sistema</div>
              <div class="card-slot card-slot-event">
                <span class="slot-title">Evento activo</span>
                <span class="slot-sub">Rondas 2 a 8</span>
              </div>
            </div>
            <div class="center-brand-box">
              <div class="brand-kicker">Juego de mesa satírico · Edición v1.3.3</div>
              <div class="brand-title">PERFECT LIFE</div>
              <div class="brand-tagline">De los 25 a los 65 años intentando que no te explote la vida adulta.</div>
              <div class="brand-decks-hint">
                <div class="mini-deck-tag">Mazo de Hitos</div>
                <div class="mini-deck-tag">Mazo Principal</div>
                <div class="mini-deck-tag">Descarte</div>
              </div>
            </div>
          </div>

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
  `;
}

const BOARD_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Liberation Sans', 'DejaVu Sans', 'Helvetica Neue', Arial, sans-serif;
    color: #1e293b;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .board-frame {
    width: 384mm;
    height: 384mm;
    background: #f5efe3;
    border: 1mm solid #334155;
    padding: 0;
  }
  .board-grid {
    width: 382mm;
    height: 382mm;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    grid-template-rows: repeat(6, 1fr);
    gap: 0.6mm;
    background: #cbd5e1;
    padding: 0.6mm;
  }
  .board-tile {
    background: #fbf8f2;
    border: 0.45mm solid #94a3b8;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .tile-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1.4mm 2mm;
  }
  .tile-num {
    font-size: 11pt;
    font-weight: 800;
    line-height: 1;
  }
  .tile-zone {
    font-size: 6.8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .tile-title {
    padding: 1.6mm 2mm;
    font-size: 8.6pt;
    font-weight: 800;
    line-height: 1.15;
    color: #0f172a;
    border-bottom: 0.35mm solid #cbd5e1;
    min-height: 9.5mm;
    display: flex;
    align-items: center;
  }
  .tile-body {
    flex: 1;
    padding: 2mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .tile-effect {
    font-size: 7.3pt;
    line-height: 1.28;
    color: #1e293b;
  }
  .tile-exchange {
    display: flex;
    flex-direction: column;
    gap: 2mm;
  }
  .ex-row {
    display: flex;
    flex-direction: column;
    padding: 1.4mm 1.8mm;
    border-radius: 1.2mm;
    font-size: 7.6pt;
    line-height: 1.2;
    font-weight: 700;
  }
  .ex-pay { background: #fee2e2; color: #991b1b; border: 0.3mm solid #fca5a5; }
  .ex-gain { background: #dcfce7; color: #166534; border: 0.3mm solid #86efac; }
  .ex-label { font-size: 6.2pt; text-transform: uppercase; letter-spacing: 0.3px; opacity: 0.85; }
  .tile-dice {
    display: flex;
    flex-direction: column;
    gap: 1.1mm;
    font-size: 7.2pt;
    line-height: 1.2;
  }
  .dice-head {
    display: flex;
    align-items: center;
    gap: 1.2mm;
    font-weight: 800;
    font-size: 7.2pt;
    color: #334155;
    margin-bottom: 0.5mm;
  }
  .dice-row { display: flex; gap: 1.2mm; }
  .dice-range { font-weight: 800; color: #0f172a; white-space: nowrap; }

  /* Zona central 4x4 (~254 x 254 mm) */
  .board-center {
    grid-row: 2 / 6;
    grid-column: 2 / 6;
    background: radial-gradient(circle at 50% 45%, #fffdf8 0%, #f3ece0 100%);
    padding: 5mm 6mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    border: 0.45mm solid #94a3b8;
  }
  .center-section-label {
    font-size: 8.5pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: #334155;
    margin-bottom: 2mm;
  }
  .hitos-slots {
    display: flex;
    justify-content: space-between;
    gap: 6mm;
  }
  .card-slot {
    width: 65mm;
    height: 90mm;
    border: 0.65mm dashed #64748b;
    border-radius: 3mm;
    background: rgba(255, 255, 255, 0.72);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1.5mm;
  }
  .card-slot-event {
    border-color: #b45309;
    background: rgba(254, 243, 199, 0.45);
  }
  .slot-title {
    font-size: 11pt;
    font-weight: 800;
    color: #334155;
    text-transform: uppercase;
    letter-spacing: 0.6px;
  }
  .slot-sub {
    font-size: 7.5pt;
    color: #64748b;
  }
  .center-mid-row {
    display: flex;
    align-items: flex-end;
    gap: 7mm;
  }
  .center-brand-box {
    flex: 1;
    height: 90mm;
    border: 0.45mm solid #d6cfc2;
    border-radius: 3mm;
    background: rgba(255, 255, 255, 0.65);
    padding: 6mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    text-align: center;
    gap: 3.5mm;
  }
  .brand-kicker {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #64748b;
  }
  .brand-title {
    font-size: 28pt;
    font-weight: 900;
    letter-spacing: 2px;
    color: #0f172a;
    line-height: 1;
  }
  .brand-tagline {
    font-size: 9.5pt;
    font-style: italic;
    color: #475569;
    max-width: 110mm;
    line-height: 1.35;
  }
  .brand-decks-hint {
    display: flex;
    gap: 2.5mm;
    margin-top: 2mm;
  }
  .mini-deck-tag {
    font-size: 7.2pt;
    font-weight: 700;
    color: #334155;
    background: #f1ece1;
    border: 0.35mm solid #cbd5e1;
    border-radius: 1.5mm;
    padding: 1.2mm 2.8mm;
  }

  /* Barra de Rondas */
  .center-rounds-box {
    background: #ffffff;
    border: 0.5mm solid #94a3b8;
    border-radius: 2.5mm;
    padding: 2.8mm 3.5mm;
  }
  .rounds-title {
    font-size: 9pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: #0f172a;
    margin-bottom: 2mm;
  }
  .rounds-track {
    display: grid;
    grid-template-columns: repeat(8, 1fr) 1.25fr;
    gap: 1.6mm;
  }
  .round-slot {
    border: 0.45mm solid #cbd5e1;
    border-radius: 1.8mm;
    background: #f8fafc;
    padding: 2.2mm 1mm;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 15.5mm;
  }
  .round-aging {
    background: #fee2e2;
    border-color: #dc2626;
    border-width: 0.65mm;
  }
  .round-retire {
    background: #1e293b;
    border-color: #0f172a;
    color: #fef3c7;
  }
  .round-age {
    font-size: 13pt;
    font-weight: 900;
    line-height: 1;
  }
  .round-aging .round-age { color: #991b1b; }
  .round-sub {
    font-size: 5.8pt;
    font-weight: 700;
    margin-top: 0.9mm;
    color: #64748b;
  }
  .round-aging .round-sub { color: #991b1b; }
  .round-retire .round-sub { color: #fde68a; }
  .rounds-note {
    margin-top: 2mm;
    font-size: 7.8pt;
    font-weight: 700;
    color: #991b1b;
    text-align: center;
  }
`;

function buildBoard42x42Html() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life v1.3.3 — Tablero 42 x 42 cm (Imprenta)</title>
<style>
  @page { size: 420mm 420mm; margin: 0; }
  ${BOARD_CSS}
  body {
    width: 420mm;
    height: 420mm;
    background: #ebe3d3;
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
  // Tablero activo = 384 x 384 mm -> 4 cuadrantes de 192 x 192 mm + 6 mm de solape en los bordes interiores = 198 x 198 mm por hoja A4 (210 x 297 mm)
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
          <strong>Perfect Life v1.3.3 — Tablero casero (4 hojas A4)</strong> · ${q.label} · Recorta por la línea exterior y pega usando el solape de 6 mm.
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
<title>Perfect Life v1.3.3 — Tablero 4 x A4 (Casero)</title>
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
    color: #334155;
    text-align: center;
    width: 198mm;
  }
  .tile-viewport {
    position: relative;
    overflow: hidden;
    border: 0.35mm dashed #64748b;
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
    font-weight: 700;
    color: #475569;
    background: rgba(255,255,255,0.75);
    padding: 0.5mm 1.5mm;
    pointer-events: none;
  }
  .seam-right { top: 50%; right: 0; border-left: 0.3mm dashed #dc2626; transform: translateY(-50%); }
  .seam-left { top: 50%; left: 0; border-right: 0.3mm dashed #dc2626; transform: translateY(-50%); }
  .seam-bottom { bottom: 0; left: 50%; border-top: 0.3mm dashed #dc2626; transform: translateX(-50%); }
  .seam-top { top: 0; left: 50%; border-bottom: 0.3mm dashed #dc2626; transform: translateX(-50%); }
</style>
</head>
<body>
${pages}
</body>
</html>`;
}

// ==================== CONSTRUCCION DE LOS 6 TARJETONES DE JUGADOR (PDF 3) ====================

function buildResourceTrack(key) {
  const m = RESOURCE_META[key];
  const topCells = Array.from({ length: 10 }, (_, i) => `<div class="track-cell" style="background:${m.bg}; border-color:${m.border}; color:${m.text};">${i + 1}</div>`).join('');
  const botCells = Array.from({ length: 10 }, (_, i) => `<div class="track-cell" style="background:${m.bg}; border-color:${m.border}; color:${m.text};">${i + 11}</div>`).join('');
  return `
    <div class="res-track-grid" style="border-color:${m.border};">
      <div class="track-zero" style="background:${m.accent}; color:#ffffff; border-color:${m.border};">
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
    const is7 = n === 7;
    const is10 = n === 10;
    return `
      <div class="sf-cell ${is8 ? 'sf-threshold' : ''} ${is7 ? 'sf-dog' : ''}" style="background:${is8 ? '#bbf7d0' : m.bg}; border-color:${is8 ? '#15803d' : m.border}; color:${m.text};">
        <span class="sf-num">${n}</span>
        ${is8 ? `<span class="sf-mark">Umbral</span>` : ''}
        ${is7 ? `<span class="sf-mark-sub">Perro</span>` : ''}
        ${is10 ? `<span class="sf-mark-sub">Desborde</span>` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="sf-track-grid" style="border-color:${m.border};">
      <div class="sf-zero" style="background:${m.accent}; color:#ffffff; border-color:${m.border};">
        <span class="sf-zero-name">Salud Física</span>
        <span class="sf-zero-num">(0)</span>
      </div>
      ${cells}
    </div>
  `;
}

function buildPlayerMatsHtml() {
  const mats = PLAYER_COLORS.map(
    (pc, idx) => `
    <article class="player-mat" style="border-color:${pc.main};">
      <header class="mat-header" style="background:${pc.main}; color:#ffffff;">
        <div class="mat-header-left">
          <span class="mat-game">PERFECT LIFE</span>
          <span class="mat-title">Tarjetón de Jugador ${idx + 1} · ${pc.name}</span>
        </div>
        <span class="mat-badge">Inicio estándar: 2 Dinero · 2 Tiempo Libre · 2 Salud Mental · 10 Salud Física</span>
      </header>
      <div class="mat-content">
        <div class="tracks-section">
          ${buildResourceTrack('D')}
          ${buildResourceTrack('TL')}
          ${buildResourceTrack('SM')}
          <div class="tracks-note">Si superas 20, coloca 2 fichas juntas desde el 1 (21 a 40). Si vuelves a 20 o menos, deja 1 sola ficha.</div>
          ${buildSfTrack()}
          <div class="sf-note">Umbral de jubilación en 8 (baja a 7 con Perro adoptado): pierdes 2 puntos por cada punto faltante. Al curar estando en 10, cada sobrante da +1 de Dinero, Tiempo Libre o Salud Mental.</div>
        </div>
        <div class="mat-reference" style="background:${pc.soft}; border-color:${pc.border};">
          <div class="ref-title" style="color:${pc.main};">Estructura de Ronda y Turno</div>
          <div class="ref-cols">
            <div><strong>1. Fase del Sistema:</strong> avanza la edad (en 30, 40, 50 y 60 años todos pierden 1 de Salud Física), revela Evento (Rondas 2 a 8) y cobra rentas de Pactos.</div>
            <div><strong>2. Movimiento y Mercado:</strong> tira dos dados y avanza. Al pasar o caer en Mercado de Hitos compra hasta 2 Hitos (máximo 4 en total; -1 recurso en el primero si caes exacto).</div>
            <div><strong>3. Casilla (o Plan B):</strong> resuelve la casilla o usa Plan B en casillas de intercambio: gana +1 del recurso de la casilla o roba 1 carta.</div>
            <div><strong>4. Cartas y cierre:</strong> juega 1 carta, un Combo de 2 o 3 del mismo bloque, descarta 2 para robar 1 o pasa. Al cerrar roba 1 carta y ajusta a límite 5. Voltea boca abajo habilidades usadas hasta la siguiente ronda.</div>
          </div>
        </div>
      </div>
    </article>
  `,
  );

  // 2 tarjetones A5 apaisados por hoja A4 portrait = 3 hojas A4
  const pages = [];
  for (let i = 0; i < mats.length; i += 2) {
    const pageNum = i / 2 + 1;
    pages.push(`
      <section class="a4-mat-page">
        <div class="mat-stack">
          ${mats[i]}
          <div class="cut-line">Línea de corte</div>
          ${mats[i + 1]}
        </div>
        <div class="page-foot">Perfect Life v1.3.3 · Tarjetones individuales (A5 apaisado) · Hoja ${pageNum} de 3</div>
      </section>
    `);
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Perfect Life v1.3.3 — 6 Tarjetones de Jugador</title>
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Liberation Sans', 'DejaVu Sans', 'Helvetica Neue', Arial, sans-serif;
    color: #1e293b;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-mat-page {
    position: relative;
    width: 210mm;
    height: 297mm;
    page-break-after: always;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 7mm 6mm 9mm;
  }
  .a4-mat-page:last-child { page-break-after: auto; }
  .mat-stack {
    width: 198mm;
    display: flex;
    flex-direction: column;
    gap: 2.5mm;
  }
  .cut-line {
    border-top: 0.35mm dashed #94a3b8;
    text-align: center;
    font-size: 6pt;
    color: #94a3b8;
    line-height: 1;
    padding-top: 0.6mm;
  }
  .player-mat {
    width: 198mm;
    height: 136mm;
    border: 0.7mm solid #334155;
    border-radius: 2.5mm;
    background: #fbf8f2;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .mat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2mm 3.5mm;
  }
  .mat-header-left { display: flex; align-items: baseline; gap: 2.5mm; }
  .mat-game { font-size: 9pt; font-weight: 900; letter-spacing: 0.8px; }
  .mat-title { font-size: 8.5pt; font-weight: 700; opacity: 0.95; }
  .mat-badge {
    font-size: 6.2pt;
    font-weight: 600;
    background: rgba(255,255,255,0.18);
    padding: 0.7mm 2mm;
    border-radius: 1mm;
  }
  .mat-content {
    flex: 1;
    padding: 2.5mm 3mm 2.2mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 2mm;
  }
  .tracks-section {
    display: flex;
    flex-direction: column;
    gap: 1.7mm;
  }
  .res-track-grid {
    display: grid;
    grid-template-columns: 31mm repeat(10, 1fr);
    grid-template-rows: 9.2mm 9.2mm;
    border: 0.45mm solid #94a3b8;
    border-radius: 1.4mm;
    overflow: hidden;
  }
  .track-zero {
    grid-row: 1 / 3;
    grid-column: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-right: 0.45mm solid #94a3b8;
    padding: 1mm;
    text-align: center;
  }
  .zero-name { font-size: 7.4pt; font-weight: 800; line-height: 1.1; }
  .zero-num { font-size: 11.5pt; font-weight: 900; line-height: 1; margin-top: 0.8mm; }
  .track-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 9.5pt;
    font-weight: 800;
    border-right: 0.25mm solid #cbd5e1;
    border-bottom: 0.25mm solid #cbd5e1;
  }
  .tracks-note {
    font-size: 6.4pt;
    font-weight: 700;
    color: #475569;
    text-align: center;
  }
  .sf-track-grid {
    display: grid;
    grid-template-columns: 31mm repeat(10, 1fr);
    height: 12.2mm;
    border: 0.45mm solid #16a34a;
    border-radius: 1.4mm;
    overflow: hidden;
  }
  .sf-zero {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-right: 0.45mm solid #16a34a;
  }
  .sf-zero-name { font-size: 7.2pt; font-weight: 800; }
  .sf-zero-num { font-size: 7.5pt; font-weight: 800; opacity: 0.9; }
  .sf-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-right: 0.25mm solid #86efac;
    line-height: 1;
  }
  .sf-threshold { border-left: 0.6mm solid #15803d; border-right: 0.6mm solid #15803d; }
  .sf-num { font-size: 9.5pt; font-weight: 800; }
  .sf-mark { font-size: 5.2pt; font-weight: 800; text-transform: uppercase; color: #14532d; margin-top: 0.5mm; }
  .sf-mark-sub { font-size: 5pt; font-weight: 700; color: #166534; margin-top: 0.5mm; }
  .sf-note {
    font-size: 6.1pt;
    color: #166534;
    text-align: center;
    line-height: 1.2;
  }
  .mat-reference {
    border: 0.35mm solid #cbd5e1;
    border-radius: 1.5mm;
    padding: 1.8mm 2.5mm;
  }
  .ref-title {
    font-size: 6.8pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 1.2mm;
  }
  .ref-cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1.2mm 3mm;
    font-size: 6pt;
    line-height: 1.24;
    color: #1e293b;
  }
  .page-foot {
    position: absolute;
    bottom: 3.5mm;
    right: 6mm;
    font-size: 6.8pt;
    color: #64748b;
  }
</style>
</head>
<body>
${pages.join('\n')}
</body>
</html>`;
}

// ==================== HOJAS DE PUNTUACION + FICHA JUGADOR INICIAL (PDF 4) ====================

function buildScoreSheetsHtml() {
  const sheetCard = (idx) => `
    <article class="score-sheet">
      <header class="ss-head">
        <span class="ss-title">PERFECT LIFE · Hoja de Puntuación Final</span>
        <span class="ss-num">Copia ${idx}</span>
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
<title>Perfect Life v1.3.3 — Hojas de Puntuación y Ficha Inicial</title>
<style>
  @page { size: 210mm 297mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Liberation Sans', 'DejaVu Sans', 'Helvetica Neue', Arial, sans-serif;
    color: #1e293b;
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
    border: 0.45mm dashed #64748b;
    border-radius: 2mm;
    background: #fbf8f2;
    padding: 3mm;
    display: flex;
    flex-direction: column;
    gap: 2mm;
  }
  .ss-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #1e293b;
    color: #fef3c7;
    padding: 1.5mm 2.2mm;
    border-radius: 1.2mm;
  }
  .ss-title { font-size: 7.4pt; font-weight: 800; }
  .ss-num { font-size: 6.2pt; opacity: 0.85; }
  .ss-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 6.3pt;
    background: #ffffff;
  }
  .ss-table th, .ss-table td {
    border: 0.25mm solid #94a3b8;
    padding: 1.25mm 1mm;
    text-align: center;
  }
  .ss-table th { background: #f1f5f9; font-weight: 800; }
  .ss-table .col-concept { text-align: left; padding-left: 1.5mm; width: 42%; }
  .tiny { font-size: 5.2pt; color: #64748b; font-weight: 400; }
  .row-total td { background: #fef3c7; font-size: 7pt; padding: 1.7mm 1mm; }
  .ss-tiebreakers {
    font-size: 5.8pt;
    line-height: 1.25;
    color: #334155;
  }

  /* Ficha circular de Jugador Inicial */
  .token-zone {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10mm;
    padding-top: 3mm;
    border-top: 0.35mm dashed #cbd5e1;
  }
  .first-player-token {
    width: 56mm;
    height: 56mm;
    border-radius: 50%;
    border: 0.7mm dashed #475569;
    padding: 2.2mm;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .token-inner {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: radial-gradient(circle at 50% 35%, #fef3c7 0%, #fde68a 100%);
    border: 1mm solid #b45309;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 4mm;
    gap: 1.8mm;
  }
  .token-title {
    font-size: 10.5pt;
    font-weight: 900;
    color: #78350f;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .token-sub {
    font-size: 6.8pt;
    font-weight: 700;
    color: #92400e;
    line-height: 1.25;
  }
  .token-note {
    max-width: 95mm;
    font-size: 7.5pt;
    line-height: 1.4;
    color: #475569;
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
          ${svgStarIcon(20, '#b45309')}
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

// ==================== AUDITORIA AUTOMATICA Y GENERACION PDF ====================

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const ABBREV_RE = /\b(D|TL|SM|SF|1d6|2d6|pts)\b|\[Hogar\]/g;

function auditTextContent(label, text) {
  const emojiMatch = text.match(EMOJI_RE);
  if (emojiMatch) {
    throw new Error(`[AUDITORIA FALLIDA] Emoji detectado en ${label}: "${emojiMatch[0]}"`);
  }
  const abbrevMatches = text.match(ABBREV_RE);
  if (abbrevMatches) {
    throw new Error(`[AUDITORIA FALLIDA] Abreviaturas prohibidas en ${label}: ${[...new Set(abbrevMatches)].join(', ')}`);
  }
}

async function renderAndAuditPdf(browser, { name, html, pdfPath, width, height, checkCardOverflow = false }) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1800 } });
  await page.setContent(html, { waitUntil: 'networkidle' });

  // 1. Auditoria de texto renderizado visible (0 emojis, 0 abreviaturas)
  const visibleText = await page.evaluate(() => document.body.innerText);
  auditTextContent(name, visibleText);

  // 2. Auditoria de desbordamiento en las 154 cartas
  if (checkCardOverflow) {
    const overflows = await page.evaluate(() => {
      const bad = [];
      const cards = document.querySelectorAll('.card');
      cards.forEach((card) => {
        const id = card.getAttribute('data-card-id') || 'unknown';
        const body = card.querySelector('.card-body');
        if (card.scrollHeight > card.clientHeight + 1) {
          bad.push({ id, where: 'card', scrollH: card.scrollHeight, clientH: card.clientHeight });
        } else if (body && body.scrollHeight > body.clientHeight + 1) {
          bad.push({ id, where: 'card-body', scrollH: body.scrollHeight, clientH: body.clientHeight });
        }
      });
      return { total: cards.length, bad };
    });
    if (overflows.total !== 154) {
      throw new Error(`[AUDITORIA FALLIDA] Se esperaban 154 cartas en el DOM y hay ${overflows.total}`);
    }
    if (overflows.bad.length > 0) {
      throw new Error(
        `[AUDITORIA FALLIDA] Desbordamiento detectado en ${overflows.bad.length} cartas: ${JSON.stringify(overflows.bad.slice(0, 10))}`,
      );
    }
    console.log(`  [OK] Auditoria de desbordamiento: 154/154 cartas sin overflow (0 desbordamientos).`);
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
  console.log(`  [PDF] ${path.relative(ROOT, pdfPath)} (${sizeKb} KB) — 0 emojis, 0 abreviaturas`);
  await page.close();
}

async function main() {
  console.log('Generando Print & Play de Perfect Life v1.3.3...');
  const chromePath = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) =>
    fs.existsSync(p),
  );
  if (!chromePath) {
    throw new Error('No se encontro Chromium ni Google Chrome instalado en el sistema.');
  }

  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    await renderAndAuditPdf(browser, {
      name: '01_cartas_154_A4.pdf',
      html: buildAllCardsHtml(),
      pdfPath: path.join(OUT_DIR, '01_cartas_154_A4.pdf'),
      width: '210mm',
      height: '297mm',
      checkCardOverflow: true,
    });

    await renderAndAuditPdf(browser, {
      name: '02a_tablero_42x42_imprenta.pdf',
      html: buildBoard42x42Html(),
      pdfPath: path.join(OUT_DIR, '02a_tablero_42x42_imprenta.pdf'),
      width: '420mm',
      height: '420mm',
    });

    await renderAndAuditPdf(browser, {
      name: '02b_tablero_4xA4_casero.pdf',
      html: buildBoard4xA4Html(),
      pdfPath: path.join(OUT_DIR, '02b_tablero_4xA4_casero.pdf'),
      width: '210mm',
      height: '297mm',
    });

    await renderAndAuditPdf(browser, {
      name: '03_tarjetones_jugador_A4.pdf',
      html: buildPlayerMatsHtml(),
      pdfPath: path.join(OUT_DIR, '03_tarjetones_jugador_A4.pdf'),
      width: '210mm',
      height: '297mm',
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

  console.log('Print & Play generado y auditado correctamente en pnp_output/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
