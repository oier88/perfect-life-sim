import type {
  BoardSpaceDef,
  CardInstance,
  CharacterDef,
  GameData,
  GameState,
  HitoDef,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerState,
  ResourceKey,
  SecretDreamDef,
} from './types';
import {
  canAfford,
  canBuyMoreHitos,
  canUseAmigoRata,
  filterValidPaymentOptions,
  getHandLimit,
  getHitoPassiveValue,
  getMaxHitosPerPlayer,
  hasHitoPassive,
  isInflationActiveForPlayer,
  isSfHealingBlocked,
  NORMAL_RESOURCES,
} from './resources';
import { getPlayerSfThreshold } from './scoring';

export type ResourceWeights = Record<ResourceKey, number>;

export interface ComputedHitoCost {
  affordable: boolean;
  cost: Record<NormalResourceKey, number>;
  usedHippieSub?: NormalResourceKey;
  discountsApplied: number;
}

export type TurnCardAction =
  | { kind: 'play_single'; card: CardInstance; score: number }
  | { kind: 'play_combo'; cards: CardInstance[]; score: number }
  | { kind: 'discard_draw'; cards: CardInstance[]; score: number }
  | { kind: 'pass'; score: number };

/**
 * Calcula cuántas pérdidas de envejecimiento quedan desde la ronda actual hasta los 65 años.
 */
export function countRemainingAgingHits(state: GameState): number {
  let count = 0;
  for (const r of state.data.config.aging_rounds) {
    if (typeof r === 'number' && r > state.round) count += 1;
    if (r === 'end_8' && !state.isEndgame) count += 1;
  }
  return count;
}

export function isZeroPactsDream(code: string): boolean {
  return code === 'zero_active_pacts' || code === 'zero_active_pacts_and_min_hitos';
}

export function getRequiredHitosForDream(dream: PlayerState['dream']): number {
  const obj = dream.objective;
  switch (obj.code) {
    case 'min_hitos':
      return obj.count ?? obj.min_hitos ?? 2;
    case 'min_hitos_tiered': {
      const tiers = obj.tiers ?? [];
      return tiers.reduce((max, t) => Math.max(max, t.count), 0);
    }
    case 'TL_minus_D_gte_2_and_min_1_hito':
    case 'min_SF_8_and_min_1_hito':
      return 1;
    case 'TL_minus_D_gte_2_and_min_hitos':
    case 'zero_active_pacts_and_min_hitos':
      return obj.min_hitos ?? obj.count ?? 2;
    default:
      return 0;
  }
}

/**
 * Vector de valoración heurística racional para cada recurso según:
 * - Multiplicadores del Sueño Secreto (dinámicos desde JSON, incluyendo lowest_normal y SF)
 * - Progreso hacia el objetivo secreto (v1.0 y v1.1)
 * - Protección de Salud Física si baja de 7 (o umbral proyectado)
 * - Personaje y ronda actual
 */
export function getResourceWeights(state: GameState, player: PlayerState): ResourceWeights {
  const mult = player.dream.multipliers;
  const obj = player.dream.objective;
  const roundsLeft = Math.max(1, state.data.meta.rounds - state.round + 1);
  const lateFactor = state.round >= 5 ? 1.25 : 1.0;

  let wD = mult.D ?? 1.0;
  let wTL = mult.TL ?? 1.0;
  let wSM = mult.SM ?? 1.0;
  let wSF = mult.SF ?? 1.0;

  // El Equilibrista: escala dinámicamente según el multiplicador lowest_normal del JSON (ej. x2 en v1.0, x3 en v1.1)
  if (typeof mult.lowest_normal === 'number') {
    const minVal = Math.min(player.resources.D, player.resources.TL, player.resources.SM);
    const boost = Math.max(0.9, (mult.lowest_normal - 1) * 0.95);
    if (player.resources.D === minVal) wD += boost;
    if (player.resources.TL === minVal) wTL += boost;
    if (player.resources.SM === minVal) wSM += boost;
  }

  // Objetivos de mínimos de recursos (Millonario, Nómada, Bohemio, Equilibrista)
  // Escala con bonus_pts para reflejar subidas de bonus en v1.1 (ej. +6 pts en híbridos)
  if (obj.code === 'min_resources' && obj.req) {
    const bonusScale = Math.max(0.5, player.dream.bonus_pts / 4);
    if (obj.req.D && player.resources.D < obj.req.D) wD += 0.65 * bonusScale * lateFactor;
    if (obj.req.TL && player.resources.TL < obj.req.TL) wTL += 0.65 * bonusScale * lateFactor;
    if (obj.req.SM && player.resources.SM < obj.req.SM) wSM += 0.65 * bonusScale * lateFactor;
  }

  // Que me quiten lo bailao (v1.0 y v1.1): TL - D >= 2
  if (
    obj.code === 'TL_minus_D_gte_2_and_min_1_hito' ||
    obj.code === 'TL_minus_D_gte_2_and_min_hitos'
  ) {
    if (player.resources.TL - player.resources.D < 2) {
      wTL += 0.55 * lateFactor;
      wD = Math.max(0.65, wD - 0.15);
    }
  }

  // La Perroflauta aprovecha robar 2 cartas cuando D <= max_D (1 en v1.0-v1.2, 0 en v1.3.1) en rondas tempranas
  if (
    player.character.advantage.code === 'draw_2_if_low_D' &&
    state.round <= 5 &&
    player.resources.D <= Number(player.character.advantage.max_D ?? 1) &&
    (mult.D ?? 1) === 1
  ) {
    wD *= 0.85;
  }

  // Protección de Salud Física:
  // Prioridad alta si SF < 7 o si la SF proyectada tras envejecimientos queda por debajo del objetivo
  const baseThreshold = getPlayerSfThreshold(state, player);
  let targetSf = baseThreshold;
  if (obj.code === 'exact_SF') targetSf = obj.value ?? 10;
  else if (obj.code === 'min_SF') targetSf = Math.max(targetSf, obj.value ?? 9);
  else if (obj.code === 'min_SF_8_and_min_1_hito') targetSf = Math.max(targetSf, 8);

  const agingHitsLeft = countRemainingAgingHits(state);
  const expectedAgingLoss =
    player.character.advantage.code === 'aging_save_1d6'
      ? agingHitsLeft * 0.67
      : agingHitsLeft;
  const projectedSf = player.resources.SF - expectedAgingLoss;

  if (isSfHealingBlocked(state, player)) {
    if (player.resources.SF >= state.data.config.sf_cap) {
      wSF = Math.max(wD, wTL, wSM);
    } else {
      wSF = Math.max(wSF, player.resources.SF < baseThreshold ? 2.2 : 1.1);
    }
  } else if (player.resources.SF < baseThreshold) {
    wSF = Math.max(wSF, 2.35);
  } else if (projectedSf < targetSf) {
    const gap = targetSf - projectedSf;
    wSF = Math.max(wSF, Math.max(1.45, mult.SF ?? 1.0) + Math.min(1.2, gap * 0.35));
  } else if (player.resources.SF >= state.data.config.sf_cap) {
    // Desborde 1:1 al mejor recurso normal
    wSF = Math.max(wD, wTL, wSM);
  } else {
    wSF = Math.max(wSF, 1.15);
  }

  // Si necesita comprar hitos y aún hay rondas, el Dinero tiene liquidez extra
  const reqHitos = getRequiredHitosForDream(player.dream);
  if (
    roundsLeft >= 3 &&
    ((reqHitos > 0 && player.hitos.length < reqHitos) ||
      obj.code === 'min_hogar_hitos' ||
      obj.code === 'min_hogar_hitos_tiered')
  ) {
    wD += 0.15;
  }

  return { D: wD, TL: wTL, SM: wSM, SF: wSF };
}

