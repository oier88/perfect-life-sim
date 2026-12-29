import type {
  CardIcon,
  CardInstance,
  GameState,
  PlayerState,
  SystemEventDef,
} from './types';
import type { AuditLogger } from './logger';
import { cloneResources } from './logger';
import { discardCardFromHand, gainResource, hasHitoPassive, recordCardStat } from './resources';
import type { OverflowChoiceFn } from './resources';

export interface ReactionContext {
  state: GameState;
  logger: AuditLogger;
  chooseOverflow: OverflowChoiceFn;
  /** Decide qué carta de Escudo (si alguna) juega el jugador ante una amenaza */
  chooseShieldForThreat: (
    state: GameState,
    defender: PlayerState,
    candidates: CardInstance[],
    threatLabel: string,
    isReboundable: boolean,
  ) => CardInstance | null;
  /** Decide si un jugador usa Primo lejano ante una ganancia de Economía >= 2D */
  choosePrimoLejano: (
    state: GameState,
    reactor: PlayerState,
    card: CardInstance,
    gainer: PlayerState,
    plannedD: number,
  ) => boolean;
}

export interface PerreriaResolution {
  cancelled: boolean;
  finalAttacker: PlayerState;
  finalTarget: PlayerState;
  reboundCount: number;
}

/**
 * Devuelve los Escudos legales en mano de `defender` contra una Perrería concreta.
 */
export function getLegalShieldsForPerreria(
  defender: PlayerState,
  card: CardInstance,
  isPunaladaPlanB = false,
): CardInstance[] {
  const icon = card.def.icon;
  const results: CardInstance[] = [];

  for (const hCard of defender.hand) {
    if (hCard.def.type !== 'escudo') continue;
    const code = hCard.def.effect_code;

    if (card.def.id === 'punalada_trapera') {
      if (code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
        results.push(hCard);
      }
      continue;
    }

    // No aplica si es Plan B de Puñalada (ya tratado arriba)
    if (isPunaladaPlanB) continue;

    if (code === 'react_cancel_icon' || code === 'react_cancel_icon_and_gain') {
      if (hCard.def.params?.icon === icon) {
        results.push(hCard);
      }
    } else if (code === 'react_rebound_perreria') {
      if (hCard.def.params?.icon === icon) {
        results.push(hCard);
      }
    } else if (code === 'react_cancel_icon_D_loss') {
      if (hCard.def.params?.icon === icon && perreriaCanCauseMoneyLoss(card)) {
        results.push(hCard);
      }
    } else if (code === 'react_cancel_icon_SF_or_TL') {
      if (hCard.def.params?.icon === icon && perreriaCanCauseSfOrTlLoss(card)) {
        results.push(hCard);
      }
    }
  }

  return results;
}

function perreriaCanCauseMoneyLoss(card: CardInstance): boolean {
  const code = card.def.effect_code;
  if (
    code === 'target_pay_2_D_then_SM_else_keep_and_lose_1_SF' ||
    code === 'steal_1_D_else_target_lose_1_SM' ||
    code === 'richest_rival_lose'
  ) {
    return true;
  }
  const params = card.def.params as Record<string, unknown> | undefined;
  if (!params) return false;
  if (typeof params.D === 'number' && params.D !== 0) return true;
  for (const val of Object.values(params)) {
    if (val && typeof val === 'object' && 'D' in (val as Record<string, unknown>)) {
      return true;
    }
  }
  return false;
}

function perreriaCanCauseSfOrTlLoss(card: CardInstance): boolean {
  const params = card.def.params as Record<string, unknown> | undefined;
  if (!params) return false;
  if (params.primary === 'TL' || params.primary === 'SF') return true;
  if (typeof params.TL === 'number' || typeof params.SF === 'number') return true;
  for (const val of Object.values(params)) {
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if ('TL' in obj || 'SF' in obj) return true;
    }
  }
  return false;
}

