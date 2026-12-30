import type { BoardSpaceDef, GameState, ResourceKey } from '../../engine/types';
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
  BOARD_SPACE_FLAVORS,
  getBoardCenterArtUrl,
  getBoardSpaceArtUrl,
  getCardArtUrl,
  getMainDeckCardArtUrl,
} from '../art';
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

function resName(k: string): string {
  return RESOURCE_LABELS[k as ResourceKey] ?? k;
}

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

export function summarizeSpaceEffect(space: BoardSpaceDef): string {
  if (space.type === 'corner') {
    if (space.effect_code === 'market') return 'Compra hasta 2 Hitos (-1 exacto)';
    if (space.effect_code === 'tax_hacienda') return '1 de Dinero por cada 5 o fracción (si 0: -1 Salud Mental)';
    if (space.effect_code === 'crisis_40') return 'Cambia 2 recursos o roba 2 cartas';
    if (space.effect_code === 'loteria') return '1 Dinero y un dado o +1 Salud Mental';
  }
  if (space.type === 'exchange') {
    const pay = (space.params.pay as Record<string, number>) ?? {};
    const gain = (space.params.gain as Record<string, number>) ?? {};
    const payStr = Object.entries(pay)
      .map(([k, v]) => `Pagas ${v} ${resName(k)}`)
      .join(' y ');
    const gainStr = Object.entries(gain)
      .map(([k, v]) => `Ganas +${v} ${resName(k)}`)
      .join(' y ');
    return `${payStr} · ${gainStr}`;
  }
  if (space.type === 'dice') {
    return 'Tira un dado';
  }
  return '';
}