export function scoreResourceDelta(
  state: GameState,
  player: PlayerState,
  delta: PartialResources,
  weights?: ResourceWeights,
): number {
  const w = weights ?? getResourceWeights(state, player);
  let total = 0;
  for (const key of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    const val = delta[key] ?? 0;
    if (val === 0) continue;
    if (val > 0) {
      if (key === 'SF' && isSfHealingBlocked(state, player) && player.resources.SF < state.data.config.sf_cap) continue;
      if (key === 'SF') {
        const room = Math.max(0, state.data.config.sf_cap - player.resources.SF);
        const direct = Math.min(room, val);
        const overflow = val - direct;
        const bestNormal = Math.max(w.D, w.TL, w.SM);
        total += direct * w.SF + overflow * bestNormal;
      } else {
        total += val * w[key];
      }
    } else {
      const actualLoss = Math.min(player.resources[key], Math.abs(val));
      total -= actualLoss * w[key];
    }
  }
  return total;
}

export function chooseOverflowResources(
  state: GameState,
  player: PlayerState,
  amount: number,
): NormalResourceKey[] {
  const chosen: NormalResourceKey[] = [];
  const tempRes = { ...player.resources };
  const tempPlayer = { ...player, resources: tempRes };
  for (let i = 0; i < amount; i++) {
    const w = getResourceWeights(state, tempPlayer);
    let best: NormalResourceKey = 'D';
    if (w.TL > w[best]) best = 'TL';
    if (w.SM > w[best]) best = 'SM';
    chosen.push(best);
    tempRes[best] += 1;
  }
  return chosen;
}

export function isHitoBannedForPlayer(player: PlayerState, hito: HitoDef): boolean {
  if (
    player.character.weakness.code === 'banned_hitos' &&
    Array.isArray(player.character.weakness.ids)
  ) {
    return (player.character.weakness.ids as string[]).includes(hito.id);
  }
  return false;
}

/**
 * Calcula el coste óptimo efectivo de un Hito para `player`, aplicando:
 * - Inflación galopante (+1 D en todos los Hitos, Punto 8)
 * - Debilidad de El Montañero (+1 D en Hitos Nivel 2 con coste de D)
 * - Descuentos (El Tradicional en [Hogar], Black Friday, caída exacta en Casilla 1)
 * - Sustitución de La Hippie (hasta 1 D por 1 TL o 1 SM)
 */
export function computeEffectiveHitoCost(
  state: GameState,
  player: PlayerState,
  hito: HitoDef,
  exactMarketDiscount = false,
): ComputedHitoCost {
  if (!canBuyMoreHitos(state, player) || isHitoBannedForPlayer(player, hito)) {
    return { affordable: false, cost: { D: 0, TL: 0, SM: 0 }, discountsApplied: 0 };
  }

  const baseCost: Record<NormalResourceKey, number> = {
    D: hito.cost.D ?? 0,
    TL: hito.cost.TL ?? 0,
    SM: hito.cost.SM ?? 0,
  };

  // Sobrecoste de El Montañero: Hitos Nivel 2 que requieran Dinero cuestan +1 D extra
  if (
    player.character.weakness.code === 'lvl2_money_hito_surcharge' &&
    hito.level === 2 &&
    (hito.cost.D ?? 0) > 0
  ) {
    baseCost.D += Number(player.character.weakness.extra_D ?? 1);
  }

  // Inflación galopante: todas las compras de Hitos cuestan +1 D extra (salvo inmunidad por Hipoteca a tipo fijo o Escudo)
  if (isInflationActiveForPlayer(state, player)) {
    baseCost.D += 1;
  }

  // Contar descuentos aplicables (-1 recurso a elección cada uno, acumulables con mínimo 0)
  let discounts = 0;
  if (
    player.character.advantage.code === 'hogar_discount' &&
    hito.tags.includes('hogar')
  ) {
    discounts += Number(player.character.advantage.value ?? 1);
  }
  if (hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')) {
    discounts += getHitoPassiveValue(player, 'immune_inflacion_and_hito_discount_any', 'value') || 1;
  }
  if (
    state.activeEvent?.effect_code === 'hitos_discount_1_round' &&
    !player.roundFlags.ignoresCurrentEvent
  ) {
    discounts += 1;
  }
  if (exactMarketDiscount) {
    discounts += Number(state.data.board[0]?.params?.exact_discount ?? 1);
  }

  const weights = getResourceWeights(state, player);
  const canHippieSub = player.character.advantage.code === 'hito_substitute_1_D';

  // Probar todas las combinaciones de reparto de descuentos (+ sustitución Hippie opcional)
  // Como discounts <= 3, el espacio de búsqueda es diminuto y exacto.
  let best: ComputedHitoCost | null = null;
  let bestWeightedCost = Infinity;

  function tryCandidate(c: Record<NormalResourceKey, number>, hippieSub?: NormalResourceKey): void {
    if (!canAfford(player, c)) return;
    const wc = c.D * weights.D + c.TL * weights.TL + c.SM * weights.SM;
    if (wc < bestWeightedCost) {
      bestWeightedCost = wc;
      best = {
        affordable: true,
        cost: { ...c },
        usedHippieSub: hippieSub,
        discountsApplied: discounts,
      };
    }
  }

  function applyDiscounts(c: Record<NormalResourceKey, number>, rem: number): void {
    if (rem <= 0 || (c.D === 0 && c.TL === 0 && c.SM === 0)) {
      tryCandidate(c);
      if (canHippieSub && c.D > 0) {
        const subOptions = (player.character.advantage.with as NormalResourceKey[]) ?? ['TL', 'SM'];
        for (const sub of subOptions) {
          const alt = { ...c, D: c.D - 1, [sub]: c[sub] + 1 };
          tryCandidate(alt, sub);
        }
      }
      return;
    }
    for (const key of NORMAL_RESOURCES) {
      if (c[key] > 0) {
        const next = { ...c, [key]: c[key] - 1 };
        applyDiscounts(next, rem - 1);
      }
    }
  }

  applyDiscounts(baseCost, discounts);

  return best ?? { affordable: false, cost: baseCost, discountsApplied: discounts };
}

/**
 * Evalúa la conveniencia de comprar un Hito concreto para un bot.
 */