/**
 * Resuelve la pila de reacciones (Escudos y rebotes ilimitados) para una Perrería o Puñalada trapera.
 * Respeta:
 * - Inmunidad de Piso en propiedad frente a ataques de Vivienda.
 * - Rebotes ilimitados (la víctima actual pasa a ser atacante y viceversa hasta que alguien no reacciona o anula).
 * - Abogado picapleitos contra Plan B de Puñalada: solo anula el robo (Punto 5.1).
 */
export function resolvePerreriaReactionStack(
  ctx: ReactionContext,
  initialAttacker: PlayerState,
  initialTarget: PlayerState,
  card: CardInstance,
  isPunaladaPlanB = false,
): PerreriaResolution {
  let currentAttacker = initialAttacker;
  let currentTarget = initialTarget;
  let reboundCount = 0;
  // Límite de seguridad amplio para evitar bucles infinitos en JSONs personalizados
  const maxChain = 100;

  for (let depth = 0; depth < maxChain; depth++) {
    // Inmunidad pasiva por Piso en propiedad frente a Vivienda
    if (
      card.def.icon === 'vivienda' &&
      hasHitoPassive(currentTarget, 'immune_vivienda_all')
    ) {
      ctx.logger.log(
        ctx.state.round,
        ctx.state.currentAge,
        'reaction',
        currentTarget,
        'Inmunidad pasiva',
        `${currentTarget.label} ignora "${card.displayName}" gracias a Piso en propiedad.`,
      );
      return {
        cancelled: true,
        finalAttacker: currentAttacker,
        finalTarget: currentTarget,
        reboundCount,
      };
    }

    const legalShields = getLegalShieldsForPerreria(currentTarget, card, isPunaladaPlanB);
    if (legalShields.length === 0) {
      return {
        cancelled: false,
        finalAttacker: currentAttacker,
        finalTarget: currentTarget,
        reboundCount,
      };
    }

    const chosen = ctx.chooseShieldForThreat(
      ctx.state,
      currentTarget,
      legalShields,
      card.displayName,
      true,
    );
    if (!chosen) {
      return {
        cancelled: false,
        finalAttacker: currentAttacker,
        finalTarget: currentTarget,
        reboundCount,
      };
    }

    // Jugar el Escudo desde la mano
    discardCardFromHand(ctx.state, currentTarget, chosen.uid);
    recordCardStat(ctx.state, chosen.defId, 'played');
    ctx.state.metrics.shieldsPlayed += 1;

    const shieldCode = chosen.def.effect_code;

    // Caso 1: Abogado picapleitos contra Puñalada trapera
    if (shieldCode === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
      if (isPunaladaPlanB) {
        ctx.logger.log(
          ctx.state.round,
          ctx.state.currentAge,
          'reaction',
          currentTarget,
          'Escudo (Anulación)',
          `${currentTarget.label} juega "${chosen.displayName}" y anula el Plan B de Puñalada trapera de ${currentAttacker.label}.`,
        );
        return {
          cancelled: true,
          finalAttacker: currentAttacker,
          finalTarget: currentTarget,
          reboundCount,
        };
      }
      // Rebote de Puñalada trapera sobre el mismo pacto compartido
      reboundCount += 1;
      ctx.state.metrics.reboundsTriggered += 1;
      if (ctx.state.metrics.deepTelemetry && reboundCount > ctx.state.metrics.deepTelemetry.maxReboundChainAbogado) {
        ctx.state.metrics.deepTelemetry.maxReboundChainAbogado = reboundCount;
      }
      ctx.logger.log(
        ctx.state.round,
        ctx.state.currentAge,
        'reaction',
        currentTarget,
        'Rebote (Abogado)',
        `${currentTarget.label} juega "${chosen.displayName}" y devuelve la Puñalada trapera a ${currentAttacker.label} (rebote #${reboundCount}).`,
      );
      const nextTarget = currentAttacker;
      currentAttacker = currentTarget;
      currentTarget = nextTarget;
      continue;
    }

    // Caso 2: Rebote estándar de Perrería
    if (shieldCode === 'react_rebound_perreria') {
      reboundCount += 1;
      ctx.state.metrics.reboundsTriggered += 1;
      if (ctx.state.metrics.deepTelemetry && reboundCount > ctx.state.metrics.deepTelemetry.maxReboundChainPerreria) {
        ctx.state.metrics.deepTelemetry.maxReboundChainPerreria = reboundCount;
      }
      ctx.logger.log(
        ctx.state.round,
        ctx.state.currentAge,
        'reaction',
        currentTarget,
        'Rebote (Escudo)',
        `${currentTarget.label} juega "${chosen.displayName}" y rebota "${card.displayName}" hacia ${currentAttacker.label} (rebote #${reboundCount}).`,
      );
      const nextTarget = currentAttacker;
      currentAttacker = currentTarget;
      currentTarget = nextTarget;
      continue;
    }

    // Caso 3: Anulación (con posible ganancia extra: Seguro hogar, Seguro cancelación, Poner límites sanos)
    const before = cloneResources(currentTarget.resources);
    if (shieldCode === 'react_cancel_icon_and_gain' && chosen.def.params?.gain) {
      const gainMap = chosen.def.params.gain as Record<string, number>;
      for (const [k, v] of Object.entries(gainMap)) {
        if (v > 0) {
          gainResource(ctx.state, currentTarget, k as 'D' | 'TL' | 'SM' | 'SF', v, {
            chooseOverflow: ctx.chooseOverflow,
          });
        }
      }
    }
    const changes = ctx.logger.snapshotSingle(currentTarget, before);
    ctx.logger.log(
      ctx.state.round,
      ctx.state.currentAge,
      'reaction',
      currentTarget,
      'Escudo (Anulación)',
      `${currentTarget.label} juega "${chosen.displayName}" y anula "${card.displayName}" de ${currentAttacker.label}.`,
      changes,
    );
    return {
      cancelled: true,
      finalAttacker: currentAttacker,
      finalTarget: currentTarget,
      reboundCount,
    };
  }

  return {
    cancelled: false,
    finalAttacker: currentAttacker,
    finalTarget: currentTarget,
    reboundCount,
  };
}

