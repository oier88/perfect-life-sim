import type {
  CardInstance,
  GameState,
  NormalResourceKey,
  PlayerState,
  ResourceKey,
  Resources,
} from '../../engine/types';
import type {
  CardTextsData,
  DecisionRequest,
  DecisionResponseMap,
} from '../../engine/interactive/types';
import {
  CARD_TYPE_LABELS,
  formatPartialResourcesFull,
  getCardTextInfo,
  ICON_LABELS,
  RESOURCE_LABELS,
} from '../../engine/interactive/helpers';
import { evaluatePlayerScore, getPlayerSfThreshold } from '../../engine/scoring';
import {
  escapeHtml,
  renderDreamCard,
  renderHitoCard,
  renderPawnDot,
  renderPlayingCard,
  renderResourcePills,
} from './CardView';
import {
  getCardArtUrl,
  getMainDeckCardArtUrl,
  POSITIVE_SYSTEM_EVENT_IDS,
} from '../art';
import { svgBlockIcon, svgCardType, svgDieFace, svgResource } from './icons';

export type ResolveDecisionFn = <K extends DecisionRequest['kind']>(
  value: DecisionResponseMap[K],
) => void;

export function isModalDecision(req: DecisionRequest): boolean {
  return (
    req.kind === 'draft_dream' ||
    req.kind === 'round_summary' ||
    req.kind === 'dice_outcome' ||
    req.kind === 'attack_impact' ||
    req.kind === 'notice' ||
    req.kind === 'event_shield' ||
    req.kind === 'perreria_shield' ||
    req.kind === 'primo_lejano' ||
    req.kind === 'respond_pact' ||
    req.kind === 'market_buy' ||
    req.kind === 'propose_pact' ||
    req.kind === 'punalada_choice' ||
    req.kind === 'choose_target' ||
    req.kind === 'vinted_choice' ||
    req.kind === 'gimbros_choice' ||
    req.kind === 'event_crisis_card' ||
    req.kind === 'board_crisis40' ||
    req.kind === 'overflow_resource' ||
    req.kind === 'turn_end_discard' ||
    req.kind === 'pension_reallocate'
  );
}

/**
 * Tarjeta resumen visible de la carta activa para evitar decisiones a ciegas.
 */
function renderCardContextBanner(card: CardInstance, texts: CardTextsData | null): string {
  const info = getCardTextInfo(texts, card);
  const artUrl = getMainDeckCardArtUrl(card);
  return `
    <div class="card-context-banner blk-card-${card.def.icon}">
      <div class="context-banner-flex">
        <img class="context-banner-art" src="${artUrl}" alt="${escapeHtml(info.title)}" loading="lazy" />
        <div style="min-width:0; flex:1;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
            <div style="display:flex; align-items:center; gap:6px;">
              <span class="blk-tag blk-${card.def.icon}">${svgBlockIcon(card.def.icon, 11)} ${escapeHtml(ICON_LABELS[card.def.icon])}</span>
              <span class="play-card-type">${svgCardType(card.def.type, 13)} ${escapeHtml(CARD_TYPE_LABELS[card.def.type])}</span>
            </div>
            <strong class="editorial-title" style="font-size:14px;">${escapeHtml(info.title)}</strong>
          </div>
          <div style="font-size:12.5px; font-weight:600; line-height:1.4;">${escapeHtml(info.mechanic)}</div>
          ${info.flavor ? `<div class="flavor-text" style="margin-top:4px; font-size:11px;">${escapeHtml(info.flavor)}</div>` : ''}
        </div>
      </div>
    </div>
  `;
}

/**
 * Ficha completa de un rival (Personaje, 4 recursos, Hitos, mano y Pactos activos) para elegir objetivo o socio.
 */
function renderRivalFullSummary(state: GameState, rival: PlayerState): string {
  const thresh = getPlayerSfThreshold(state, rival);
  const activePacts = state.pacts.filter((p) => p.members.includes(rival.id));
  const pactsHtml =
    activePacts.length > 0
      ? activePacts
          .map((p) => {
            const others = p.members
              .filter((id) => id !== rival.id)
              .map((id) => state.players.find((pl) => pl.id === id)?.label ?? `J${id + 1}`);
            const partnerNote = others.length > 0 ? `con ${others.join(', ')}` : 'en solitario';
            return `<span class="pact-chip" style="font-size:10.5px;">${svgCardType('pacto', 10)} ${escapeHtml(p.name)} N${p.level} (${escapeHtml(partnerNote)})</span>`;
          })
          .join(' ')
      : '<span style="font-size:11px; color:var(--text-subtle);">Sin Pactos activos</span>';

  return `
    <div style="display:flex; flex-direction:column; gap:6px; width:100%;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:6px;">
          ${renderPawnDot(rival.id)}
          <strong>${escapeHtml(rival.label)}</strong>
          <span style="color:var(--text-muted); font-size:12px;">${escapeHtml(rival.character.name)}</span>
        </div>
        <span class="badge">Hitos: ${rival.hitos.length}/${state.data.config.max_hitos_per_player ?? 4} · Mano: ${rival.hand.length}</span>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:5px;">
        ${renderResourcePills(rival.resources, thresh)}
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center;">
        ${pactsHtml}
      </div>
    </div>
  `;
}