export function evaluateHitoValue(
  state: GameState,
  player: PlayerState,
  hito: HitoDef,
  computed: ComputedHitoCost,
): number {
  if (!computed.affordable) return -Infinity;

  const w = getResourceWeights(state, player);
  const roundsLeft = Math.max(0, state.data.meta.rounds - state.round);
  const mult = player.dream.multipliers;
  const obj = player.dream.objective;

  // Puntos directos del Hito
  let benefit = hito.pts * (mult.hitos_pts ?? 1);
  if (hito.tags.includes('hogar')) {
    benefit += mult.hogar_bonus_each ?? 0;
  }

  // Sinergia con objetivos secretos (v1.0 y v1.1: El Rentista, Coleccionista, Que me quiten lo bailao, Alma Libre, Paz Interior, Señor/a de su Casa)
  const currentHitos = player.hitos.length;
  const currentHogar = player.hitos.filter((h) => h.tags.includes('hogar')).length;
  const reqHitos = getRequiredHitosForDream(player.dream);

  if (obj.code === 'min_hitos_tiered' && obj.tiers && obj.tiers.length > 0) {
    const sorted = [...obj.tiers].sort((a, b) => a.count - b.count);
    let currentPts = 0;
    for (const t of sorted) {
      if (currentHitos >= t.count && t.pts > currentPts) currentPts = t.pts;
    }
    const nextTier = sorted.find((t) => t.count > currentHitos);
    const topTier = sorted[sorted.length - 1];
    if (nextTier) {
      const toNext = (nextTier.pts - currentPts) / (nextTier.count - currentHitos);
      const toTop =
        topTier.count > currentHitos
          ? (topTier.pts - currentPts) / (topTier.count - currentHitos)
          : toNext;
      benefit += Math.max(1.4, toNext, toTop);
    }
  } else if (reqHitos > 0 && currentHitos < reqHitos) {
    const remainingNeeded = reqHitos - currentHitos;
    // Impulso proporcional al bonus del sueño para que los bots persigan los Hitos requeridos
    benefit += Math.max(1.4, player.dream.bonus_pts / remainingNeeded);
  } else if (
    obj.code === 'min_hogar_hitos_tiered' &&
    hito.tags.includes('hogar') &&
    obj.tiers &&
    obj.tiers.length > 0
  ) {
    const sorted = [...obj.tiers].sort((a, b) => a.count - b.count);
    let currentPts = 0;
    for (const t of sorted) {
      if (currentHogar >= t.count && t.pts > currentPts) currentPts = t.pts;
    }
    const nextTier = sorted.find((t) => t.count > currentHogar);
    const topTier = sorted[sorted.length - 1];
    if (nextTier) {
      const toNext = (nextTier.pts - currentPts) / (nextTier.count - currentHogar);
      const toTop =
        topTier.count > currentHogar
          ? (topTier.pts - currentPts) / (topTier.count - currentHogar)
          : toNext;
      benefit += Math.max(1.4, toNext, toTop);
    }
  } else if (obj.code === 'min_hogar_hitos' && hito.tags.includes('hogar') && currentHogar < (obj.count ?? 2)) {
    benefit += player.dream.bonus_pts / Math.max(1, (obj.count ?? 2) - currentHogar);
  }

  // El Tradicional evita -2 SM en Ronda 5 si consigue 1 Hito [Hogar] antes de Ronda 5
  if (
    player.character.weakness.code === 'no_hogar_at_round_5' &&
    state.round < 5 &&
    currentHogar === 0 &&
    hito.tags.includes('hogar')
  ) {
    benefit += 2 * w.SM;
  }

  // La Influencer gana +2 D la primera compra de la ronda
  if (
    player.character.advantage.code === 'on_buy_hito_gain' &&
    !player.roundFlags.influencerBonusUsedThisRound
  ) {
    benefit += 2 * w.D;
  }

  // Vecino que te recoge los paquetes: +1 carta en la primera compra de Hito posterior de la ronda
  if (
    hasHitoPassive(player, 'on_buy_hito_draw') &&
    !player.roundFlags.vecinoPaquetesUsedThisRound
  ) {
    benefit += roundsLeft >= 2 ? 1.1 : 0.35;
  }

  // Efecto on_buy (respetando no_overflow en Gimnasio al que sí vas)
  if (hito.on_buy) {
    const { draw, no_overflow, ...resGain } = hito.on_buy;
    if (no_overflow && (resGain.SF ?? 0) > 0 && player.resources.SF >= state.data.config.sf_cap) {
      const withoutSf = { ...resGain, SF: 0 };
      benefit += scoreResourceDelta(state, player, withoutSf, w);
    } else {
      benefit += scoreResourceDelta(state, player, resGain, w);
    }
    if (draw) benefit += draw * (roundsLeft >= 2 ? 1.1 : 0.4);
  }

  // Valor heurístico de la pasiva según rondas restantes y huecos de Hitos restantes
  const remainingHitoSlotsAfter = Math.max(0, getMaxHitosPerPlayer(state) - currentHitos - 1);
  switch (hito.passive.code) {
    case 'sf_threshold':
      benefit += player.resources.SF <= state.data.config.sf_retirement_threshold + 1 ? 1.5 : 0.7;
      break;
    case 'discard_1_for_1_SF_if_lt_10':
      benefit +=
        (player.resources.SF < state.data.config.sf_retirement_threshold + 1 ||
        obj.code === 'exact_SF' ||
        obj.code === 'min_SF'
          ? 0.55
          : 0.25) * roundsLeft;
      break;
    case 'reroll_1_die_per_turn':
    case 'movement_mod_plus_minus_1_per_turn':
      benefit += 0.35 * roundsLeft;
      break;
    case 'hand_limit_mod':
    case 'discard_draw_ratio_1_to_1':
      benefit += 0.25 * roundsLeft;
      break;
    case 'on_play_relaciones_gain_SM':
      benefit += 0.35 * w.SM * roundsLeft;
      break;
    case 'on_play_vivienda_gain_TL':
      benefit += 0.35 * w.TL * roundsLeft;
      break;
    case 'on_play_contratos_gain_D':
      benefit += (isZeroPactsDream(obj.code) ? 0.14 : 0.35) * w.D * roundsLeft;
      break;
    case 'on_buy_hito_draw':
      benefit += Math.min(2, remainingHitoSlotsAfter) * (roundsLeft >= 2 ? 0.9 : 0.25);
      break;
    case 'immune_inflacion_and_hito_discount_any':
      benefit +=
        0.25 * w.D * roundsLeft +
        Math.min(2, remainingHitoSlotsAfter) * Math.max(w.D, w.TL, w.SM) * 0.75;
      break;
    case 'on_aging_round_gain_D':
      benefit += countRemainingAgingHits(state) * w.D;
      break;
    case 'free_board_sf_cost':
      benefit += (0.28 * w.SF + 0.15) * roundsLeft;
      break;
    case 'immune_hacienda_and_gain_D':
      benefit += (0.3 * w.D + 0.18) * roundsLeft;
      break;
    case 'on_ocio_combo_gain_TL':
      benefit += 0.32 * w.TL * roundsLeft;
      break;
    case 'immune_event_D_loss':
      benefit += 0.28 * w.D * roundsLeft;
      break;
    case 'immune_event_SM_loss':
    case 'immune_perreria_SM_loss':
      benefit += 0.28 * w.SM * roundsLeft;
      break;
    case 'immune_event_TL_loss':
      benefit += 0.25 * w.TL * roundsLeft;
      break;
    case 'immune_vivienda_all':
      benefit += 0.35 * roundsLeft;
      break;
    case 'combo_draw_upgrade':
      benefit += 0.45 * roundsLeft;
      break;
    case 'endgame_reallocate_normal':
      benefit += 1.6;
      break;
    case 'on_economy_combo_gain_D':
      benefit += 0.3 * w.D * roundsLeft;
      break;
    case 'sf_penalty_reduction':
      benefit += player.resources.SF <= state.data.config.sf_retirement_threshold ? 1.2 : 0.4;
      break;
    default:
      break;
  }

  const costValue =
    computed.cost.D * w.D + computed.cost.TL * w.TL + computed.cost.SM * w.SM;

  // Penalizar si el pago nos deja por debajo de un requisito de recursos en Ronda 8
  let reqPenalty = 0;
  if (state.round >= 7 && obj.code === 'min_resources' && obj.req) {
    for (const k of NORMAL_RESOURCES) {
      const reqVal = obj.req[k] ?? 0;
      if (reqVal > 0 && player.resources[k] >= reqVal && player.resources[k] - computed.cost[k] < reqVal) {
        reqPenalty += 2.2;
      }
    }
  }

  return benefit - costValue - reqPenalty;
}

/**
 * Estima el valor de caer en una casilla concreta (usado para Coche familiar +/- 1 y Hacer la 13-14).
 */
