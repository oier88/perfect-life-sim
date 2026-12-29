import type {
  CardInstance,
  GameState,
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
import {
  getCardArtUrl,
  getMainDeckCardArtUrl,
  POSITIVE_SYSTEM_EVENT_IDS,
} from '../art';
import { svgBlockIcon, svgCardType, svgHogar, svgResource, svgZoom } from './icons';

export const PAWN_COLORS = [
  '#1f78b4', // Tú (J1)
  '#c94a38', // Bot 2
  '#278a52', // Bot 3
  '#c98a12', // Bot 4
  '#8e44ad', // Bot 5
  '#0f766e', // Bot 6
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
        compact ? 'res-pill-compact' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const label = RESOURCE_LABELS[k];
      return `<span class="${cls}" title="${label}">${svgResource(k, large ? 15 : 12)} <span>${label}: ${res[k]}</span></span>`;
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
  const artUrl = getMainDeckCardArtUrl(card);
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
      <div class="play-card-title-row">
        <div class="play-card-title">${escapeHtml(info.title)}</div>
        ${
          options.showZoom
            ? `<button type="button" class="card-zoom-btn" data-zoom-uid="${escapeHtml(card.uid)}" title="Ampliar carta">${svgZoom(13)}</button>`
            : ''
        }
      </div>
      ${info.flavor ? `<div class="flavor-text play-card-flavor-top">${escapeHtml(info.flavor)}</div>` : ''}
      <div class="play-card-art">
        <img src="${artUrl}" alt="${escapeHtml(info.title)}" loading="lazy" />
        ${options.badgeText ? `<span class="card-art-badge">${escapeHtml(options.badgeText)}</span>` : ''}
      </div>
      <div class="play-card-inner">
        <div class="play-card-mechanic">${escapeHtml(info.mechanic)}</div>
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
      return `<button type="button" class="pact-chip pact-chip-btn" data-inspect-pact="${escapeHtml(p.cardId)}" style="font-size:10.5px;">${svgCardType('pacto', 10)} ${escapeHtml(p.name)} Nivel ${p.level} (${escapeHtml(who)})</button>`;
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
  const isHogar = hito.tags.some((t) => t.toLowerCase() === 'hogar');
  const costToShow = effectiveCost ?? hito.cost;
  const artUrl = getCardArtUrl(hito.id);

  return `
    <div class="hito-mini ${extraFooterHtml ? '' : 'hito-clickable'}" ${extraFooterHtml ? '' : `data-inspect-hito="${escapeHtml(hito.id)}" title="Clic para ampliar Hito"`}>
      <div class="hito-mini-head">
        <strong>${escapeHtml(hito.name)}</strong>
        <span class="hito-head-pills">
          ${isHogar ? `<span class="badge badge-hogar">${svgHogar(10)} Hogar</span>` : ''}
          <span class="badge">Nivel ${hito.level}</span>
        </span>
      </div>
      <div class="hito-mini-art">
        <img src="${artUrl}" alt="${escapeHtml(hito.name)}" loading="lazy" />
        <span class="hito-pts-badge">+${hito.pts} puntos</span>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:4px;">
        ${renderCostPills(costToShow)}
      </div>
      ${entry ? `<div class="hito-mini-mech">${escapeHtml(entry.mechanic)}</div>` : ''}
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
  const artUrl = getCardArtUrl(dream.id);
  return `
    <div class="dream-card ${selectable ? 'selectable' : ''}" data-dream-id="${escapeHtml(dream.id)}">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
        <strong class="editorial-title" style="font-size:15.5px;">${escapeHtml(dream.name)}</strong>
        ${is3Plus ? '<span class="badge badge-danger">3+ jugadores</span>' : ''}
      </div>
      ${entry?.flavor ? `<div class="flavor-text" style="font-size:11.5px;">${escapeHtml(entry.flavor)}</div>` : ''}
      <div class="dream-card-art">
        <img src="${artUrl}" alt="${escapeHtml(dream.name)}" loading="lazy" />
      </div>
      <div style="font-size:12.5px; font-weight:600; line-height:1.4;">${escapeHtml(entry?.mechanic ?? '')}</div>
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
  const isPositive = POSITIVE_SYSTEM_EVENT_IDS.has(event.id);
  const artUrl = getCardArtUrl(event.id);
  return `
    <div class="event-box event-clickable ${isPositive ? 'positive' : 'negative'}" data-inspect-event="${escapeHtml(event.id)}" title="Clic para ampliar Evento del Sistema">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px;">
        <span class="blk-tag blk-${event.icon}">${svgBlockIcon(event.icon, 11)} ${escapeHtml(ICON_LABELS[event.icon])}</span>
        <span class="badge ${isPositive ? 'badge-ok' : 'badge-danger'}">${isPositive ? 'Evento positivo' : 'Evento negativo'}</span>
      </div>
      <div class="event-box-layout">
        <img class="event-box-thumb" src="${artUrl}" alt="${escapeHtml(event.name)}" loading="lazy" />
        <div style="min-width:0; flex:1;">
          <div class="editorial-title" style="font-weight:800; font-size:13.5px;">${escapeHtml(event.name)}</div>
          <div style="font-size:11.5px; font-weight:600; margin-top:2px; line-height:1.35;">${escapeHtml(entry?.mechanic ?? event.effect_code)}</div>
          ${entry?.flavor ? `<div class="flavor-text" style="margin-top:3px; font-size:10.5px;">${escapeHtml(entry.flavor)}</div>` : ''}
        </div>
      </div>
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
      const isHogar = h.tags.some((t) => t.toLowerCase() === 'hogar');
      const artUrl = getCardArtUrl(h.id);
      return `
        <button type="button" class="owned-hito-chip" data-inspect-hito="${escapeHtml(h.id)}" title="Clic para ampliar Hito">
          <div style="display:flex; align-items:center; gap:7px; width:100%;">
            <img class="owned-hito-thumb" src="${artUrl}" alt="${escapeHtml(h.name)}" loading="lazy" />
            <div style="min-width:0; flex:1;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:5px;">
                <strong style="font-size:11.5px; display:inline-flex; align-items:center; gap:3px;">
                  ${escapeHtml(h.name)}
                </strong>
                <span style="display:inline-flex; align-items:center; gap:3px; flex-shrink:0;">
                  ${isHogar ? `<span class="badge badge-hogar" style="font-size:9px; padding:1px 4px;">${svgHogar(9)} Hogar</span>` : ''}
                  <span class="badge badge-accent tabular-nums" style="font-size:9.5px; padding:1px 5px;">+${h.pts} puntos</span>
                </span>
              </div>
              ${shortMech ? `<div style="font-size:10.5px; color:var(--text-muted); line-height:1.28; margin-top:2px; text-align:left;">${escapeHtml(shortMech)}</div>` : ''}
            </div>
          </div>
        </button>
      `;
    })
    .join('');
}