export function buildSpaceFullDescription(space: BoardSpaceDef): string {
  if (space.type === 'corner') {
    if (space.effect_code === 'market') {
      return 'Al pasar o caer: compra hasta 2 Hitos de Vida (máximo 4 en total). Si caes exacto: 1 recurso menos en el primero.';
    }
    if (space.effect_code === 'tax_hacienda') {
      return 'Pagas 1 de Dinero por cada 5 de Dinero o fracción (de 1 a 5 pagas 1; de 6 a 10 pagas 2; de 11 a 15 pagas 3; pago obligatorio si tienes Dinero). Si tienes 0: pierdes 1 de Salud Mental.';
    }
    if (space.effect_code === 'crisis_40') {
      return 'Elige: cambia hasta 2 recursos normales por los 2 que tú elijas (sin contar Salud Física), o roba 2 cartas.';
    }
    if (space.effect_code === 'loteria') {
      return 'Paga 1 Dinero y tira un dado: 1 a 3 nada · 4 a 5 ganas +2 Dinero · 6 ganas +4 Dinero. Si pasas: ganas +1 Salud Mental.';
    }
  }
  if (space.type === 'exchange') {
    const gain = (space.params.gain as Record<string, number>) ?? {};
    const gainKey = Object.keys(gain)[0] as ResourceKey | undefined;
    const planBDesc =
      space.params.plan_b === '1_tile_resource_or_1_card' && gainKey
        ? `Plan B: gana +1 de ${RESOURCE_LABELS[gainKey]} o roba 1 carta.`
        : 'Plan B: gana +1 recurso normal o roba 1 carta.';
    return `${summarizeSpaceEffect(space)}. ${planBDesc}`;
  }
  if (space.type === 'dice') {
    const parts = Object.entries(space.params)
      .map(([range, outcome]) => {
        const rangeLabel = range.includes('-') ? range.replace('-', ' a ') : range;
        const oStr = Object.entries(outcome as Record<string, number>)
          .map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${resName(k)}`)
          .join(', ');
        return `${rangeLabel}: ${oStr}`;
      })
      .join(' · ');
    return `Tira un dado: ${parts}`;
  }
  return '';
}

function buildSpaceTooltip(space: BoardSpaceDef): string {
  const flavor = BOARD_SPACE_FLAVORS[space.name];
  const base = `${space.number}. ${space.name}`;
  return `${base}${flavor ? ` — ${flavor}` : ''} — ${buildSpaceFullDescription(space)}`;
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
        <div class="${cls}" title="Ronda ${roundNum}: ${age} años${isAging ? ' (todos pierden 1 de Salud Física al inicio)' : ''}">
          <div>${age}</div>
          <div class="age-step-sub">${isAging ? 'Envejec.' : 'años'}</div>
        </div>
      `;
    })
    .join('');

  const retireCls = ['age-step', state.isEndgame ? 'current' : ''].filter(Boolean).join(' ');
  return `
    <div class="age-bar" aria-label="Rondas">
      ${steps}
      <div class="${retireCls}">
        <div>${state.data.meta.retirement_age}</div>
        <div class="age-step-sub">Jubilación</div>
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

  const activePlayerPos =
    activePlayerId !== null ? state.players.find((p) => p.id === activePlayerId)?.position ?? -1 : -1;

  const tilesHtml = state.data.board
    .map((space, idx) => {
      const [col, row] = PERIMETER_COORDS[idx] ?? [1, 1];
      const pawnsHere = state.players.filter((p) => p.position === idx);
      const quadCls = getSpaceQuadrantClass(space);
      const artUrl = getBoardSpaceArtUrl(space.number);
      const classes = [
        'board-tile',
        quadCls,
        space.type === 'corner' ? 'corner' : '',
        idx === activePlayerPos ? 'active-tile' : '',
        highlightIndices.has(idx) ? 'highlight-dest' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <div class="${classes}" data-inspect-space="${space.number}" style="grid-column:${col}; grid-row:${row};" title="${escapeHtml(buildSpaceTooltip(space))}">
          <div class="board-tile-head">
            <span class="board-tile-num">${space.number}</span>
            <span class="board-tile-name">${escapeHtml(space.name)}</span>
          </div>
          <div class="board-tile-art-frame">
            <img src="${artUrl}" alt="${escapeHtml(space.name)}" loading="lazy" />
          </div>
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
                    const art = getMainDeckCardArtUrl(c);
                    return `
                      <div class="spotlight-card-chip blk-card-${c.def.icon}">
                        <img class="spotlight-card-thumb" src="${art}" alt="${escapeHtml(info.title)}" loading="lazy" />
                        <div style="min-width:0; flex:1;">
                          <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                            <span class="blk-tag blk-${c.def.icon}">${svgBlockIcon(c.def.icon, 10)} ${escapeHtml(ICON_LABELS[c.def.icon])}</span>
                            <strong>${escapeHtml(info.title)}</strong>
                          </div>
                          <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${escapeHtml(info.mechanic)}</div>
                        </div>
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
              const art = getCardArtUrl(p.cardId);
              return `
                <button type="button" class="pact-chip pact-chip-btn" data-inspect-pact="${escapeHtml(p.cardId)}" title="Ver carta del Pacto">
                  <img class="pact-chip-thumb" src="${art}" alt="${escapeHtml(p.name)}" loading="lazy" />
                  <span>${svgCardType('pacto', 11)} ${escapeHtml(p.name)} Nivel ${p.level} (+${inc} ${RESOURCE_LABELS[p.incomeResource]}) · ${escapeHtml(membersStr)}</span>
                </button>
              `;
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
  const centerBgUrl = getBoardCenterArtUrl();

  return `
    <div class="board-grid">
      ${tilesHtml}
      <div class="board-center" style="--board-center-bg: url('${centerBgUrl}');">
        <div class="board-center-inner">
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
              Mercado de Hitos (clic para ampliar · máximo ${state.data.config.max_hitos_per_market_visit ?? 2} por visita · tope ${state.data.config.max_hitos_per_player ?? 4})
            </div>
            <div class="market-strip">
              ${marketHtml}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}