export function estimateBoardSpaceValue(
  state: GameState,
  player: PlayerState,
  space: BoardSpaceDef,
  isExactMarket = false,
): number {
  const w = getResourceWeights(state, player);

  if (space.type === 'corner') {
    if (space.effect_code === 'market') {
      let bestHitoVal = 0;
      for (const h of state.hitosMarket) {
        const c = computeEffectiveHitoCost(state, player, h, isExactMarket);
        if (c.affordable) {
          bestHitoVal = Math.max(bestHitoVal, evaluateHitoValue(state, player, h, c));
        }
      }
      return bestHitoVal > 0 ? bestHitoVal + 0.8 : 0.2;
    }
    if (space.effect_code === 'tax_hacienda') {
      return hasHitoPassive(player, 'immune_hacienda_and_gain_D') ? w.D : -1.4;
    }
    if (space.effect_code === 'crisis_40') {
      return 1.8;
    }
    if (space.effect_code === 'loteria') {
      return Math.max(w.SM, 0.4 * w.D);
    }
  }

  if (space.type === 'exchange') {
    const rawPay = (space.params.pay as PartialResources) ?? {};
    const pay: PartialResources =
      (rawPay.SF ?? 0) > 0 && hasHitoPassive(player, 'free_board_sf_cost')
        ? { ...rawPay, SF: 0 }
        : rawPay;
    const gain = (space.params.gain as PartialResources) ?? {};
    const econBlocked =
      space.icon === 'economia' &&
      state.activeEvent?.effect_code === 'block_economy_exchanges_round' &&
      !player.roundFlags.ignoresCurrentEvent &&
      player.character.advantage.code !== 'immune_event_block_or_TL_loss';

    const planBVal = Math.max(w.D, w.TL, w.SM, 1.0);
    if (econBlocked) return planBVal;

    const exchangeVal =
      scoreResourceDelta(state, player, gain, w) +
      scoreResourceDelta(
        state,
        player,
        Object.fromEntries(Object.entries(pay).map(([k, v]) => [k, -(v ?? 0)])),
        w,
      );
    return Math.max(planBVal, canAfford(player, pay) ? exchangeVal : planBVal);
  }

  if (space.type === 'dice') {
    // Valor esperado de 1d6
    let expected = 0;
    for (let roll = 1; roll <= 6; roll++) {
      const outcome = lookupDiceRange(space.params, roll);
      if (outcome) {
        expected += scoreResourceDelta(state, player, outcome, w) / 6;
      }
    }
    return expected;
  }

  return 0;
}

export function lookupDiceRange(
  params: Record<string, unknown>,
  roll: number,
): (PartialResources & { draw?: number }) | null {
  for (const [key, val] of Object.entries(params)) {
    if (!val || typeof val !== 'object') continue;
    if (key.includes('-')) {
      const [lo, hi] = key.split('-').map(Number);
      if (roll >= lo && roll <= hi) return val as PartialResources & { draw?: number };
    } else if (/^\d+$/.test(key)) {
      if (roll === Number(key)) return val as PartialResources & { draw?: number };
    }
  }
  return null;
}

export function getTileGainResource(gain: PartialResources): ResourceKey {
  for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    if ((gain[k] ?? 0) > 0) return k;
  }
  return 'D';
}

/**
 * Decide si el bot elige el intercambio de la casilla o el Plan B.
 * Soporta:
 * - "1_tile_resource_or_1_card" (v1.3.2): +1 del recurso que produce la casilla (con desborde SF 1:1 y bloqueo de gastroenteritis) o robar 1 carta.
 * - "1_normal_or_1_card" (v1.0–v1.3.1): +1 recurso normal (D/TL/SM) o robar 1 carta.
 */
export function chooseBoardExchangeOrPlanB(
  state: GameState,
  player: PlayerState,
  pay: PartialResources,
  gain: PartialResources,
  planBCode?: string,
): { mode: 'exchange' | 'plan_b_resource' | 'plan_b_draw'; resource?: ResourceKey; useRata?: boolean } {
  const w = getResourceWeights(state, player);
  const planBDrawVal = state.round <= 6 && player.hand.length < getHandLimit(state, player) ? 1.35 : 0.5;

  let bestPlanBRes: ResourceKey = 'D';
  let planBResVal = w.D;
  let planBResAllowed = true;

  if (planBCode === '1_tile_resource_or_1_card') {
    bestPlanBRes = getTileGainResource(gain);
    if (bestPlanBRes === 'SF' && isSfHealingBlocked(state, player) && player.resources.SF < state.data.config.sf_cap) {
      planBResAllowed = false;
      planBResVal = -Infinity;
    } else {
      planBResVal = scoreResourceDelta(state, player, { [bestPlanBRes]: 1 }, w);
    }
  } else {
    if (w.TL > w[bestPlanBRes]) bestPlanBRes = 'TL';
    if (w.SM > w[bestPlanBRes]) bestPlanBRes = 'SM';
    planBResVal = w[bestPlanBRes];
  }

  const bestPlanBVal = Math.max(planBResVal, planBDrawVal);

  // Calcular coste efectivo (con Gimnasio al que sí vas, Inflación y posible El Amigo Rata)
  const effectivePay: PartialResources = { ...pay };
  if ((effectivePay.SF ?? 0) > 0 && hasHitoPassive(player, 'free_board_sf_cost')) {
    effectivePay.SF = 0;
  }
  if ((effectivePay.D ?? 0) > 0 && isInflationActiveForPlayer(state, player)) {
    effectivePay.D = (effectivePay.D ?? 0) + 1;
  }

  let useRata = false;
  if ((effectivePay.D ?? 0) > 0 && canUseAmigoRata(player)) {
    const freePay: PartialResources = { ...effectivePay, D: Math.max(0, (effectivePay.D ?? 0) - 1) };
    if (canAfford(player, freePay)) {
      const gainVal = scoreResourceDelta(state, player, gain, w);
      const lossVal = scoreResourceDelta(
        state,
        player,
        Object.fromEntries(Object.entries(freePay).map(([k, v]) => [k, -(v ?? 0)])),
        w,
      );
      if (gainVal + lossVal > bestPlanBVal + 0.3) {
        useRata = true;
        return { mode: 'exchange', useRata };
      }
    }
  }

  // Proteger SF si bajaría por debajo del umbral de jubilación del jugador
  const sfPay = effectivePay.SF ?? 0;
  const sfDangerous = sfPay > 0 && player.resources.SF - sfPay < getPlayerSfThreshold(state, player);

  if (canAfford(player, effectivePay) && !sfDangerous) {
    const gainVal = scoreResourceDelta(state, player, gain, w);
    const lossVal = scoreResourceDelta(
      state,
      player,
      Object.fromEntries(Object.entries(effectivePay).map(([k, v]) => [k, -(v ?? 0)])),
      w,
    );
    if (gainVal + lossVal >= bestPlanBVal) {
      return { mode: 'exchange', useRata: false };
    }
  }

  if (!planBResAllowed || planBDrawVal > planBResVal) {
    return { mode: 'plan_b_draw' };
  }
  return { mode: 'plan_b_resource', resource: bestPlanBRes };
}

/**
 * Elige qué opción de pago aplicar respetando la Regla de Pagos Opcionales.
 */
export function choosePaymentOption(
  state: GameState,
  player: PlayerState,
  options: readonly PartialResources[],
): PartialResources {
  const valid = filterValidPaymentOptions(player, options);
  const w = getResourceWeights(state, player);

  let bestOpt = valid[0];
  let minPain = Infinity;

  for (const opt of valid) {
    let pain = 0;
    for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
      const amt = opt[k] ?? 0;
      if (amt > 0) {
        const actual = Math.min(player.resources[k], amt);
        pain += actual * w[k];
      }
    }
    if (pain < minPain) {
      minPain = pain;
      bestOpt = opt;
    }
  }

  return bestOpt;
}

/**
 * Decide si una carta de mano puede jugarse durante tu Fase de Cartas (Punto 7.1).
 */