/**
 * Comprueba si un jugador tiene y decide usar un Escudo (o Plan B de Abogado en Fase 1)
 * para ignorar el Evento del Sistema actual.
 */
export function offerEventShieldReaction(
  ctx: ReactionContext,
  player: PlayerState,
  event: SystemEventDef,
): boolean {
  if (player.roundFlags.ignoresCurrentEvent) return true;
  if (!event.negative) return false;

  const candidates = getLegalShieldsForEvent(player, event);
  if (candidates.length === 0) return false;

  const chosen = ctx.chooseShieldForThreat(
    ctx.state,
    player,
    candidates,
    `Evento: ${event.name}`,
    false,
  );
  if (!chosen) return false;

  discardCardFromHand(ctx.state, player, chosen.uid);
  recordCardStat(ctx.state, chosen.defId, 'played');
  ctx.state.metrics.shieldsPlayed += 1;
  player.roundFlags.ignoresCurrentEvent = true;

  const before = cloneResources(player.resources);
  const code = chosen.def.effect_code;

  if (code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
    gainResource(ctx.state, player, 'D', 1, { chooseOverflow: ctx.chooseOverflow });
    const changes = ctx.logger.snapshotSingle(player, before);
    ctx.logger.log(
      ctx.state.round,
      ctx.state.currentAge,
      'reaction',
      player,
      'Abogado Plan B (Fase 1)',
      `${player.label} juega "${chosen.displayName}" al revelarse "${event.name}": ignora el evento toda la ronda y gana +1 D.`,
      changes,
    );
    return true;
  }

  if (code === 'react_cancel_icon_and_gain' && chosen.def.params?.gain) {
    const gainMap = chosen.def.params.gain as Record<string, number>;
    for (const [k, v] of Object.entries(gainMap)) {
      if (v > 0) {
        gainResource(ctx.state, player, k as 'D' | 'TL' | 'SM' | 'SF', v, {
          chooseOverflow: ctx.chooseOverflow,
        });
      }
    }
  }

  const changes = ctx.logger.snapshotSingle(player, before);
  ctx.logger.log(
    ctx.state.round,
    ctx.state.currentAge,
    'reaction',
    player,
    'Escudo contra Evento',
    `${player.label} juega "${chosen.displayName}" y anula el efecto de "${event.name}" sobre sí mismo.`,
    changes,
  );
  return true;
}