export function renderInlineDecisionPanel(
  req: DecisionRequest,
  texts: CardTextsData | null,
): string {
  switch (req.kind) {
    case 'optional_criptobro':
      return `
        <div class="action-panel">
          <div class="action-panel-title">Ventaja de El Criptobro (1 vez por ronda)</div>
          <div style="font-size:12.5px;">Puedes pagar <strong>1 Dinero</strong> y tirar 1d6: 1–2 pierdes; 3–4 recuperas 1 Dinero; 5–6 ganas 3 Dinero.</div>
          <div class="action-buttons">
            <button type="button" class="btn btn-primary" data-dec-bool="true">Arriesgar 1 Dinero y tirar 1d6</button>
            <button type="button" class="btn" data-dec-bool="false">No usar ahora</button>
          </div>
        </div>
      `;

    case 'strike_movement':
      return `
        <div class="action-panel">
          <div class="action-panel-title">${escapeHtml(req.event.name)}</div>
          <div style="font-size:12.5px;">Por el evento activo solo tiras 1 dado, salvo que pagues 1 Dinero o 1 Tiempo Libre para tirar 2 dados.</div>
          <div class="action-buttons">
            ${req.canUseRata ? `<button type="button" class="btn btn-primary" data-dec-str="use_rata">Usar El Amigo Rata (ignorar 1 Dinero y tirar 2 dados)</button>` : ''}
            ${req.canPayD ? `<button type="button" class="btn btn-primary" data-dec-str="pay_D">Pagar 1 Dinero y tirar 2 dados</button>` : ''}
            ${req.canPayTL ? `<button type="button" class="btn btn-primary" data-dec-str="pay_TL">Pagar 1 Tiempo Libre y tirar 2 dados</button>` : ''}
            <button type="button" class="btn" data-dec-str="1d6">Mover con 1 solo dado</button>
          </div>
        </div>
      `;

    case 'roll_dice':
      return `
        <div class="action-panel">
          <div class="action-panel-title">${escapeHtml(req.sourceTitle ?? req.contextLabel)}</div>
          <div style="font-size:12.5px;">Pulsa para lanzar ${req.diceCount === 2 ? '2 dados (2d6)' : '1 dado (1d6)'}.</div>
          ${
            req.diceTable && req.diceTable.length > 0
              ? `
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin:4px 0 6px;">
                  ${req.diceTable
                    .map((line) => `<span class="badge" style="font-size:11.5px; padding:4px 8px;">${escapeHtml(line)}</span>`)
                    .join('')}
                </div>
              `
              : ''
          }
          <div class="action-buttons">
            <button type="button" class="btn btn-primary" data-dec-roll="1">Tirar ${req.diceCount}d6</button>
          </div>
        </div>
      `;

    case 'reroll_die':
      return `
        <div class="action-panel">
          <div class="action-panel-title">Hacer la 13-14 — ¿Repetir un dado? (${escapeHtml(req.contextLabel)})</div>
          <div style="display:flex; align-items:center; gap:10px; margin:8px 0;">
            ${req.dice.map((d) => svgDieFace(d, 38)).join('')}
            <span style="font-size:12.5px;">Resultado actual: <strong>${req.dice.reduce((a, b) => a + b, 0)}</strong></span>
          </div>
          <div class="action-buttons">
            ${req.dice
              .map(
                (d, idx) =>
                  `<button type="button" class="btn btn-primary" data-dec-reroll="${idx}">Repetir dado #${idx + 1} (${d})</button>`,
              )
              .join('')}
            <button type="button" class="btn" data-dec-reroll="keep">Mantener resultado</button>
          </div>
        </div>
      `;

    case 'movement_mod':
      return `
        <div class="action-panel">
          <div class="action-panel-title">Coche familiar — Ajustar movimiento (tirada base: ${req.baseSteps})</div>
          <div style="font-size:12.5px;">Elige la casilla de destino (resaltadas en el tablero):</div>
          <div class="action-buttons">
            ${req.options
              .map(
                (opt) => `
              <button type="button" class="btn ${opt.mod === 0 ? '' : 'btn-primary'}" data-dec-mod="${opt.mod}">
                ${opt.mod === 0 ? 'Mantener' : opt.mod > 0 ? '+1' : '-1'} (${opt.steps}): #${opt.targetSpace.number} ${escapeHtml(opt.targetSpace.name)}${opt.exactMarket ? ' [Mercado -1]' : opt.passesMarket ? ' [Pasa Mercado]' : ''}
              </button>
            `,
              )
              .join('')}
          </div>
        </div>
      `;

    case 'board_exchange': {
      const planBButtons =
        req.planBMode === 'tile_resource'
          ? `
            ${
              req.sfHealingBlocked
                ? `<button type="button" class="btn" disabled title="Contagio de gastroenteritis impide recuperar Salud Física esta ronda">Plan B: +1 ${RESOURCE_LABELS[req.tileResource]} (bloqueado por Gastroenteritis)</button>`
                : `<button type="button" class="btn" data-dec-exch="plan_b_${req.tileResource}">${svgResource(req.tileResource, 13)} Plan B: +1 ${RESOURCE_LABELS[req.tileResource]}${req.tileResource === 'SF' && req.player.resources.SF >= 10 ? ' (desborde 1:1)' : ''}</button>`
            }
            <button type="button" class="btn" data-dec-exch="plan_b_draw">Plan B: Robar 1 carta</button>
          `
          : `
            <button type="button" class="btn" data-dec-exch="plan_b_D">Plan B: +1 Dinero</button>
            <button type="button" class="btn" data-dec-exch="plan_b_TL">Plan B: +1 Tiempo Libre</button>
            <button type="button" class="btn" data-dec-exch="plan_b_SM">Plan B: +1 Salud Mental</button>
            <button type="button" class="btn" data-dec-exch="plan_b_draw">Plan B: Robar 1 carta</button>
          `;

      return `
        <div class="action-panel">
          <div class="action-panel-title">Casilla #${req.space.number}: ${escapeHtml(req.space.name)}</div>
          <div style="font-size:12.5px; margin-bottom:6px;">
            ${
              req.econBlocked
                ? '<strong>Caída de servidores</strong> bloquea los intercambios de Economía esta ronda. Elige tu Plan B:'
                : `Intercambio: paga <strong>${escapeHtml(formatPartialResourcesFull(req.effectivePay))}</strong> para ganar <strong>${escapeHtml(formatPartialResourcesFull(req.gain))}</strong>.${req.freeSfGym ? ' (Gimnasio al que sí vas elimina el coste de Salud Física.)' : ''}`
            }
            ${
              req.sfHealingBlocked
                ? '<div style="margin-top:4px; color:var(--danger); font-weight:600;">Aviso: Contagio de gastroenteritis impide recuperar Salud Física esta ronda.</div>'
                : ''
            }
          </div>
          <div class="action-buttons">
            ${
              req.canExchange && req.canUseRata
                ? `<button type="button" class="btn btn-primary" data-dec-exch="rata">Hacer intercambio con El Amigo Rata (-1 Dinero)</button>`
                : ''
            }
            ${
              req.canExchange
                ? `<button type="button" class="btn btn-primary" data-dec-exch="normal">Hacer intercambio</button>`
                : ''
            }
            ${planBButtons}
          </div>
        </div>
      `;
    }

    case 'board_hacienda':
      return `
        <div class="action-panel">
          <div class="action-panel-title">Casilla #6: Hacienda</div>
          <div style="font-size:12.5px;">Debes pagar <strong>${req.taxD} Dinero</strong> (1 por cada 5 Dinero, mínimo 1) o asumir <strong>-1 Salud Mental</strong>.</div>
          <div class="action-buttons">
            ${req.canUseRata ? `<button type="button" class="btn btn-primary" data-dec-str="use_rata">Usar El Amigo Rata (-1 Dinero -> pagar ${Math.max(0, req.taxD - 1)} Dinero)</button>` : ''}
            <button type="button" class="btn btn-primary" data-dec-str="pay_D">Pagar ${req.taxD} Dinero</button>
            <button type="button" class="btn" data-dec-str="pay_SM">Perder 1 Salud Mental</button>
          </div>
        </div>
      `;

    case 'board_loteria':
      return `
        <div class="action-panel">
          <div class="action-panel-title">Casilla #16: Lotería de Navidad</div>
          <div style="font-size:12.5px;">Paga <strong>${req.costD} Dinero</strong> y tira 1d6 (1–3 nada, 4–5 +2 Dinero, 6 +4 Dinero), o no juegues y gana <strong>+1 Salud Mental</strong>.</div>
          <div class="action-buttons">
            ${req.canUseRata ? `<button type="button" class="btn btn-primary" data-dec-str="play_rata">Jugar con El Amigo Rata (pagar ${Math.max(0, req.costD - 1)} Dinero)</button>` : ''}
            ${req.canAfford ? `<button type="button" class="btn btn-primary" data-dec-str="play">Pagar ${req.costD} Dinero y jugar</button>` : ''}
            <button type="button" class="btn" data-dec-str="skip">No jugar (+1 Salud Mental)</button>
          </div>
        </div>
      `;

    case 'event_payment': {
      const entry = texts?.system_events?.[req.event.id];
      return `
        <div class="action-panel reaction-urgent">
          <div class="action-panel-title">Evento del Sistema: ${escapeHtml(req.event.name)}</div>
          <div style="font-size:12.5px;">${escapeHtml(entry?.mechanic ?? 'Elige cómo afrontar el evento:')}</div>
          <div class="action-buttons">
            ${req.canUseRata ? `<button type="button" class="btn btn-primary" data-dec-evpay="rata">Usar El Amigo Rata (ignorar pago de 1 Dinero)</button>` : ''}
            ${req.options
              .map(
                (opt, idx) =>
                  `<button type="button" class="btn" data-dec-evpay="${idx}">Pagar ${escapeHtml(formatPartialResourcesFull(opt))}</button>`,
              )
              .join('')}
          </div>
        </div>
      `;
    }

    default:
      return '';
  }
}

export function bindInlineDecisionEvents(
  container: HTMLElement,
  req: DecisionRequest,
  resolve: ResolveDecisionFn,
): void {
  container.querySelectorAll<HTMLButtonElement>('[data-dec-bool]').forEach((btn) => {
    btn.addEventListener('click', () => resolve((btn.dataset.decBool === 'true') as never));
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-str]').forEach((btn) => {
    btn.addEventListener('click', () => resolve(btn.dataset.decStr as never));
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-roll]').forEach((btn) => {
    btn.addEventListener('click', () => resolve(true as never));
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-reroll]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.decReroll!;
      resolve((v === 'keep' ? null : Number(v)) as never);
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-mod]').forEach((btn) => {
    btn.addEventListener('click', () => resolve((Number(btn.dataset.decMod) as -1 | 0 | 1) as never));
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-exch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.decExch!;
      if (v === 'rata') resolve({ mode: 'exchange', useRata: true } as never);
      else if (v === 'normal') resolve({ mode: 'exchange', useRata: false } as never);
      else if (v === 'plan_b_draw') resolve({ mode: 'plan_b_draw' } as never);
      else if (v.startsWith('plan_b_')) {
        const resKey = v.replace('plan_b_', '') as ResourceKey;
        resolve({ mode: 'plan_b_resource', resource: resKey } as never);
      }
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dec-evpay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.decEvpay!;
      if (v === 'rata') resolve({ optionIndex: 0, useRata: true } as never);
      else resolve({ optionIndex: Number(v), useRata: false } as never);
    });
  });
  void req;
}

export function mountDecisionModal(
  host: HTMLElement,
  state: GameState,
  req: DecisionRequest,
  texts: CardTextsData | null,
  resolve: ResolveDecisionFn,
  playerHandCounts?: Record<number, number>,
): void {
  void playerHandCounts;
  const urgent =
    req.kind === 'perreria_shield' ||
    req.kind === 'event_shield' ||
    req.kind === 'primo_lejano' ||
    req.kind === 'respond_pact';

  let bodyHtml = '';

  if (req.kind === 'draft_dream') {
    const charEntry = texts?.characters?.[req.player.character.id];
    bodyHtml = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
        <h3 style="margin:0; font-family:var(--font-display); font-size:21px;">Draft inicial — Elige tu Sueño Secreto</h3>
        <span class="badge badge-accent">${escapeHtml(req.player.label)}</span>
      </div>
      <div class="modal-card-context" style="margin-bottom:12px;">
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:2px;">Tu Personaje asignado</div>
        <strong style="font-size:15px;">${escapeHtml(req.player.character.name)}</strong>
        ${charEntry ? `<div style="font-size:12px; margin-top:4px; line-height:1.4;">${escapeHtml(charEntry.mechanic)}</div>` : ''}
      </div>
      <p style="font-size:13px; color:var(--text-muted); margin:0 0 10px;">
        Elige 1 de estos ${req.candidates.length} Sueños Secretos. El descartado se retira de la partida y nadie más lo recibirá.
      </p>
      <div class="dream-draft-grid">
        ${req.candidates.map((d) => renderDreamCard(d, texts, true)).join('')}
      </div>
    `;
  } else if (req.kind === 'perreria_shield') {
    const lastRebound =
      req.chainHistory.length > 1 ? req.chainHistory[req.chainHistory.length - 1] : null;
    const headlineMsg = lastRebound
      ? `<strong>${escapeHtml(lastRebound.actorLabel)}</strong> te ha rebotado <strong>${escapeHtml(req.card.displayName)}</strong> con <strong>${escapeHtml(lastRebound.cardName)}</strong> (rebote #${req.reboundCount}). ¿Quieres contrarrestarla?`
      : `<strong>${escapeHtml(req.attacker.label)}</strong> (${escapeHtml(req.attacker.character.name)}) te lanza <strong>${escapeHtml(req.card.displayName)}</strong>${req.isPunaladaPlanB ? ' (Plan B)' : ''}.`;

    const chainTrailHtml =
      req.chainHistory.length > 1
        ? `
          <div class="rebound-chain-box">
            <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px;">
              Historial de la cadena (${req.reboundCount} rebote${req.reboundCount > 1 ? 's' : ''})
            </div>
            ${req.chainHistory
              .map(
                (st, i) =>
                  `<div style="font-size:11.5px;">${i + 1}. <strong>${escapeHtml(st.actorLabel)}</strong> -> <strong>${escapeHtml(st.targetLabel)}</strong> (${st.kind === 'attack' ? 'Ataque' : 'Rebote'}: ${escapeHtml(st.cardName)})</div>`,
              )
              .join('')}
          </div>
        `
        : '';

    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px;">
        ${svgCardType('escudo', 18)} Ventana de Reacción — ${lastRebound ? `Rebote #${req.reboundCount}` : 'Ataque entrante'}
      </h3>
      <p style="font-size:13px; margin:0 0 10px;">${headlineMsg}</p>
      ${chainTrailHtml}
      ${renderCardContextBanner(req.card, texts)}
      <div style="font-size:12px; font-weight:700; margin:12px 0 8px;">Tus Escudos válidos en mano:</div>
      <div class="hand-grid" style="margin-bottom:14px;">
        ${req.candidates
          .map((c) => renderPlayingCard(c, texts, { selectable: true, extraAttr: `data-pick-uid="${escapeHtml(c.uid)}"` }))
          .join('')}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn" data-pick-uid="">No reaccionar (recibir efecto)</button>
      </div>
    `;
  } else if (req.kind === 'event_shield') {
    const evEntry = texts?.system_events?.[req.event.id];
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px;">
        ${svgCardType('escudo', 18)} Reacción ante Evento del Sistema
      </h3>
      <div class="event-box negative" style="margin-bottom:12px;">
        <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
          <span class="blk-tag blk-${req.event.icon}">${svgBlockIcon(req.event.icon, 11)} ${escapeHtml(ICON_LABELS[req.event.icon])}</span>
          <strong>${escapeHtml(req.event.name)}</strong>
        </div>
        <div style="font-size:12.5px;">${escapeHtml(evEntry?.mechanic ?? req.event.effect_code)}</div>
        ${evEntry?.flavor ? `<div class="flavor-text" style="margin-top:4px;">${escapeHtml(evEntry.flavor)}</div>` : ''}
      </div>
      <div style="font-size:12px; font-weight:700; margin-bottom:8px;">Escudos válidos para ignorar este evento:</div>
      <div class="hand-grid" style="margin-bottom:14px;">
        ${req.candidates
          .map((c) => renderPlayingCard(c, texts, { selectable: true, extraAttr: `data-pick-uid="${escapeHtml(c.uid)}"` }))
          .join('')}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn" data-pick-uid="">No reaccionar</button>
      </div>
    `;
  } else if (req.kind === 'primo_lejano') {
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px;">
        ${svgCardType('escudo', 18)} Reacción: Primo lejano
      </h3>
      <p style="font-size:13px; margin:0 0 10px;">
        <strong>${escapeHtml(req.gainer.label)}</strong> va a ganar <strong>+${req.plannedD} Dinero</strong> con
        <strong>${escapeHtml(req.card.displayName)}</strong>. ¿Quieres jugar <strong>Primo lejano</strong> para quedarte con <strong>${req.skimAmount} Dinero</strong>?
      </p>
      ${renderCardContextBanner(req.card, texts)}
      <div style="margin:10px 0 12px;">${renderCardContextBanner(req.primoCard, texts)}</div>
      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-primo="yes">Jugar Primo lejano (+${req.skimAmount} Dinero)</button>
        <button type="button" class="btn" data-primo="no">No reaccionar</button>
      </div>
    `;
  } else if (req.kind === 'respond_pact') {
    const myThresh = getPlayerSfThreshold(state, req.player);
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
        ${svgCardType('pacto', 18)} Propuesta de Pacto de ${escapeHtml(req.proposer.label)}
        <span class="badge ${req.isUpgradeLvl2 ? 'badge-ok' : 'badge-accent'}">${req.isUpgradeLvl2 ? 'Subir a Nivel 2' : 'Nuevo Pacto (Nivel 1)'}</span>
      </h3>
      ${renderCardContextBanner(req.card, texts)}
      <div class="modal-card-context" style="margin:10px 0;">
        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:5px;">Tus recursos actuales</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${renderResourcePills(req.player.resources, myThresh)}
        </div>
      </div>
      <div class="card" style="margin:10px 0;">
        <div style="font-size:12px; font-weight:700; margin-bottom:6px;">Perfil del proponente:</div>
        ${renderRivalFullSummary(state, req.proposer)}
      </div>
      <div class="card" style="margin-bottom:12px; font-size:13px;">
        <div>Renta del Pacto: <strong>+${req.lvl1} ${RESOURCE_LABELS[req.incomeResource]}/ronda</strong> (Nivel 1) · <strong>+${req.lvl2} ${RESOURCE_LABELS[req.incomeResource]}/ronda</strong> (Nivel 2)</div>
        <div style="margin-top:4px;">Tu coste de entrada: <strong>1 ${RESOURCE_LABELS[req.plan.partnerResource]}${req.plan.partnerExtraTax ? ` + 1 ${RESOURCE_LABELS[req.plan.partnerExtraTax]} (tasa)` : ''}</strong></div>
        <div>Coste de ${escapeHtml(req.proposer.label)}: <strong>1 ${RESOURCE_LABELS[req.plan.proposerResource]}${req.plan.proposerExtraTax ? ` + 1 ${RESOURCE_LABELS[req.plan.proposerExtraTax]}` : ''}</strong></div>
      </div>
      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-pact-resp="yes">${req.isUpgradeLvl2 ? 'Aceptar mejora a Nivel 2' : 'Aceptar Pacto'}</button>
        <button type="button" class="btn" data-pact-resp="no">Rechazar</button>
      </div>
    `;
  } else if (req.kind === 'market_buy') {
    const dreamEntry = texts?.secret_dreams?.[req.player.dream.id];
    const hasDream = req.player.dream.id !== '__hidden__';
    bodyHtml = `
      <h3 style="margin:0 0 6px;">Mercado de Hitos — ${escapeHtml(req.sourceLabel)}</h3>
      <div style="font-size:12.5px; color:var(--text-muted); margin-bottom:10px;">
        Tus Hitos: <strong>${req.player.hitos.length}/${req.maxPerPlayer}</strong> · Comprados en esta visita: <strong>${req.boughtSoFar}/${req.maxPerVisit}</strong>
        ${req.exactDiscountActive ? ' · <span class="badge badge-ok">Descuento -1 activo en el primer Hito</span>' : ''}
      </div>
      ${
        hasDream
          ? `
            <div class="modal-card-context" style="margin-bottom:10px;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px;">
                <span style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--accent);">Tu Sueño Secreto</span>
                <button type="button" class="btn-ghost" id="btn-market-toggle-dream" style="padding:2px 7px; font-size:11px;">Ocultar</button>
              </div>
              <div id="market-dream-body">
                <strong style="font-size:13px;">${escapeHtml(req.player.dream.name)}</strong>
                ${dreamEntry ? `<div style="font-size:11.5px; color:var(--text-muted); margin-top:2px; line-height:1.35;">${escapeHtml(dreamEntry.mechanic)}</div>` : ''}
              </div>
            </div>
          `
          : ''
      }
      <div style="margin-bottom:10px;">
        <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px;">Tus recursos actuales</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${renderResourcePills(req.player.resources, getPlayerSfThreshold(state, req.player))}
        </div>
      </div>
      <div class="market-strip" style="margin-bottom:14px;">
        ${req.options
          .map((opt) => {
            let note = '';
            if (opt.banned) {
              note = '<div class="badge badge-danger" style="margin-top:6px;">Prohibido por personaje</div>';
            } else if (!opt.computed.affordable || opt.legalCosts.length === 0) {
              note = '<div style="font-size:11px; color:var(--text-subtle); margin-top:6px;">Recursos insuficientes</div>';
            } else if (opt.legalCosts.length === 1) {
              const only = opt.legalCosts[0];
              const savedTxt = formatPartialResourcesFull(only.savedBreakdown);
              const discBadge =
                opt.discountSources.length > 0 && savedTxt !== 'Gratis'
                  ? `<div style="font-size:10.5px; color:var(--ok); margin-top:4px;">Descuento aplicado: ${escapeHtml(opt.discountSources.join(' + '))} (-${escapeHtml(savedTxt)})</div>`
                  : '';
              note = `
                ${discBadge}
                <button type="button" class="btn btn-primary btn-sm" style="margin-top:6px; width:100%;" data-buy-idx="${opt.marketIndex}" data-buy-opt="0">
                  Comprar (${escapeHtml(formatPartialResourcesFull(only.cost))})${only.usedHippieSub ? ` · Hippie ${only.usedHippieSub}` : ''}
                </button>
              `;
            } else {
              const discInfo =
                opt.discountSources.length > 0
                  ? `<div style="font-size:10.5px; color:var(--ok); margin-top:4px; line-height:1.3;">Elige qué descontar (${escapeHtml(opt.discountSources.join(' + '))}):</div>`
                  : '<div style="font-size:10.5px; color:var(--ok); margin-top:4px;">Elige forma de pago:</div>';
              const btns = opt.legalCosts
                .map((lc, lcIdx) => {
                  const payStr = formatPartialResourcesFull(lc.cost);
                  const savedStr = formatPartialResourcesFull(lc.savedBreakdown);
                  const savedHint = savedStr !== 'Gratis' ? ` · ahorras ${savedStr}` : '';
                  const subHint = lc.usedHippieSub ? ` · Hippie usa ${RESOURCE_LABELS[lc.usedHippieSub]}` : '';
                  return `
                    <button type="button" class="btn btn-primary btn-sm" style="width:100%; font-size:11px; padding:5px 7px;" data-buy-idx="${opt.marketIndex}" data-buy-opt="${lcIdx}">
                      Pagar ${escapeHtml(payStr)}${escapeHtml(savedHint)}${escapeHtml(subHint)}
                    </button>
                  `;
                })
                .join('');
              note = `${discInfo}<div style="display:flex; flex-direction:column; gap:4px; margin-top:5px;">${btns}</div>`;
            }
            return renderHitoCard(opt.hito, texts, note, opt.baseCost);
          })
          .join('')}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn" data-buy-idx="done">${req.isWallapop ? 'No comprar (+1 Dinero)' : 'Salir del Mercado'}</button>
      </div>
    `;
  } else if (req.kind === 'propose_pact') {
    const myThresh = getPlayerSfThreshold(state, req.player);
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px;">
        ${svgCardType('pacto', 18)} Proponer Pacto: ${escapeHtml(req.card.displayName)}
      </h3>
      ${renderCardContextBanner(req.card, texts)}
      <div class="modal-card-context" style="margin:10px 0;">
        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:5px;">Tus recursos actuales</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${renderResourcePills(req.player.resources, myThresh)}
        </div>
      </div>
      <p style="font-size:12.5px; color:var(--text-muted); margin:10px 0;">Elige con qué rival propones o mejoras el Pacto y cómo repartís el coste de entrada:</p>
      <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:14px;">
        ${req.proposals
          .map(
            (pr, idx) => `
          <button type="button" class="rival-choice-btn" data-pact-prop="${idx}">
            <div style="margin-bottom:6px;">
              <span class="badge ${pr.isUpgradeLvl2 ? 'badge-ok' : 'badge-accent'}">${pr.isUpgradeLvl2 ? 'Subir a Nivel 2' : 'Nuevo Pacto (Nivel 1)'}</span>
            </div>
            ${renderRivalFullSummary(state, pr.partner)}
            <div style="margin-top:6px; padding-top:6px; border-top:1px solid var(--border); font-size:12px; width:100%; display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
              <span>Tú pagas: <strong>1 ${RESOURCE_LABELS[pr.proposerResource]}${pr.proposerExtraTax ? ` + 1 ${RESOURCE_LABELS[pr.proposerExtraTax]}` : ''}</strong></span>
              <span>${escapeHtml(pr.partner.label)} paga: <strong>1 ${RESOURCE_LABELS[pr.partnerResource]}${pr.partnerExtraTax ? ` + 1 ${RESOURCE_LABELS[pr.partnerExtraTax]}` : ''}</strong></span>
            </div>
          </button>
        `,
          )
          .join('')}
      </div>
      ${
        req.partnerReasons && req.partnerReasons.length > 0
          ? `
            <div style="margin-bottom:12px; padding:8px 10px; border-radius:8px; background:var(--surface-subtle); border:1px solid var(--border); font-size:11.5px; color:var(--text-muted);">
              <strong style="display:block; margin-bottom:4px;">Socios no disponibles:</strong>
              ${req.partnerReasons.map((r) => `<div>- <strong>${escapeHtml(r.partnerLabel)}</strong>: ${escapeHtml(r.reason)}</div>`).join('')}
            </div>
          `
          : ''
      }
      <div class="action-buttons">
        <button type="button" class="btn" data-pact-prop="cancel">Cancelar</button>
      </div>
    `;
  } else if (req.kind === 'round_summary') {
    const ev = req.event;
    const evEntry = ev ? texts?.system_events?.[ev.id] : null;
    bodyHtml = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        <h3 style="margin:0; font-family:var(--font-display); font-size:21px;">Inicio de Ronda ${req.round} — ${req.age} años</h3>
        ${req.isAgingRound ? '<span class="badge badge-warn">Ronda de envejecimiento (-1 Salud Física)</span>' : ''}
      </div>

      ${
        req.agingLines.length > 0
          ? `
            <div class="modal-card-context" style="margin-bottom:10px;">
              <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--warn); margin-bottom:4px;">Envejecimiento y efectos de inicio</div>
              ${req.agingLines.map((l) => `<div style="font-size:12px; line-height:1.4;">- ${escapeHtml(l)}</div>`).join('')}
            </div>
          `
          : ''
      }

      ${
        ev
          ? (() => {
              const isPos = POSITIVE_SYSTEM_EVENT_IDS.has(ev.id);
              const evArt = getCardArtUrl(ev.id);
              return `
                <div class="event-box ${isPos ? 'positive' : 'negative'}" style="margin-bottom:10px;">
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:6px;">
                    <span class="blk-tag blk-${ev.icon}">${svgBlockIcon(ev.icon, 12)} ${escapeHtml(ICON_LABELS[ev.icon])}</span>
                    <span class="badge ${isPos ? 'badge-ok' : 'badge-danger'}">${isPos ? 'Evento positivo' : 'Evento negativo'}</span>
                  </div>
                  <div class="event-box-layout">
                    <img class="event-box-thumb event-box-thumb-lg" src="${evArt}" alt="${escapeHtml(ev.name)}" loading="lazy" />
                    <div style="min-width:0; flex:1;">
                      <div class="editorial-title" style="font-size:16.5px; font-weight:800;">${escapeHtml(ev.name)}</div>
                      <div style="font-size:13px; font-weight:600; margin-top:4px; line-height:1.4;">${escapeHtml(evEntry?.mechanic ?? ev.effect_code)}</div>
                      ${evEntry?.flavor ? `<div class="flavor-text" style="margin-top:5px;">${escapeHtml(evEntry.flavor)}</div>` : ''}
                    </div>
                  </div>
                </div>
              `;
            })()
          : ''
      }

      ${
        ev && req.immunitySources.length > 0
          ? `
            <div style="padding:8px 11px; border-radius:8px; background:var(--ok-bg); color:var(--ok); font-size:12.5px; font-weight:600; margin-bottom:10px;">
              Eres inmune a este evento por: ${escapeHtml(req.immunitySources.join(', '))}.
            </div>
          `
          : ''
      }

      ${
        req.pactIncomeLines.length > 0
          ? `
            <div class="modal-card-context" style="margin-bottom:12px;">
              <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px;">Rentas de Pactos cobradas</div>
              ${req.pactIncomeLines.map((l) => `<div style="font-size:12px; line-height:1.4;">- ${escapeHtml(l)}</div>`).join('')}
            </div>
          `
          : ''
      }

      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-ack="1">Continuar</button>
      </div>
    `;
  } else if (req.kind === 'dice_outcome') {
    bodyHtml = `
      <h3 style="margin:0 0 10px; font-size:18px;">Resultado del dado — ${escapeHtml(req.title)}</h3>
      <div style="display:flex; align-items:center; gap:14px; margin-bottom:12px; padding:12px; border-radius:10px; background:var(--surface-subtle); border:1px solid var(--border);">
        ${svgDieFace(req.diceValue, 48)}
        <div>
          <div style="font-size:14px; font-weight:700;">${escapeHtml(req.outcomeText)}</div>
          ${
            req.deltas.length > 0
              ? `<div class="spotlight-deltas" style="margin-top:6px;">
                  ${req.deltas
                    .map(
                      (d) =>
                        `<span class="delta-chip ${d.diff > 0 ? 'delta-pos' : 'delta-neg'}">${escapeHtml(d.playerLabel)}: ${d.diff > 0 ? '+' : ''}${d.diff} ${RESOURCE_LABELS[d.key]}</span>`,
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
      </div>
      ${
        req.diceTable.length > 0
          ? `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px;">
              ${req.diceTable.map((line) => `<span class="badge">${escapeHtml(line)}</span>`).join('')}
            </div>`
          : ''
      }
      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-ack="1">Continuar</button>
      </div>
    `;
  } else if (req.kind === 'attack_impact') {
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px; color:var(--danger);">
        ${svgCardType('diablillo', 18)} Has recibido un ataque de ${escapeHtml(req.attacker.label)}
      </h3>
      ${renderCardContextBanner(req.card, texts)}
      <div class="modal-card-context" style="margin:10px 0;">
        <div style="font-size:13px; font-weight:600;">${escapeHtml(req.outcomeText)}</div>
        ${
          req.deltas.length > 0
            ? `<div class="spotlight-deltas" style="margin-top:6px;">
                ${req.deltas
                  .map(
                    (d) =>
                      `<span class="delta-chip ${d.diff > 0 ? 'delta-pos' : 'delta-neg'}">${escapeHtml(d.playerLabel)}: ${d.diff > 0 ? '+' : ''}${d.diff} ${RESOURCE_LABELS[d.key]}</span>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:14px;">
        ${escapeHtml(req.noShieldNote)}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-ack="1">Continuar</button>
      </div>
    `;
  } else if (req.kind === 'notice') {
    bodyHtml = `
      <h3 style="margin:0 0 8px; font-size:18px; ${req.tone === 'warn' ? 'color:var(--warn);' : ''}">${escapeHtml(req.title)}</h3>
      ${req.card ? renderCardContextBanner(req.card, texts) : ''}
      <p style="font-size:13px; line-height:1.45; margin:8px 0 12px;">${escapeHtml(req.message)}</p>
      ${
        req.bullets && req.bullets.length > 0
          ? `<div style="margin-bottom:14px; padding:8px 10px; border-radius:8px; background:var(--surface-subtle); border:1px solid var(--border); font-size:12px;">
              ${req.bullets.map((b) => `<div style="margin:2px 0;">- ${escapeHtml(b)}</div>`).join('')}
            </div>`
          : ''
      }
      <div class="action-buttons">
        <button type="button" class="btn btn-primary" data-ack="1">Continuar</button>
      </div>
    `;
  } else if (req.kind === 'punalada_choice') {
    bodyHtml = `
      <h3 style="margin:0 0 8px; display:flex; align-items:center; gap:8px;">
        ${svgCardType('diablillo', 18)} Puñalada trapera
      </h3>
      ${renderCardContextBanner(req.card, texts)}
      <div style="display:flex; flex-direction:column; gap:10px; margin:12px 0 14px;">
        ${req.betrayalPacts
          .map((p) => {
            const partnerId = p.members.find((id) => id !== req.player.id)!;
            const partner = state.players.find((pl) => pl.id === partnerId)!;
            return `
              <button type="button" class="rival-choice-btn" data-pun-betray="${escapeHtml(p.uid)}">
                <div style="font-weight:700; font-size:12.5px; color:var(--danger); margin-bottom:4px;">
                  Traicionar "${escapeHtml(p.name)}" (Nivel ${p.level}) — Expulsas a ${escapeHtml(partner.label)} y robas 1 ficha
                </div>
                ${renderRivalFullSummary(state, partner)}
              </button>
            `;
          })
          .join('')}
        ${req.planBTargets
          .map(
            (t) => `
              <button type="button" class="rival-choice-btn" data-pun-planb="${escapeHtml(t.pact.uid)}::${t.victim.id}">
                <div style="font-weight:700; font-size:12.5px; color:var(--accent); margin-bottom:4px;">
                  Plan B: Robar ${t.share} ${RESOURCE_LABELS[t.pact.incomeResource]} a ${escapeHtml(t.victim.label)} de "${escapeHtml(t.pact.name)}"
                </div>
                ${renderRivalFullSummary(state, t.victim)}
              </button>
            `,
          )
          .join('')}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn" data-pun-cancel="1">Cancelar</button>
      </div>
    `;
  } else if (req.kind === 'choose_target') {
    bodyHtml = `
      <h3 style="margin:0 0 8px;">${escapeHtml(req.prompt)}</h3>
      ${renderCardContextBanner(req.card, texts)}
      <div style="font-size:12px; color:var(--text-muted); margin:10px 0 8px;">Selecciona el rival objetivo:</div>
      <div style="display:flex; flex-direction:column; gap:10px;">
        ${req.candidates
          .map(
            (c) => `
          <button type="button" class="rival-choice-btn" data-target-id="${c.id}">
            ${renderRivalFullSummary(state, c)}
          </button>
        `,
          )
          .join('')}
      </div>
    `;
  } else if (req.kind === 'vinted_choice') {
    bodyHtml = `
      <h3 style="margin:0 0 8px;">${escapeHtml(req.card.displayName)}</h3>
      ${renderCardContextBanner(req.card, texts)}
      <p style="font-size:12.5px; margin:10px 0;">Elige 1 carta para descartar y ganar <strong>+2 Dinero</strong>, o conserva tu mano para ganar <strong>+1 Dinero</strong>.</p>
      <div class="hand-grid" style="margin-bottom:14px;">
        ${req.cards
          .map((c) => renderPlayingCard(c, texts, { selectable: true, extraAttr: `data-pick-uid="${escapeHtml(c.uid)}"` }))
          .join('')}
      </div>
      <div class="action-buttons">
        <button type="button" class="btn" data-pick-uid="">No descartar (+1 Dinero)</button>
      </div>
    `;
  } else if (req.kind === 'gimbros_choice') {
    bodyHtml = `
      <h3 style="margin:0 0 8px;">${escapeHtml(req.card.displayName)}</h3>
      ${renderCardContextBanner(req.card, texts)}
      <p style="font-size:12.5px; margin:10px 0;">Elige con qué rival compartes +1 Salud Física o +1 Tiempo Libre (tú ganas además +1 Salud Mental):</p>
      <div style="display:flex; flex-direction:column; gap:10px;">
        ${req.rivals
          .map(
            (r) => `
          <div class="rival-choice-btn" style="cursor:default;">
            ${renderRivalFullSummary(state, r)}
            <div style="display:flex; gap:8px; margin-top:8px; padding-top:8px; border-top:1px solid var(--border); width:100%;">
              <button type="button" class="btn btn-primary btn-sm" data-gim="${r.id}::SF">+1 Salud Física (ambos)</button>
              <button type="button" class="btn btn-sm" data-gim="${r.id}::TL">+1 Tiempo Libre (ambos)</button>
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
    `;
  } else if (req.kind === 'event_crisis_card') {
    const evEntry = texts?.system_events?.[req.event.id];
    bodyHtml = `
      <h3 style="margin:0 0 8px;">${escapeHtml(req.event.name)}</h3>
      ${evEntry ? `<div class="event-box negative" style="margin-bottom:10px; font-size:12px;">${escapeHtml(evEntry.mechanic)}</div>` : ''}
      <p style="font-size:12.5px; margin:0 0 10px;">
        ${req.reason === 'crisis_pass' ? 'Elige 1 carta de tu mano para pasar al jugador de tu izquierda:' : 'No llegas al coste en recursos: conservas tus fichas y eliges 1 carta para descartar:'}
      </p>
      <div class="hand-grid">
        ${req.cards
          .map((c) => renderPlayingCard(c, texts, { selectable: true, extraAttr: `data-pick-uid="${escapeHtml(c.uid)}"` }))
          .join('')}
      </div>
    `;
  } else if (req.kind === 'overflow_resource') {
    mountOverflowModal(host, req, resolve);
    return;
  } else if (req.kind === 'board_crisis40') {
    mountCrisis40Modal(host, req, resolve);
    return;
  } else if (req.kind === 'turn_end_discard') {
    mountTurnEndDiscardModal(host, req, texts, resolve);
    return;
  } else if (req.kind === 'pension_reallocate') {
    mountPensionModal(host, state, req, resolve);
    return;
  }

  host.innerHTML = `
    <div class="play-modal-backdrop">
      <div class="play-modal ${urgent ? 'urgent' : ''}" role="dialog" aria-modal="true">
        ${bodyHtml}
      </div>
    </div>
  `;

  host.querySelectorAll<HTMLButtonElement>('[data-ack]').forEach((btn) => {
    btn.addEventListener('click', () => resolve(true as never));
  });
  const toggleMarketDream = host.querySelector<HTMLButtonElement>('#btn-market-toggle-dream');
  const marketDreamBody = host.querySelector<HTMLElement>('#market-dream-body');
  if (toggleMarketDream && marketDreamBody) {
    toggleMarketDream.addEventListener('click', () => {
      const hidden = marketDreamBody.style.display === 'none';
      marketDreamBody.style.display = hidden ? '' : 'none';
      toggleMarketDream.textContent = hidden ? 'Ocultar' : 'Mostrar';
    });
  }
  host.querySelectorAll<HTMLElement>('[data-pick-dream]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      resolve(el.dataset.pickDream! as never);
    });
  });
  host.querySelectorAll<HTMLElement>('.dream-card.selectable[data-dream-id]').forEach((el) => {
    el.addEventListener('click', () => {
      resolve(el.dataset.dreamId! as never);
    });
  });
  host.querySelectorAll<HTMLElement>('[data-pick-uid]').forEach((el) => {
    el.addEventListener('click', () => {
      const uid = el.dataset.pickUid!;
      resolve((uid === '' ? null : uid) as never);
    });
  });
  host.querySelectorAll<HTMLButtonElement>('[data-primo]').forEach((btn) => {
    btn.addEventListener('click', () => resolve((btn.dataset.primo === 'yes') as never));
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pact-resp]').forEach((btn) => {
    btn.addEventListener('click', () => resolve((btn.dataset.pactResp === 'yes') as never));
  });
  host.querySelectorAll<HTMLButtonElement>('[data-buy-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.buyIdx!;
      if (v === 'done') {
        resolve(null as never);
        return;
      }
      const marketIndex = Number(v);
      const optIdxStr = btn.dataset.buyOpt;
      if (req.kind === 'market_buy' && optIdxStr !== undefined) {
        const mOpt = req.options.find((o) => o.marketIndex === marketIndex);
        const chosen = mOpt?.legalCosts[Number(optIdxStr)];
        if (chosen) {
          resolve({
            marketIndex,
            chosenCost: chosen.cost,
            usedHippieSub: chosen.usedHippieSub,
          } as never);
          return;
        }
      }
      resolve(marketIndex as never);
    });
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pact-prop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.pactProp!;
      resolve((v === 'cancel' ? null : Number(v)) as never);
    });
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pun-betray]').forEach((btn) => {
    btn.addEventListener('click', () =>
      resolve({ mode: 'betray', pactUid: btn.dataset.punBetray! } as never),
    );
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pun-planb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [pactUid, vid] = btn.dataset.punPlanb!.split('::');
      resolve({ mode: 'plan_b', pactUid, victimId: Number(vid) } as never);
    });
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pun-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => resolve({ mode: 'cancel' } as never));
  });
  host.querySelectorAll<HTMLButtonElement>('[data-target-id]').forEach((btn) => {
    btn.addEventListener('click', () => resolve(Number(btn.dataset.targetId) as never));
  });
  host.querySelectorAll<HTMLButtonElement>('[data-gim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [pid, bonus] = btn.dataset.gim!.split('::');
      resolve({ partnerId: Number(pid), bonus: bonus as 'SF' | 'TL' } as never);
    });
  });
}

function mountOverflowModal(
  host: HTMLElement,
  req: Extract<DecisionRequest, { kind: 'overflow_resource' }>,
  resolve: ResolveDecisionFn,
): void {
  const chosen: NormalResourceKey[] = [];
  const render = () => {
    const rem = req.amount - chosen.length;
    host.innerHTML = `
      <div class="play-modal-backdrop">
        <div class="play-modal" role="dialog" aria-modal="true">
          <h3 style="margin:0 0 6px;">Desborde de Salud Física (tope 10)</h3>
          <p style="font-size:12.5px; margin:0 0 10px;">
            ${escapeHtml(req.contextLabel)}: elige <strong>${req.amount}</strong> ficha(s) de recurso normal (1:1). Restantes: <strong>${rem}</strong>.
          </p>
          <div class="action-buttons">
            ${(['D', 'TL', 'SM'] as NormalResourceKey[])
              .map(
                (k) =>
                  `<button type="button" class="btn btn-primary" data-ov="${k}">${svgResource(k, 13)} +1 ${RESOURCE_LABELS[k]}</button>`,
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
    host.querySelectorAll<HTMLButtonElement>('[data-ov]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chosen.push(btn.dataset.ov as NormalResourceKey);
        if (chosen.length >= req.amount) resolve(chosen as never);
        else render();
      });
    });
  };
  render();
}

function mountCrisis40Modal(
  host: HTMLElement,
  req: Extract<DecisionRequest, { kind: 'board_crisis40' }>,
  resolve: ResolveDecisionFn,
): void {
  const tempRes = { ...req.player.resources };
  const swaps: Array<{ from: NormalResourceKey; to: NormalResourceKey }> = [];
  let selectedFrom: NormalResourceKey | null = null;

  const render = () => {
    host.innerHTML = `
      <div class="play-modal-backdrop">
        <div class="play-modal" role="dialog" aria-modal="true">
          <h3 style="margin:0 0 6px;">Casilla #11: Crisis de los 40</h3>
          <p style="font-size:12.5px; margin:0 0 10px;">
            Cambia hasta <strong>${req.maxSwaps}</strong> recursos normales 1:1, o roba <strong>${req.altDraw} cartas</strong>.
          </p>
          <div style="margin-bottom:10px; display:flex; flex-wrap:wrap; gap:6px;">
            ${renderResourcePills(tempRes, 8)}
          </div>
          <div style="font-size:12px; margin-bottom:8px;">
            Cambios preparados (${swaps.length}/${req.maxSwaps}):
            <strong>${swaps.length > 0 ? swaps.map((s) => `${RESOURCE_LABELS[s.from]} -> ${RESOURCE_LABELS[s.to]}`).join(', ') : 'Ninguno'}</strong>
          </div>
          ${
            swaps.length < req.maxSwaps
              ? `<div style="margin-bottom:10px;">
                  <div style="font-size:11.5px; color:var(--text-muted); margin-bottom:6px;">
                    ${selectedFrom ? `Elegiste quitar 1 ${RESOURCE_LABELS[selectedFrom]}. Ahora elige qué recurso ganar:` : 'Paso 1: elige qué recurso quitar (-1):'}
                  </div>
                  <div class="action-buttons" style="margin-top:0;">
                    ${(['D', 'TL', 'SM'] as NormalResourceKey[])
                      .map((k) => {
                        if (!selectedFrom) {
                          return `<button type="button" class="btn btn-sm" data-c40-from="${k}" ${tempRes[k] <= 0 ? 'disabled' : ''}>Quitar 1 ${RESOURCE_LABELS[k]} (${tempRes[k]})</button>`;
                        }
                        if (k === selectedFrom) return '';
                        return `<button type="button" class="btn btn-primary btn-sm" data-c40-to="${k}">Ganar 1 ${RESOURCE_LABELS[k]}</button>`;
                      })
                      .join('')}
                    ${selectedFrom ? `<button type="button" class="btn btn-sm" data-c40-cancel-step="1">Atrás</button>` : ''}
                  </div>
                </div>`
              : ''
          }
          <div class="action-buttons">
            ${swaps.length > 0 ? `<button type="button" class="btn btn-primary" data-c40-confirm="1">Confirmar ${swaps.length} intercambio(s)</button>` : ''}
            <button type="button" class="btn ${swaps.length === 0 ? 'btn-primary' : ''}" data-c40-draw="1">Robar ${req.altDraw} cartas en su lugar</button>
          </div>
        </div>
      </div>
    `;
    host.querySelectorAll<HTMLButtonElement>('[data-c40-from]').forEach((b) => {
      b.addEventListener('click', () => {
        selectedFrom = b.dataset.c40From as NormalResourceKey;
        render();
      });
    });
    host.querySelectorAll<HTMLButtonElement>('[data-c40-to]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!selectedFrom) return;
        const to = b.dataset.c40To as NormalResourceKey;
        tempRes[selectedFrom] -= 1;
        tempRes[to] += 1;
        swaps.push({ from: selectedFrom, to });
        selectedFrom = null;
        render();
      });
    });
    host.querySelector('[data-c40-cancel-step]')?.addEventListener('click', () => {
      selectedFrom = null;
      render();
    });
    host.querySelector('[data-c40-confirm]')?.addEventListener('click', () => {
      resolve({ mode: 'swap', swaps } as never);
    });
    host.querySelector('[data-c40-draw]')?.addEventListener('click', () => {
      resolve({ mode: 'draw' } as never);
    });
  };
  render();
}