export function isCardPlayableInTurn(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
): boolean {
  const def = card.def;

  // Escudos sin Plan B no son jugables en tu turno
  if (def.type === 'escudo') {
    return def.effect_code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D';
  }

  // Apagón de redes sociales bloquea cartas de Perrería
  if (
    def.type === 'diablillo' &&
    state.activeEvent?.effect_code === 'all_gain_SM_and_block_perrerias' &&
    !player.roundFlags.ignoresCurrentEvent
  ) {
    return false;
  }

  // La Funcionaria no puede jugar cartas de azar con dado de Economía
  if (
    player.character.weakness.code === 'cannot_use_punalada_plan_b_or_econ_dice_cards' &&
    def.icon === 'economia' &&
    (def.effect_code === 'dice_1d6' || def.effect_code === 'target_dice_1d6')
  ) {
    return false;
  }

  // Reforma legal impide proponer nuevos Pactos
  if (
    def.type === 'pacto' &&
    state.activeEvent?.effect_code === 'block_new_pacts_and_pact_income_plus_1' &&
    !player.roundFlags.ignoresCurrentEvent
  ) {
    return false;
  }

  // Puñalada trapera: necesita o bien un Pacto compartido, o bien (sin pactos y no Funcionaria) un Pacto ajeno
  if (def.id === 'punalada_trapera') {
    const shared = state.pacts.filter(
      (p) => p.members.length >= 2 && p.members.includes(player.id),
    );
    if (shared.length > 0) return true;
    const ownAny = state.pacts.filter((p) => p.members.includes(player.id));
    if (ownAny.length === 0) {
      if (player.character.weakness.code === 'cannot_use_punalada_plan_b_or_econ_dice_cards') {
        return false;
      }
      const foreign = state.pacts.filter((p) => !p.members.includes(player.id));
      return foreign.length > 0;
    }
    return false;
  }

  // Pacto: necesita poder pagar al menos 1 de los recursos de entrada (y que exista algún socio posible)
  if (def.type === 'pacto') {
    const pair = choosePactAssignment(state, player, card);
    return pair !== null;
  }

  return true;
}

export interface PactProposalPlan {
  partner: PlayerState;
  proposerResource: NormalResourceKey;
  partnerResource: NormalResourceKey;
  proposerExtraTax?: NormalResourceKey;
  partnerExtraTax?: NormalResourceKey;
  upgradePact?: PactInstance;
  score: number;
}

/**
 * Encuentra el mejor socio y reparto de costes para proponer/subir un Pacto.
 */
export function choosePactAssignment(
  state: GameState,
  proposer: PlayerState,
  card: CardInstance,
): PactProposalPlan | null {
  const entryCost = card.def.params?.entry_cost as [NormalResourceKey, NormalResourceKey] | undefined;
  const incomeRes = card.def.params?.income_resource as NormalResourceKey | undefined;
  if (!entryCost || !incomeRes) return null;

  // Alma Libre (v1.0 y v1.1) evita entrar en Pactos
  if (isZeroPactsDream(proposer.dream.objective.code)) {
    return null;
  }

  const roundsLeft = state.data.meta.rounds - state.round;
  if (roundsLeft <= 0 && proposer.dream.objective.code !== 'active_pact_tiered') {
    return null;
  }

  const w = getResourceWeights(state, proposer);
  const [resA, resB] = entryCost;

  let bestPlan: PactProposalPlan | null = null;
  const n = state.players.length;
  const startIdx = state.players.findIndex((p) => p.id === proposer.id);

  // Recorrer candidatos en sentido horario para evitar sesgo artificial hacia J1
  for (let offset = 1; offset < n; offset++) {
    const partner = state.players[(startIdx + offset) % n];

    // Comprobar si ya tienen un Pacto compartido de este mismo cardId
    const existingShared = state.pacts.find(
      (p) =>
        p.cardId === card.def.id &&
        p.members.length === 2 &&
        p.members.includes(proposer.id) &&
        p.members.includes(partner.id),
    );
    if (existingShared && existingShared.level >= 2) {
      // Ya está a Nivel 2, no se puede subir más con este mismo socio
      continue;
    }

    // Penalización leve por ofrecer pacto al líder público en mesa (estrategia racional: preferir socios más rezagados)
    const partnerPublicPower =
      partner.resources.D +
      partner.resources.TL +
      partner.resources.SM +
      partner.hitos.length * 3.5 +
      state.pacts.filter((p) => p.members.includes(partner.id)).length * 2.0;
    const leaderAvoidancePenalty = partnerPublicPower * 0.06;

    const pairings: Array<[NormalResourceKey, NormalResourceKey]> = [
      [resA, resB],
      [resB, resA],
    ];

    for (const [pRes, partnerRes] of pairings) {
      const pTax = pickRataPactTax(state, proposer, pRes);
      if (proposer.character.weakness.code === 'pact_entry_tax' && !pTax) continue;
      if (!canAffordPactSide(proposer, pRes, pTax)) continue;

      const partnerTax = pickRataPactTax(state, partner, partnerRes);
      if (partner.character.weakness.code === 'pact_entry_tax' && !partnerTax) continue;
      if (!canAffordPactSide(partner, partnerRes, partnerTax)) continue;

      // Evaluar ganancia esperada para el proponente
      const incomeGain = roundsLeft * w[incomeRes];
      const costPain = w[pRes] + (pTax ? w[pTax] : 0);
      let bonus = 0;
      if (proposer.dream.objective.code === 'active_pact_tiered') {
        const ownShared = state.pacts.filter(
          (p) => p.members.length >= 2 && p.members.includes(proposer.id),
        );
        if (ownShared.length === 0) bonus += 4.2;
        else if (existingShared && existingShared.level === 1) bonus += 2.6;
      }
      const score = incomeGain + bonus - costPain - leaderAvoidancePenalty;

      if (!bestPlan || score > bestPlan.score) {
        bestPlan = {
          partner,
          proposerResource: pRes,
          partnerResource: partnerRes,
          proposerExtraTax: pTax ?? undefined,
          partnerExtraTax: partnerTax ?? undefined,
          upgradePact: existingShared,
          score,
        };
      }
    }
  }

  return bestPlan;
}

function pickRataPactTax(
  state: GameState,
  player: PlayerState,
  baseRes: NormalResourceKey,
): NormalResourceKey | null {
  if (player.character.weakness.code !== 'pact_entry_tax') return null;
  const opts = (player.character.weakness.extra_cost_options as NormalResourceKey[]) ?? ['TL', 'SM'];
  const w = getResourceWeights(state, player);
  let best: NormalResourceKey | null = null;
  let bestPain = Infinity;
  for (const opt of opts) {
    const needed = opt === baseRes ? 2 : 1;
    if (player.resources[opt] >= needed && w[opt] < bestPain) {
      bestPain = w[opt];
      best = opt;
    }
  }
  return best;
}

function canAffordPactSide(
  player: PlayerState,
  baseRes: NormalResourceKey,
  extraTax: NormalResourceKey | null,
): boolean {
  const req: PartialResources = { [baseRes]: 1 };
  if (extraTax) {
    req[extraTax] = (req[extraTax] ?? 0) + 1;
  }
  return canAfford(player, req);
}

/**
 * Decide si el socio acepta una propuesta de Pacto.
 */
export function doesPartnerAcceptPact(
  state: GameState,
  plan: PactProposalPlan,
  incomeRes: NormalResourceKey,
): boolean {
  const partner = plan.partner;
  // Alma Libre (v1.0 y v1.1) SIEMPRE rechaza pactos
  if (isZeroPactsDream(partner.dream.objective.code)) {
    return false;
  }

  const roundsLeft = state.data.meta.rounds - state.round;
  const w = getResourceWeights(state, partner);
  const costPain = w[plan.partnerResource] + (plan.partnerExtraTax ? w[plan.partnerExtraTax] : 0);
  let benefit = roundsLeft * w[incomeRes];

  if (partner.dream.objective.code === 'active_pact_tiered') {
    const shared = state.pacts.filter(
      (p) => p.members.length >= 2 && p.members.includes(partner.id),
    );
    if (shared.length === 0) benefit += 4.5;
    else if (plan.upgradePact && plan.upgradePact.level === 1) benefit += 2.5;
  }

  return benefit >= costPain * 0.95;
}

