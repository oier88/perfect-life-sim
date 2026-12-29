import type {
  CardInstance,
  HitoDef,
  PartialResources,
  PlayerState,
  ResourceKey,
  Resources,
  SecretDreamDef,
  SystemEventDef,
} from '../../engine/types';
import type { CardTextsData } from '../../engine/interactive/types';
import {
  CARD_TYPE_LABELS,
  getCardTextInfo,
  ICON_LABELS,
  RESOURCE_LABELS,
} from '../../engine/interactive/helpers';
import { svgBlockIcon, svgCardType, svgHogar, svgResource, svgZoom } from './icons';
import type { GameState } from '../../engine/types';

export const PAWN_COLORS = [
  '#2563eb', // Tú (J1)
  '#dc2626', // Bot 2
  '#059669', // Bot 3
  '#d97706', // Bot 4
  '#7c3aed', // Bot 5
  '#db2777', // Bot 6
];

export function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderPawnDot(playerId: number, shortLabel?: string, isActive = false): string {
  const color = PAWN_COLORS[playerId % PAWN_COLORS.length];
  const label = shortLabel ?? (playerId === 0 ? 'TÚ' : `B${playerId + 1}`);
  return `<span class="pawn-dot ${isActive ? 'pawn-active' : ''}" style="background:${color};" title="${playerId === 0 ? 'Tú (J1)' : `Bot ${playerId + 1}`}">${escapeHtml(label)}</span>`;
}

export function renderResourcePills(
  res: Resources,
  sfThreshold: number,
  compact = false,
  large = false,
): string {
  const keys: ResourceKey[] = ['D', 'TL', 'SM', 'SF'];
  return keys
    .map((k) => {
      const warn = k === 'SF' && res.SF < sfThreshold;
      const cls = [
        'res-pill',
        warn ? 'res-SF-warn' : `res-${k}`,
        large ? 'res-pill-lg' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const label = compact ? k : RESOURCE_LABELS[k];
      return `<span class="${cls}" title="${RESOURCE_LABELS[k]}">${svgResource(k, large ? 15 : 12)} <span>${label}: ${res[k]}</span></span>`;
    })
    .join(' ');
}

export function renderCostPills(cost: PartialResources): string {
  const parts: string[] = [];
  for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    const v = cost[k] ?? 0;
    if (v > 0) {
      parts.push(
        `<span class="res-pill res-${k}" title="${RESOURCE_LABELS[k]}">${svgResource(k, 11)} ${v} ${RESOURCE_LABELS[k]}</span>`,
      );
    }
  }
  return parts.length > 0 ? parts.join(' ') : '<span class="badge badge-ok">Gratis</span>';
}