function mountTurnEndDiscardModal(
  host: HTMLElement,
  req: Extract<DecisionRequest, { kind: 'turn_end_discard' }>,
  texts: CardTextsData | null,
  resolve: ResolveDecisionFn,
): void {
  const selected = new Set<string>();
  const render = () => {
    host.innerHTML = `
      <div class="play-modal-backdrop">
        <div class="play-modal" role="dialog" aria-modal="true">
          <h3 style="margin:0 0 6px;">Límite de mano superado (${req.player.hand.length}/${req.handLimit})</h3>
          <p style="font-size:12.5px; margin:0 0 10px;">
            Selecciona <strong>${req.mustDiscard}</strong> carta(s) para descartar${req.canUseHuerto ? ' (o usa Huerto urbano con 1 carta para +1 Salud Física)' : ''}.
          </p>
          <div class="hand-grid" style="margin-bottom:14px;">
            ${req.player.hand
              .map((c) =>
                renderPlayingCard(c, texts, {
                  selectable: true,
                  selected: selected.has(c.uid),
                  extraAttr: `data-toggle-uid="${escapeHtml(c.uid)}"`,
                }),
              )
              .join('')}
          </div>
          <div class="action-buttons">
            <button type="button" class="btn btn-primary" data-confirm-discard="1" ${selected.size !== req.mustDiscard ? 'disabled' : ''}>
              Descartar ${selected.size}/${req.mustDiscard} seleccionada(s)
            </button>
            ${
              req.canUseHuerto
                ? `<button type="button" class="btn" data-use-huerto="1" ${selected.size !== 1 ? 'disabled' : ''}>Usar Huerto urbano (descartar 1 seleccionada -> +1 Salud Física)</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
    host.querySelectorAll<HTMLElement>('[data-toggle-uid]').forEach((el) => {
      el.addEventListener('click', () => {
        const uid = el.dataset.toggleUid!;
        if (selected.has(uid)) selected.delete(uid);
        else if (selected.size < req.mustDiscard) selected.add(uid);
        render();
      });
    });
    host.querySelector('[data-confirm-discard]')?.addEventListener('click', () => {
      resolve({ kind: 'discard', cardUids: [...selected] } as never);
    });
    host.querySelector('[data-use-huerto]')?.addEventListener('click', () => {
      const first = [...selected][0];
      if (first) resolve({ kind: 'huerto', cardUid: first } as never);
    });
  };
  render();
}