/**
 * Identifica al rival más peligroso (líder estimado) para dirigir Perrerías.
 */
export function chooseBestAttackTarget(
  state: GameState,
  attacker: PlayerState,
  candidates?: PlayerState[],
): PlayerState {
  const n = state.players.length;
  const attackerIdx = state.players.findIndex((p) => p.id === attacker.id);
  const candidateIds = candidates ? new Set(candidates.map((c) => c.id)) : null;
  const pool: PlayerState[] = [];
  for (let offset = 1; offset < n; offset++) {
    const rival = state.players[(attackerIdx + offset) % n];
    if (!candidateIds || candidateIds.has(rival.id)) {
      pool.push(rival);
    }
  }

  let best = pool[0];
  let bestThreat = -Infinity;

  for (const rival of pool) {
    // Estimación pública de poder en mesa (recursos + hitos*3.5 + pactos*1.5)
    const threat =
      rival.resources.D +
      rival.resources.TL +
      rival.resources.SM +
      rival.resources.SF * 0.5 +
      rival.hitos.length * 3.5 +
      state.pacts.filter((p) => p.members.includes(rival.id)).length * 1.5;
    if (threat > bestThreat) {
      bestThreat = threat;
      best = rival;
    }
  }
  return best;
}

/**
 * Evalúa el valor estimado de jugar una carta individual en tu turno.
 */
export function evaluateSingleCard(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
): number {
  if (!isCardPlayableInTurn(state, player, card)) return -Infinity;

  const w = getResourceWeights(state, player);
  const def = card.def;
  const roundsLeft = Math.max(0, state.data.meta.rounds - state.round);

  // Bonus por personaje/hito al jugar cartas de ciertos iconos
  let synergyBonus = 0;
  if (
    player.character.advantage.code === 'on_play_ocio_or_relaciones' &&
    !player.roundFlags.fiesteraBonusUsedThisRound &&
    (def.icon === 'ocio_salud' || def.icon === 'relaciones')
  ) {
    synergyBonus += w.TL;
  }
  if (
    hasHitoPassive(player, 'on_play_relaciones_gain_SM') &&
    !player.turnFlags.amigosSanosUsedThisTurn &&
    def.icon === 'relaciones'
  ) {
    synergyBonus += w.SM;
  }
  if (
    hasHitoPassive(player, 'on_play_vivienda_gain_TL') &&
    !player.turnFlags.robotAspiradorUsedThisTurn &&
    def.icon === 'vivienda'
  ) {
    synergyBonus += w.TL;
  }
  if (
    hasHitoPassive(player, 'on_play_contratos_gain_D') &&
    !player.turnFlags.certificadoDigitalUsedThisTurn &&
    def.icon === 'contratos'
  ) {
    synergyBonus += w.D;
  }

  if (def.type === 'pacto') {
    const plan = choosePactAssignment(state, player, card);
    if (!plan) return -Infinity;
    // Pequeña cautela si el socio probablemente rechace (sobre todo La Influencer)
    const incomeRes = def.params?.income_resource as NormalResourceKey;
    const likelyAccept = doesPartnerAcceptPact(state, plan, incomeRes);
    if (!likelyAccept) {
      return player.character.weakness.code === 'on_perreria_or_pact_rejected' ? -3.0 : -0.8;
    }
    return plan.score + synergyBonus;
  }

  if (def.id === 'punalada_trapera') {
    const shared = state.pacts.filter(
      (p) => p.members.length >= 2 && p.members.includes(player.id),
    );
    if (shared.length > 0) {
      // Heurística pedida: usar Puñalada trapera en rondas 5-8 (evitar antes salvo gran ventaja)
      let bestStab = -Infinity;
      for (const p of shared) {
        // Evitar auto-sabotear Vida en Pareja si es nuestro único pacto compartido
        if (player.dream.objective.code === 'active_pact_tiered' && shared.length === 1) {
          bestStab = Math.max(bestStab, -4.0);
          continue;
        }
        const stealVal = p.level === 2 ? 3.4 : 0;
        const denialVal = (roundsLeft + 0.5) * (p.level === 2 ? 2.0 : 1.0);
        const timingMod = state.round >= 5 ? 1.5 : -2.8;
        bestStab = Math.max(bestStab, stealVal + denialVal + timingMod);
      }
      return bestStab + synergyBonus;
    }
    // Plan B (sin pactos activos)
    const foreign = state.pacts.filter((p) => !p.members.includes(player.id));
    if (foreign.length > 0) {
      const bestForeign = foreign.reduce((m, p) => Math.max(m, p.level * w[p.incomeResource]), 0);
      return bestForeign + 1.0 + synergyBonus;
    }
    return -Infinity;
  }

  if (def.effect_code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
    // Guardar Abogado si tienes pactos compartidos vulnerables en rondas 4-8
    const hasSharedPact = state.pacts.some(
      (p) => p.members.length >= 2 && p.members.includes(player.id),
    );
    const eventValue =
      state.activeEvent?.negative && !player.roundFlags.ignoresCurrentEvent ? 1.4 : 0;
    const holdPenalty = hasSharedPact && state.round < 8 ? 2.6 : 0.4;
    return w.D + eventValue - holdPenalty + synergyBonus;
  }

  if (def.type === 'bombilla') {
    const code = def.effect_code;
    const params = def.params ?? {};

    if (code === 'gain') {
      const { draw, ...res } = params as PartialResources & { draw?: number };
      return scoreResourceDelta(state, player, res, w) + (draw ?? 0) * (roundsLeft >= 2 ? 1.15 : 0.35) + synergyBonus;
    }
    if (code === 'parasite_pact') {
      const exists = state.pacts.some((p) => p.cardId === params.pact_id);
      const gain = (exists ? params.if_exists : params.else) as PartialResources;
      return scoreResourceDelta(state, player, gain, w) + synergyBonus;
    }
    if (code === 'parasite_matrimonio') {
      const exists = state.pacts.some((p) => p.cardId === 'matrimonio');
      const gain = (exists ? params.if_exists_gain : params.else_gain) as PartialResources;
      return scoreResourceDelta(state, player, gain, w) + (exists ? 0.6 : 0) + synergyBonus;
    }
    if (code === 'remote_market_buy_or_1_D') {
      let bestHito = w.D;
      for (const h of state.hitosMarket) {
        const c = computeEffectiveHitoCost(state, player, h, false);
        if (c.affordable) {
          bestHito = Math.max(bestHito, evaluateHitoValue(state, player, h, c) + 0.5);
        }
      }
      return bestHito + synergyBonus;
    }
    if (code === 'discard_1_for_2_D_else_1_D') {
      return (player.hand.length >= 3 ? 2 * w.D - 0.7 : w.D) + synergyBonus;
    }
    if (code === 'dice_1d6') {
      let exp = 0;
      for (let r = 1; r <= 6; r++) {
        const out = lookupDiceRange(params, r);
        if (out) exp += scoreResourceDelta(state, player, out, w) / 6;
      }
      return exp + synergyBonus;
    }
    if (code === 'mutual_SF_and_self_SM') {
      return scoreResourceDelta(state, player, { SF: Number(params.both_SF ?? 1), SM: Number(params.self_SM ?? 1) }, w) - 0.35 + synergyBonus;
    }
  }

  if (def.type === 'diablillo') {
    const target = chooseBestAttackTarget(state, player);
    const code = def.effect_code;

    // En mesas de 2 jugadores, dañar al único rival vale mucho más que en mesas de 6-8
    const denialScale = state.players.length === 2 ? 0.9 : 1.4 / state.players.length;

    if (code === 'steal_1_D_else_target_lose_1_SM') {
      return (target.resources.D > 0 ? w.D + denialScale : denialScale) + synergyBonus;
    }
    if (code === 'block_pact_income_others_else_discard_1') {
      const hasOtherPact = state.pacts.some((p) => p.members.some((m) => m !== player.id));
      if (hasOtherPact && state.round === state.data.meta.rounds) return -0.5; // Sin próxima Fase 1
      return (hasOtherPact ? 2.1 * denialScale : 1.0 * denialScale) + synergyBonus;
    }
    if (code === 'target_dice_1d6') {
      return 1.3 * denialScale + synergyBonus;
    }
    return 1.85 * denialScale + synergyBonus;
  }

  return 0.5 + synergyBonus;
}

