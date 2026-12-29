import type { BoardSpaceDef, GameState } from '../../engine/types';
import type {
  CardTextsData,
  InteractiveSessionSnapshot,
} from '../../engine/interactive/types';
import {
  getCardTextInfo,
  ICON_LABELS,
  RESOURCE_LABELS,
} from '../../engine/interactive/helpers';
import {
  escapeHtml,
  renderHitoCard,
  renderPawnDot,
  renderSystemEventBox,
} from './CardView';
import { svgBlockIcon, svgCardType, svgDieFace } from './icons';

const PERIMETER_COORDS: Array<[number, number]> = [
  // Fila superior (1..6)
  [1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1],
  // Columna derecha (7..10)
  [6, 2], [6, 3], [6, 4], [6, 5],
  // Fila inferior de derecha a izquierda (11..16)
  [6, 6], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6],
  // Columna izquierda de abajo a arriba (17..20)
  [1, 5], [1, 4], [1, 3], [1, 2],
];

function getSpaceQuadrantClass(space: BoardSpaceDef): string {
  if (space.type === 'corner') return 'quad-corner';
  if (space.type === 'exchange') {
    const gain = (space.params.gain as Record<string, number>) ?? {};
    const key = Object.keys(gain)[0];
    if (key === 'D' || key === 'TL' || key === 'SF' || key === 'SM') return `quad-${key}`;
  }
  if (space.type === 'dice') {
    for (const outcome of Object.values(space.params ?? {})) {
      if (outcome && typeof outcome === 'object') {
        for (const [k, v] of Object.entries(outcome as Record<string, number>)) {
          if (typeof v === 'number' && v > 0 && (k === 'D' || k === 'TL' || k === 'SF' || k === 'SM')) {
            return `quad-${k}`;
          }
        }
      }
    }
  }
  return '';
}

function summarizeSpaceEffect(space: BoardSpaceDef): string {
  if (space.type === 'corner') {
    if (space.effect_code === 'market') return 'Comprar Hitos (-1 exacto)';
    if (space.effect_code === 'tax_hacienda') return '1 D / 5 D o -1 SM';
    if (space.effect_code === 'crisis_40') return 'Cambia 2 (1:1) o roba 2';
    if (space.effect_code === 'loteria') return '1 D + 1d6 o +1 SM';
  }
  if (space.type === 'exchange') {
    const pay = (space.params.pay as Record<string, number>) ?? {};
    const gain = (space.params.gain as Record<string, number>) ?? {};
    const payStr = Object.entries(pay)
      .map(([k, v]) => `-${v} ${k}`)
      .join(' ');
    const gainStr = Object.entries(gain)
      .map(([k, v]) => `+${v} ${k}`)
      .join(' ');
    return `${payStr} -> ${gainStr}`;
  }
  if (space.type === 'dice') {
    return 'Tirada 1d6';
  }
  return '';
}