export function renderPlayingCard(
  card: CardInstance,
  texts: CardTextsData | null,
  options: {
    selectable?: boolean;
    selected?: boolean;
    comboCompatible?: boolean;
    unplayable?: boolean;
    extraAttr?: string;
    badgeText?: string;
    showZoom?: boolean;
  } = {},
): string {
  const info = getCardTextInfo(texts, card);
  const classes = [
    'play-card',
    `blk-card-${card.def.icon}`,
    options.selectable ? 'selectable' : '',
    options.selected ? 'selected' : '',
    options.comboCompatible ? 'combo-compatible' : '',
    options.unplayable ? 'unplayable' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return `
    <div class="${classes}" data-card-uid="${escapeHtml(card.uid)}" ${options.extraAttr ?? ''}>
      <div class="play-card-banner blk-banner-${card.def.icon}">
        <span class="play-card-banner-block">${svgBlockIcon(card.def.icon, 12)} ${escapeHtml(ICON_LABELS[card.def.icon])}</span>
        <span class="play-card-banner-type">${svgCardType(card.def.type, 13)} ${escapeHtml(CARD_TYPE_LABELS[card.def.type])}</span>
      </div>
      <div class="play-card-inner">
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:4px;">
          <div class="play-card-title">${escapeHtml(info.title)}</div>
          ${
            options.showZoom
              ? `<button type="button" class="card-zoom-btn" data-zoom-uid="${escapeHtml(card.uid)}" title="Ampliar carta">${svgZoom(13)}</button>`
              : ''
          }
        </div>
        ${options.badgeText ? `<div style="margin-top:3px;"><span class="badge badge-ok">${escapeHtml(options.badgeText)}</span></div>` : ''}
        <div class="play-card-mechanic">${escapeHtml(info.mechanic)}</div>
        ${info.flavor ? `<div class="flavor-text play-card-flavor">${escapeHtml(info.flavor)}</div>` : ''}
      </div>
    </div>
  `;
}

export function renderPlayerPactsCompact(state: GameState, player: PlayerState): string {
  const pacts = state.pacts.filter((p) => p.members.includes(player.id));
  if (pacts.length === 0) {
    return '<span style="font-size:11px; color:var(--text-subtle);">Sin Pactos activos</span>';
  }
  return pacts
    .map((p) => {
      const others = p.members
        .filter((id) => id !== player.id)
        .map((id) => state.players.find((pl) => pl.id === id)?.label ?? `J${id + 1}`);
      const who = others.length > 0 ? `con ${others.join(', ')}` : 'solitario';
      return `<span class="pact-chip" style="font-size:10.5px;">${svgCardType('pacto', 10)} ${escapeHtml(p.name)} N${p.level} (${escapeHtml(who)})</span>`;
    })
    .join(' ');
}

export function renderHitoCard(
  hito: HitoDef,
  texts: CardTextsData | null,
  extraFooterHtml = '',
  effectiveCost?: PartialResources,
): string {
  const entry = texts?.hitos?.[hito.id];
  const isHogar = hito.tags.includes('hogar');
  const costToShow = effectiveCost ?? hito.cost;

  return `
    <div class="hito-mini ${extraFooterHtml ? '' : 'hito-clickable'}" ${extraFooterHtml ? '' : `data-inspect-hito="${escapeHtml(hito.id)}" title="Clic para ver detalle completo"`}>
      <div style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
        <strong>${escapeHtml(hito.name)}</strong>
        <span class="badge badge-accent tabular-nums">${hito.pts} pts</span>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:4px; align-items:center;">
        <span class="badge">Nivel ${hito.level}</span>
        ${isHogar ? `<span class="badge badge-ok" style="display:inline-flex;align-items:center;gap:3px;">${svgHogar(11)} Hogar</span>` : ''}
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:2px;">
        ${renderCostPills(costToShow)}
      </div>
      ${entry ? `<div style="font-size:11px; color:var(--text); line-height:1.3;">${escapeHtml(entry.mechanic)}</div>` : ''}
      ${entry?.flavor ? `<div class="flavor-text" style="font-size:10.5px;">${escapeHtml(entry.flavor)}</div>` : ''}
      ${extraFooterHtml}
    </div>
  `;
}

export function renderDreamCard(
  dream: SecretDreamDef,
  texts: CardTextsData | null,
  selectable = false,
): string {
  const entry = texts?.secret_dreams?.[dream.id];
  const is3Plus = (dream.min_players ?? 2) >= 3 || entry?.badge === '3+';
  return `
    <div class="dream-card ${selectable ? 'selectable' : ''}" data-dream-id="${escapeHtml(dream.id)}">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
        <strong style="font-size:15px;">${escapeHtml(dream.name)}</strong>
        ${is3Plus ? '<span class="badge badge-accent">3+</span>' : ''}
      </div>
      <div style="font-size:12.5px; line-height:1.4;">${escapeHtml(entry?.mechanic ?? '')}</div>
      ${entry?.flavor ? `<div class="flavor-text">${escapeHtml(entry.flavor)}</div>` : ''}
      ${selectable ? `<div style="margin-top:auto; padding-top:6px;"><button type="button" class="btn btn-primary btn-sm" data-pick-dream="${escapeHtml(dream.id)}">Elegir este Sueño Secreto</button></div>` : ''}
    </div>
  `;
}

export function renderSystemEventBox(
  event: SystemEventDef | null,
  round: number,
  texts: CardTextsData | null,
): string {
  if (!event) {
    return `
      <div class="event-box">
        <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-subtle);">Evento del Sistema</div>
        <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">
          ${round === 1 ? 'En la Ronda 1 (25 años) no hay Evento del Sistema.' : 'Sin evento activo.'}
        </div>
      </div>
    `;
  }
  const entry = texts?.system_events?.[event.id];
  return `
    <div class="event-box ${event.negative ? 'negative' : 'positive'}">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px;">
        <span class="blk-tag blk-${event.icon}">${svgBlockIcon(event.icon, 11)} ${escapeHtml(ICON_LABELS[event.icon])}</span>
        <span class="badge ${event.negative ? 'badge-danger' : 'badge-ok'}">${event.negative ? 'Negativo' : 'Positivo / Mixto'}</span>
      </div>
      <div style="font-weight:700; font-size:13px;">${escapeHtml(event.name)}</div>
      <div style="font-size:11.5px; margin-top:3px; line-height:1.35;">${escapeHtml(entry?.mechanic ?? event.effect_code)}</div>
      ${entry?.flavor ? `<div class="flavor-text" style="margin-top:4px; font-size:11px;">${escapeHtml(entry.flavor)}</div>` : ''}
    </div>
  `;
}

export function renderPlayerHitosBadges(player: PlayerState, texts: CardTextsData | null): string {
  if (player.hitos.length === 0) {
    return '<span style="font-size:11px; color:var(--text-subtle);">Sin Hitos aún</span>';
  }
  return player.hitos
    .map((h) => {
      const mech = texts?.hitos?.[h.id]?.mechanic ?? '';
      const shortMech = mech.length > 96 ? `${mech.slice(0, 93)}...` : mech;
      const isHogar = h.tags.includes('hogar');
      return `
        <button type="button" class="owned-hito-chip" data-inspect-hito="${escapeHtml(h.id)}" title="Clic para ver ficha completa del Hito">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; width:100%;">
            <strong style="font-size:11.5px; display:inline-flex; align-items:center; gap:4px;">
              ${isHogar ? svgHogar(11) : ''} ${escapeHtml(h.name)}
            </strong>
            <span style="display:inline-flex; align-items:center; gap:4px; flex-shrink:0;">
              ${isHogar ? '<span class="badge badge-ok" style="font-size:9.5px; padding:1px 5px;">Hogar</span>' : ''}
              <span class="badge badge-accent tabular-nums" style="font-size:10px; padding:1px 5px;">+${h.pts}</span>
            </span>
          </div>
          ${shortMech ? `<div style="font-size:10.5px; color:var(--text-muted); line-height:1.3; margin-top:2px; text-align:left;">${escapeHtml(shortMech)}</div>` : ''}
        </button>
      `;
    })
    .join('');
}