/**
 * Evalúa la mejor jugada de la Fase de Cartas (1 carta, Combo de 2, Combo de 3, Descartar o Pasar).
 */
export function chooseCardPhaseAction(state: GameState, player: PlayerState): TurnCardAction {
  const playable = player.hand.filter((c) => isCardPlayableInTurn(state, player, c));
  const roundsLeft = Math.max(0, state.data.meta.rounds - state.round);
  const drawVal = roundsLeft >= 2 ? 1.25 : 0.35;

  let best: TurnCardAction = {
    kind: 'pass',
    // El Coach de LinkedIn pierde 1 SM si pasa sin jugar ni descartar
    score: player.character.weakness.code === 'pass_card_phase_penalty' ? -2.2 : 0.15,
  };

  // 1. Evaluar cartas individuales
  const scoreMap = new Map<string, number>();
  for (const card of playable) {
    const s = evaluateSingleCard(state, player, card);
    scoreMap.set(card.uid, s);
    if (s > best.score) {
      best = { kind: 'play_single', card, score: s };
    }
  }

  // 2. Evaluar Combos de 2 y de 3 del mismo icono
  const byIcon = new Map<string, CardInstance[]>();
  for (const c of playable) {
    const list = byIcon.get(c.def.icon) ?? [];
    list.push(c);
    byIcon.set(c.def.icon, list);
  }

  const allowedSizes = state.data.config.combo_rules.allowed_sizes;
  const hasAnoExtranjero = hasHitoPassive(player, 'combo_draw_upgrade');
  const hasNegocioPropio = hasHitoPassive(player, 'on_economy_combo_gain_D');
  const hasJornada4Dias = hasHitoPassive(player, 'on_ocio_combo_gain_TL');
  const w = getResourceWeights(state, player);

  for (const [icon, cards] of byIcon.entries()) {
    // Ordenar por valor individual descendente (solo incluir cartas que aporten valor razonable)
    const sorted = [...cards].sort(
      (a, b) => (scoreMap.get(b.uid) ?? -99) - (scoreMap.get(a.uid) ?? -99),
    );

    if (allowedSizes.includes(2) && sorted.length >= 2) {
      const pair = sorted.slice(0, 2);
      const sumScore = (scoreMap.get(pair[0].uid) ?? 0) + (scoreMap.get(pair[1].uid) ?? 0);
      const extraDraw = hasAnoExtranjero ? 1 * drawVal : 0;
      const econBonus = hasNegocioPropio && icon === 'economia' ? w.D : 0;
      const ocioBonus = hasJornada4Dias && icon === 'ocio_salud' ? w.TL : 0;
      const total = sumScore + extraDraw + econBonus + ocioBonus + 0.2;
      if (total > best.score) {
        best = { kind: 'play_combo', cards: pair, score: total };
      }
    }

    if (allowedSizes.includes(3) && sorted.length >= 3) {
      const triple = sorted.slice(0, 3);
      const sumScore =
        (scoreMap.get(triple[0].uid) ?? 0) +
        (scoreMap.get(triple[1].uid) ?? 0) +
        (scoreMap.get(triple[2].uid) ?? 0);
      const baseBonusDraw = state.data.config.combo_rules.size_3_draw_bonus;
      const extraDraw = (hasAnoExtranjero ? 2 : baseBonusDraw) * drawVal;
      const econBonus = hasNegocioPropio && icon === 'economia' ? w.D : 0;
      const ocioBonus = hasJornada4Dias && icon === 'ocio_salud' ? w.TL : 0;
      const total = sumScore + extraDraw + econBonus + ocioBonus + 0.35;
      if (total > best.score) {
        best = { kind: 'play_combo', cards: triple, score: total };
      }
    }
  }

  // 3. Evaluar Descartar para robar 1 (2:1 normal o 1:1 con Teletrabajo)
  const discardCost = hasHitoPassive(player, 'discard_draw_ratio_1_to_1') ? 1 : 2;
  if (player.hand.length >= discardCost && roundsLeft >= 1) {
    const worst = sortCardsByRetentionValue(state, player, player.hand).slice(0, discardCost);
    const discardScore = drawVal - discardCost * 0.45 + (player.character.weakness.code === 'pass_card_phase_penalty' ? 0.8 : 0);
    if (discardScore > best.score) {
      best = { kind: 'discard_draw', cards: worst, score: discardScore };
    }
  }

  return best;
}

/**
 * Ordena las cartas en mano de MENOR a MAYOR valor de retención (para descartes de límite de mano, Huerto urbano, Vinted, etc.).
 */
export function sortCardsByRetentionValue(
  state: GameState,
  player: PlayerState,
  cards: CardInstance[],
): CardInstance[] {
  return [...cards].sort((a, b) => retentionValue(state, player, a) - retentionValue(state, player, b));
}