export function getLegalShieldsForEvent(
  player: PlayerState,
  event: SystemEventDef,
): CardInstance[] {
  const icon: CardIcon = event.icon;
  const results: CardInstance[] = [];

  for (const hCard of player.hand) {
    if (hCard.def.type !== 'escudo') continue;
    const code = hCard.def.effect_code;

    // Punto 5.2: Abogado picapleitos Plan B puede jugarse en Fase 1 al revelarse cualquier Evento del Sistema
    if (code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
      results.push(hCard);
      continue;
    }

    if (code === 'react_cancel_icon' || code === 'react_cancel_icon_and_gain') {
      if (hCard.def.params?.icon === icon) {
        results.push(hCard);
      }
    } else if (code === 'react_cancel_icon_D_loss') {
      if (
        hCard.def.params?.icon === icon &&
        (event.effect_code === 'money_costs_plus_1_round' ||
          event.effect_code === 'richest_pay_D')
      ) {
        results.push(hCard);
      }
    } else if (code === 'react_cancel_icon_SF_or_TL') {
      if (
        hCard.def.params?.icon === icon &&
        event.effect_code === 'all_pay_or_lose_SF'
      ) {
        results.push(hCard);
      }
    }
  }

  return results;
}

/**
 * Reacción de Primo lejano cuando un jugador va a ganar >= min_gain Dinero con una carta de Economía.
 * Devuelve el Dinero restante que finalmente recibe el jugador activo.
 */
export function resolvePrimoLejanoReactions(
  ctx: ReactionContext,
  gainer: PlayerState,
  card: CardInstance,
  plannedD: number,
): number {
  if (card.def.icon !== 'economia' || plannedD < 2) return plannedD;

  let remainingD = plannedD;
  const n = ctx.state.players.length;
  const startIdx = ctx.state.players.findIndex((p) => p.id === gainer.id);

  // Recorre rivales en sentido horario
  for (let offset = 1; offset < n; offset++) {
    if (remainingD < 2) break;
    const rival = ctx.state.players[(startIdx + offset) % n];
    const primoCards = rival.hand.filter(
      (c) => c.def.type === 'escudo' && c.def.effect_code === 'react_skim_economy_gain',
    );
    for (const primo of primoCards) {
      const minGain = Number(primo.def.params?.min_gain ?? 2);
      if (remainingD < minGain) break;
      if (!ctx.choosePrimoLejano(ctx.state, rival, primo, gainer, remainingD)) {
        break;
      }
      const skim =
        remainingD >= 3
          ? Number(primo.def.params?.skim_3_plus ?? 2)
          : Number(primo.def.params?.skim_2 ?? 1);
      const actualSkim = Math.min(skim, remainingD);

      discardCardFromHand(ctx.state, rival, primo.uid);
      recordCardStat(ctx.state, primo.defId, 'played');
      ctx.state.metrics.shieldsPlayed += 1;

      const before = cloneResources(rival.resources);
      gainResource(ctx.state, rival, 'D', actualSkim, {
        chooseOverflow: ctx.chooseOverflow,
      });
      remainingD -= actualSkim;

      ctx.logger.log(
        ctx.state.round,
        ctx.state.currentAge,
        'reaction',
        rival,
        'Reacción (Primo lejano)',
        `${rival.label} juega "${primo.displayName}" ante "${card.displayName}" de ${gainer.label}: se queda con ${actualSkim} D (a ${gainer.label} le quedan ${remainingD} D).`,
        ctx.logger.snapshotSingle(rival, before),
      );
    }
  }

  return remainingD;
}