function mountPensionModal(
  host: HTMLElement,
  state: GameState,
  req: Extract<DecisionRequest, { kind: 'pension_reallocate' }>,
  resolve: ResolveDecisionFn,
): void {
  const cur: Resources = { ...req.initialResources };
  let movesUsed = 0;
  let fromKey: NormalResourceKey | null = null;

  const render = () => {
    const preview = evaluatePlayerScore(state, req.player, cur, state.pacts);
    host.innerHTML = `
      <div class="play-modal-backdrop">
        <div class="play-modal" role="dialog" aria-modal="true">
          <h3 style="margin:0 0 6px;">Jubilación (65 años) — Plan de pensiones privado</h3>
          <p style="font-size:12.5px; margin:0 0 10px;">
            Puedes mover hasta <strong>${req.maxMoves}</strong> ficha(s) entre Dinero, Tiempo Libre y Salud Mental antes de puntuar.
            Movimientos usados: <strong>${movesUsed}/${req.maxMoves}</strong>.
          </p>
          <div style="margin-bottom:10px; display:flex; flex-wrap:wrap; gap:6px;">
            ${renderResourcePills(cur, preview.sfThreshold)}
          </div>
          <div class="card" style="margin-bottom:12px; font-size:12.5px;">
            <strong>Vista previa de puntuación (${escapeHtml(req.player.dream.name)}):</strong>
            Recursos: <strong>${preview.resourcePoints}</strong> pts · Hitos: <strong>${preview.hitosPointsFinal + preview.hogarBonusPoints}</strong> pts ·
            Objetivo: <strong>${preview.objectiveMet ? `+${preview.objectiveBonusPoints}` : '0'}</strong> pts ·
            Penalización SF: <strong>-${preview.sfPenaltyFinal}</strong> ->
            <span class="badge badge-accent" style="font-size:13px;">TOTAL: ${preview.totalScore} pts</span>
          </div>
          ${
            movesUsed < req.maxMoves
              ? `<div style="margin-bottom:12px;">
                  <div style="font-size:12px; color:var(--text-muted); margin-bottom:6px;">
                    ${fromKey ? `Mover 1 ${RESOURCE_LABELS[fromKey]} hacia:` : 'Elige recurso de origen (-1):'}
                  </div>
                  <div class="action-buttons" style="margin-top:0;">
                    ${(['D', 'TL', 'SM'] as NormalResourceKey[])
                      .map((k) => {
                        if (!fromKey) {
                          return `<button type="button" class="btn btn-sm" data-pen-from="${k}" ${cur[k] <= 0 ? 'disabled' : ''}>-1 ${RESOURCE_LABELS[k]} (${cur[k]})</button>`;
                        }
                        if (k === fromKey) return '';
                        return `<button type="button" class="btn btn-primary btn-sm" data-pen-to="${k}">+1 ${RESOURCE_LABELS[k]}</button>`;
                      })
                      .join('')}
                    ${fromKey ? `<button type="button" class="btn btn-sm" data-pen-back="1">Atrás</button>` : ''}
                  </div>
                </div>`
              : ''
          }
          <div class="action-buttons">
            <button type="button" class="btn btn-primary" data-pen-confirm="1">Confirmar recursos finales (${preview.totalScore} pts)</button>
            ${movesUsed > 0 ? `<button type="button" class="btn" data-pen-reset="1">Reiniciar</button>` : ''}
          </div>
        </div>
      </div>
    `;
    host.querySelectorAll<HTMLButtonElement>('[data-pen-from]').forEach((b) => {
      b.addEventListener('click', () => {
        fromKey = b.dataset.penFrom as NormalResourceKey;
        render();
      });
    });
    host.querySelectorAll<HTMLButtonElement>('[data-pen-to]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!fromKey) return;
        const to = b.dataset.penTo as NormalResourceKey;
        cur[fromKey] -= 1;
        cur[to] += 1;
        movesUsed += 1;
        fromKey = null;
        render();
      });
    });
    host.querySelector('[data-pen-back]')?.addEventListener('click', () => {
      fromKey = null;
      render();
    });
    host.querySelector('[data-pen-reset]')?.addEventListener('click', () => {
      cur.D = req.initialResources.D;
      cur.TL = req.initialResources.TL;
      cur.SM = req.initialResources.SM;
      cur.SF = req.initialResources.SF;
      movesUsed = 0;
      fromKey = null;
      render();
    });
    host.querySelector('[data-pen-confirm]')?.addEventListener('click', () => {
      resolve({ ...cur } as never);
    });
  };
  render();
}