function buildSpaceTooltip(space: BoardSpaceDef): string {
  const base = `#${space.number} ${space.name}`;
  if (space.type === 'corner') {
    if (space.effect_code === 'market') return `${base}: Compra hasta 2 Hitos de Vida (tope 4). Caer exacto aplica -1 al primero.`;
    if (space.effect_code === 'tax_hacienda') return `${base}: Paga 1 Dinero por cada 5 Dinero (mín. 1) o pierde 1 Salud Mental.`;
    if (space.effect_code === 'crisis_40') return `${base}: Cambia hasta 2 recursos normales (1:1) o roba 2 cartas.`;
    if (space.effect_code === 'loteria') return `${base}: Paga 1 Dinero y tira 1d6 (4-5: +2 D, 6: +4 D), o no juegues y gana +1 Salud Mental.`;
  }
  if (space.type === 'exchange') {
    const gain = (space.params.gain as Record<string, number>) ?? {};
    const gainKey = Object.keys(gain)[0] as keyof typeof RESOURCE_LABELS | undefined;
    const planBDesc =
      space.params.plan_b === '1_tile_resource_or_1_card' && gainKey
        ? `Plan B: +1 ${RESOURCE_LABELS[gainKey]} o robar 1 carta.`
        : 'Plan B: +1 recurso normal o robar 1 carta.';
    return `${base} (${summarizeSpaceEffect(space)}). ${planBDesc}`;
  }
  if (space.type === 'dice') {
    const parts = Object.entries(space.params)
      .map(([range, outcome]) => {
        const oStr = Object.entries(outcome as Record<string, number>)
          .map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k}`)
          .join(', ');
        return `${range}: ${oStr}`;
      })
      .join(' | ');
    return `${base} (1d6): ${parts}`;
  }
  return base;
}

export function renderAgeBar(state: GameState): string {
  const ages = state.data.meta.ages;
  const agingRounds = new Set(
    state.data.config.aging_rounds.filter((r): r is number => typeof r === 'number'),
  );

  const steps = ages
    .map((age, idx) => {
      const roundNum = idx + 1;
      const isAging = agingRounds.has(roundNum);
      const cls = [
        'age-step',
        isAging ? 'aging' : '',
        !state.isEndgame && state.round === roundNum ? 'current' : '',
        state.isEndgame || roundNum < state.round ? 'past' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `
        <div class="${cls}" title="Ronda ${roundNum}: ${age} años${isAging ? ' (-1 Salud Física al inicio)' : ''}">
          <div>R${roundNum} · ${age}</div>
          <div class="age-step-sub">${isAging ? '-1 SF' : 'Normal'}</div>
        </div>
      `;
    })
    .join('');

  const retireCls = ['age-step', state.isEndgame ? 'current' : ''].filter(Boolean).join(' ');
  return `
    <div class="age-bar" aria-label="Progreso de edad">
      ${steps}
      <div class="${retireCls}">
        <div>${state.data.meta.retirement_age} años</div>
        <div class="age-step-sub">Final</div>
      </div>
    </div>
  `;
}

export function renderPerimeterBoard(
  snapshot: InteractiveSessionSnapshot,
  texts: CardTextsData | null,
): string {
  const { state, pendingDecision, lastRoll, spotlight, waitingForStep, activePlayerId } = snapshot;

  const highlightIndices = new Set<number>();
  if (pendingDecision?.kind === 'movement_mod') {
    for (const opt of pendingDecision.options) {
      highlightIndices.add(opt.targetSpace.index);
    }
  }

  const tilesHtml = state.data.board
    .map((space, idx) => {
      const [col, row] = PERIMETER_COORDS[idx] ?? [1, 1];
      const pawnsHere = state.players.filter((p) => p.position === idx);
      const quadCls = getSpaceQuadrantClass(space);
      const classes = [
        'board-tile',
        quadCls,
        space.type === 'corner' ? 'corner' : '',
        highlightIndices.has(idx) ? 'highlight-dest' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <div class="${classes}" style="grid-column:${col}; grid-row:${row};" title="${escapeHtml(buildSpaceTooltip(space))}">
          <div class="board-tile-head">
            <span class="board-tile-num">#${space.number}</span>
            ${space.type === 'corner' ? '<span class="tile-corner-tag">Esquina</span>' : ''}
          </div>
          <div class="board-tile-name">${escapeHtml(space.name)}</div>
          <div class="board-tile-effect">${escapeHtml(summarizeSpaceEffect(space))}</div>
          ${
            pawnsHere.length > 0
              ? `<div class="board-pawns">${pawnsHere.map((p) => renderPawnDot(p.id, undefined, p.id === activePlayerId)).join('')}</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  const diceHtml = lastRoll
    ? `
      <div class="dice-tray">
        <div style="display:flex; gap:6px;">
          ${lastRoll.dice.map((d) => svgDieFace(d, 34)).join('')}
        </div>
        <div style="font-size:12px;">
          <div style="font-weight:700;">Total: ${lastRoll.total}</div>
          <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(lastRoll.label)}</div>
        </div>
      </div>
    `
    : '';

  const spotlightHtml = spotlight
    ? `
      <div class="spotlight-box ${waitingForStep ? 'step-paused' : ''}">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <div style="display:flex; align-items:center; gap:6px;">
            ${spotlight.actorId !== null ? renderPawnDot(spotlight.actorId) : ''}
            <div>
              <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--text-subtle);">Última jugada</div>
              <strong style="font-size:12.5px;">${escapeHtml(spotlight.headline)}</strong>
            </div>
          </div>
          ${
            waitingForStep
              ? `<button id="btn-next-step" type="button" class="btn btn-primary btn-sm">Siguiente paso (Espacio)</button>`
              : ''
          }
        </div>
        <div style="font-size:12px; margin-top:4px; line-height:1.35;">${escapeHtml(spotlight.detail)}</div>
        ${
          spotlight.cards && spotlight.cards.length > 0
            ? `<div class="spotlight-cards">
                ${spotlight.cards
                  .map((c) => {
                    const info = getCardTextInfo(texts, c);
                    return `
                      <div class="spotlight-card-chip blk-card-${c.def.icon}">
                        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                          <span class="blk-tag blk-${c.def.icon}">${svgBlockIcon(c.def.icon, 10)} ${escapeHtml(ICON_LABELS[c.def.icon])}</span>
                          <strong>${escapeHtml(info.title)}</strong>
                        </div>
                        <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${escapeHtml(info.mechanic)}</div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : ''
        }
        ${
          spotlight.deltas.length > 0
            ? `<div class="spotlight-deltas">
                ${spotlight.deltas
                  .map(
                    (d) =>
                      `<span class="delta-chip ${d.diff > 0 ? 'delta-pos' : 'delta-neg'}">${escapeHtml(d.playerLabel)}: ${d.diff > 0 ? '+' : ''}${d.diff} ${RESOURCE_LABELS[d.key]}</span>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>
    `
    : `
      <div class="spotlight-box">
        <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-subtle);">Última jugada</div>
        <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">${escapeHtml(snapshot.statusBanner)}</div>
      </div>
    `;

  const pactsHtml =
    state.pacts.length > 0
      ? `
        <div class="pacts-bar">
          ${state.pacts
            .map((p) => {
              const membersStr = p.members
                .map((id) => state.players.find((pl) => pl.id === id)?.label ?? `J${id + 1}`)
                .join(' + ');
              const inc = p.level === 2 ? p.lvl2 : p.lvl1;
              return `<span class="pact-chip">${svgCardType('pacto', 12)} ${escapeHtml(p.name)} N${p.level} (+${inc} ${RESOURCE_LABELS[p.incomeResource]}) · ${escapeHtml(membersStr)}</span>`;
            })
            .join('')}
        </div>
      `
      : '';

  const marketHtml =
    state.hitosMarket.length > 0
      ? state.hitosMarket.map((h) => renderHitoCard(h, texts)).join('')
      : '<div style="font-size:12px; color:var(--text-muted);">No quedan Hitos en el Mercado.</div>';

  const mainDeckLen = snapshot.mainDeckCount ?? state.mainDeck.length;
  const hitosDeckLen = snapshot.hitosDeckCount ?? state.hitosDeck.length;

  return `
    <div class="board-grid">
      ${tilesHtml}
      <div class="board-center">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
          <strong style="font-size:13px;">${escapeHtml(snapshot.statusBanner)}</strong>
          <span class="badge tabular-nums">Mazo: ${mainDeckLen} · Descarte: ${state.discardPile.length} · Hitos: ${hitosDeckLen}</span>
        </div>
        ${spotlightHtml}
        <div class="center-top-row">
          ${renderSystemEventBox(state.activeEvent, state.round, texts)}
          <div style="display:flex; flex-direction:column; gap:8px; justify-content:space-between;">
            ${diceHtml}
            ${pactsHtml}
          </div>
        </div>
        <div>
          <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted); margin-bottom:6px;">
            Escaparate de Hitos (clic para detalle · máx. ${state.data.config.max_hitos_per_market_visit ?? 2}/visita · tope ${state.data.config.max_hitos_per_player ?? 4})
          </div>
          <div class="market-strip">
            ${marketHtml}
          </div>
        </div>
      </div>
    </div>
  `;
}