function retentionValue(state: GameState, player: PlayerState, card: CardInstance): number {
  if (card.def.type === 'escudo') {
    if (card.def.effect_code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') return 2.8;
    if (card.def.effect_code === 'react_skim_economy_gain') return 2.3;
    return 1.6;
  }
  const evalPlay = evaluateSingleCard(state, player, card);
  return Number.isFinite(evalPlay) ? evalPlay : -1.0;
}

/**
 * Decide qué Escudo jugar ante una amenaza (Perrería, Puñalada o Evento).
 */
export function chooseShieldForThreat(
  _state: GameState,
  _defender: PlayerState,
  candidates: CardInstance[],
  _threatLabel: string,
  isReboundable: boolean,
): CardInstance | null {
  if (candidates.length === 0) return null;

  // Prioridad: Rebote > Anulación con ganancia > Anulación simple > Abogado Plan B (en eventos)
  const sorted = [...candidates].sort((a, b) => {
    const rank = (c: CardInstance): number => {
      const code = c.def.effect_code;
      if (isReboundable && code === 'react_rebound_perreria') return 1;
      if (code === 'react_cancel_icon_and_gain') return 2;
      if (
        code === 'react_cancel_icon' ||
        code === 'react_cancel_icon_D_loss' ||
        code === 'react_cancel_icon_SF_or_TL'
      ) {
        return 3;
      }
      if (code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') return 4;
      return 5;
    };
    return rank(a) - rank(b);
  });

  return sorted[0];
}

export function choosePrimoLejano(
  _state: GameState,
  _reactor: PlayerState,
  _card: CardInstance,
  _gainer: PlayerState,
  plannedD: number,
): boolean {
  return plannedD >= 2;
}

/**
 * Evalúa la sinergia estratégica entre un Personaje y un Sueño Secreto para el draft inicial (v1.2).
 * Se calcula dinámicamente a partir de los atributos del personaje y los multiplicadores/objetivos del sueño.
 */
export function scoreCharacterDreamSynergy(
  character: CharacterDef,
  dream: SecretDreamDef,
  playerCount: number,
  data: GameData,
): number {
  let score = 0;
  const mult = dream.multipliers;
  const obj = dream.objective;
  const adv = character.advantage.code;
  const weak = character.weakness.code;

  const isHogarDream = obj.code === 'min_hogar_hitos' || obj.code === 'min_hogar_hitos_tiered';

  // Valor base por tipo de multiplicador y tamaño de mesa
  const reqHitos =
    obj.code === 'min_hitos'
      ? obj.count ?? 2
      : obj.code === 'min_hitos_tiered' || obj.code === 'min_hogar_hitos_tiered'
        ? (obj.tiers ?? []).reduce((max, t) => Math.max(max, t.count), 0)
        : obj.code === 'TL_minus_D_gte_2_and_min_hitos' ||
            obj.code === 'zero_active_pacts_and_min_hitos'
          ? obj.min_hitos ?? 2
          : obj.code === 'min_hogar_hitos'
            ? obj.count ?? 2
            : 0;

  const effectiveBonusPts =
    (obj.code === 'min_hitos_tiered' || obj.code === 'min_hogar_hitos_tiered') &&
    obj.tiers &&
    obj.tiers.length > 0
      ? obj.tiers.reduce((sum, t) => sum + t.pts, 0) / obj.tiers.length
      : dream.bonus_pts;

  if (mult.TL && mult.TL >= 2) score += 1.2;
  if (mult.SM && mult.SM >= 2) score += 1.2;
  if (mult.D && mult.D >= 2) score += 0.9;
  if (mult.SF && mult.SF >= 2) score += 1.0;
  if (mult.lowest_normal && mult.lowest_normal >= 3) score += 0.8;
  score += effectiveBonusPts * 0.25;

  // Ajuste por número de jugadores: Alma Libre pierde fuerza relativa en mesas grandes (5-6J)
  if (isZeroPactsDream(obj.code)) {
    score -= playerCount >= 5 ? 1.8 : 0.6;
  }

  // Sinergias específicas basadas en las mecánicas del Personaje
  // 1. El Tradicional (descuento [Hogar], penalización si no tiene [Hogar] en R5)
  if (adv === 'hogar_discount') {
    if (isHogarDream || (mult.hogar_bonus_each ?? 0) > 0) score += 4.8;
    if (reqHitos >= 2 || (mult.hitos_pts ?? 1) > 1) score += 1.8;
  }

  // 2. El Criptobro (generación de D)
  if (adv === 'gamble_1d6_once_per_round') {
    if ((mult.D ?? 1) >= 2) score += 2.6;
    else if ((mult.D ?? 1) >= 1.5) score += 1.7;
    if (obj.code === 'TL_minus_D_gte_2_and_min_1_hito' || obj.code === 'TL_minus_D_gte_2_and_min_hitos') {
      score -= 1.2;
    }
  }

  // 3. El Amigo Rata (ahorra D, tasa extra al entrar en Pactos)
  if (adv === 'ignore_1_D_payment_per_round') {
    if ((mult.D ?? 1) >= 1.5) score += 1.5;
    if (isZeroPactsDream(obj.code)) score += 2.6;
    if (obj.code === 'active_pact_tiered') score -= 2.8;
  }

  // 4. El Coach de LinkedIn (mano inicial 5 en v1.3.1, límite 6, versatilidad de combos/híbridos)
  if (adv === 'base_hand_limit') {
    if (obj.code === 'min_resources' && !mult.lowest_normal) score += 1.2;
    if (mult.TL || mult.SM) score += 0.8;
  }

  // 5. El Montañero (salva envejecimiento SF, +1 D en Hitos N2 con D)
  if (adv === 'aging_save_1d6') {
    if (obj.code === 'min_SF' || obj.code === 'exact_SF' || (mult.SF ?? 1) >= 1.5) score += 4.2;
    if (obj.code === 'min_SF_8_and_min_1_hito') score += 3.0;
    if ((mult.hitos_pts ?? 1) > 1 || reqHitos >= 3) score -= 2.4;
    if (isHogarDream) score -= 1.4;
  }

  // 6. La Influencer (+2 D al comprar Hito, -1 SM al recibir Perrería/rechazo)
  if (adv === 'on_buy_hito_gain') {
    if ((mult.hitos_pts ?? 1) > 1) score += 4.4;
    if (reqHitos >= 3) score += 3.2;
    else if (reqHitos >= 2 || isHogarDream) score += 2.0;
    if ((mult.D ?? 1) >= 1.5) score += 1.4;
    if ((mult.SM ?? 1) >= 2) score -= 0.9;
  }

  // 7. La Funcionaria (inmune a bloqueos/pérdida TL por Eventos)
  if (adv === 'immune_event_block_or_TL_loss') {
    if ((mult.TL ?? 1) >= 1.5) score += 1.8;
    if ((mult.SM ?? 1) >= 1.5) score += 1.1;
  }

  // 8. La Hippie (empieza 0 D, 3 TL, 3 SM; sustituye 1 D en Mercado)
  if (adv === 'hito_substitute_1_D') {
    if ((mult.TL ?? 1) >= 1.5) score += 2.0;
    if ((mult.SM ?? 1) >= 1.5) score += 1.8;
    if (reqHitos >= 2 || (mult.hitos_pts ?? 1) > 1) score += 1.5;
    if ((mult.D ?? 1) >= 2) score -= 2.2;
  }

  // 9. La Perroflauta (roba 2 cartas si D <= max_D; hitos prohibidos dinámicos)
  if (adv === 'draw_2_if_low_D') {
    if (obj.code === 'TL_minus_D_gte_2_and_min_1_hito' || obj.code === 'TL_minus_D_gte_2_and_min_hitos') {
      score += 4.5;
    }
    if ((mult.TL ?? 1) >= 1.5 && !(mult.D && mult.D >= 1.5)) score += 2.4;
    if ((mult.SM ?? 1) >= 1.5 && !(mult.D && mult.D >= 1.5)) score += 2.0;
    if ((mult.D ?? 1) >= 2) score -= 3.2;
    else if ((mult.D ?? 1) >= 1.5) score -= 1.6;
    if (mult.lowest_normal) score -= 1.2;
    // Penalización dinámica si alguno de sus hitos prohibidos es [Hogar] y el sueño pide [Hogar]
    if (weak === 'banned_hitos' && Array.isArray(character.weakness.ids)) {
      const banned = new Set(character.weakness.ids as string[]);
      const bannedHogarCount = data.hitos.filter(
        (h) => banned.has(h.id) && h.tags.includes('hogar'),
      ).length;
      if (isHogarDream && bannedHogarCount > 0) {
        score -= 2.5 * bannedHogarCount;
      }
    }
  }

  // 10. La Fiestera (+1 TL en Ocio/Relaciones; empieza con 8 SF)
  if (adv === 'on_play_ocio_or_relaciones') {
    if ((mult.TL ?? 1) >= 2) score += 3.2;
    else if ((mult.TL ?? 1) >= 1.5) score += 2.2;
  }
  if (weak === 'starts_with_8_SF') {
    if (obj.code === 'min_SF' || obj.code === 'exact_SF' || (mult.SF ?? 1) >= 1.5) score -= 4.2;
    if (obj.code === 'min_SF_8_and_min_1_hito') score -= 2.2;
  }

  return score;
}

/**
 * Selecciona el Sueño Secreto con mayor sinergia para `character` entre las opciones del draft.
 */
export function chooseBestDraftDream(
  character: CharacterDef,
  candidates: SecretDreamDef[],
  playerCount: number,
  data: GameData,
): SecretDreamDef {
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const dream of candidates) {
    const s = scoreCharacterDreamSynergy(character, dream, playerCount, data);
    if (s > bestScore) {
      bestScore = s;
      best = dream;
    }
  }
  return best;
}
