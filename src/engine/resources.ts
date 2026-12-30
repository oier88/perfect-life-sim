import type {
  GameState,
  NormalResourceKey,
  PartialResources,
  PlayerState,
  ResourceKey,
} from './types';
import type { SeededRNG } from './prng';
import type { AuditLogger } from './logger';

export const NORMAL_RESOURCES: readonly NormalResourceKey[] = ['D', 'TL', 'SM'];
export const ALL_RESOURCES: readonly ResourceKey[] = ['D', 'TL', 'SM', 'SF'];

export type OverflowChoiceFn = (
  state: GameState,
  player: PlayerState,
  amount: number,
) => NormalResourceKey[];

export function hasHitoPassive(player: PlayerState, code: string): boolean {
  return player.hitos.some((h) => h.passive.code === code);
}

export function getHitoPassiveValue(player: PlayerState, code: string, field: string): number {
  let total = 0;
  for (const h of player.hitos) {
    if (h.passive.code === code && typeof h.passive[field] === 'number') {
      total += h.passive[field] as number;
    }
  }
  return total;
}

export function isSfHealingBlocked(state: GameState, player: PlayerState): boolean {
  if (
    state.activeEvent &&
    state.activeEvent.effect_code === 'block_SF_healing_round' &&
    !player.roundFlags.ignoresCurrentEvent
  ) {
    return true;
  }
  return false;
}

export function isInflationActiveForPlayer(state: GameState, player: PlayerState): boolean {
  return (
    state.activeEvent?.effect_code === 'money_costs_plus_1_round' &&
    !player.roundFlags.ignoresCurrentEvent &&
    !hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
  );
}

export function getMaxHitosPerPlayer(state: GameState): number {
  return state.data.config.max_hitos_per_player ?? Infinity;
}

export function canBuyMoreHitos(state: GameState, player: PlayerState): boolean {
  return player.hitos.length < getMaxHitosPerPlayer(state);
}

export function getEventImmunitySources(
  state: GameState,
  player: PlayerState,
  resource?: ResourceKey,
): string[] {
  const sources: string[] = [];
  if (player.roundFlags.ignoresCurrentEvent) {
    sources.push('Escudo/Abogado');
  }
  if (
    state.activeEvent?.icon === 'vivienda' &&
    hasHitoPassive(player, 'immune_vivienda_all')
  ) {
    const h = player.hitos.find((x) => x.passive.code === 'immune_vivienda_all');
    sources.push(h ? h.name : 'Piso en propiedad');
  }
  if (resource === 'D' && hasHitoPassive(player, 'immune_event_D_loss')) {
    const h = player.hitos.find((x) => x.passive.code === 'immune_event_D_loss');
    sources.push(h ? h.name : 'Fondo indexado');
  }
  if (resource === 'SM' && hasHitoPassive(player, 'immune_event_SM_loss')) {
    const h = player.hitos.find((x) => x.passive.code === 'immune_event_SM_loss');
    sources.push(h ? h.name : 'Terapia semanal');
  }
  if (resource === 'TL') {
    if (hasHitoPassive(player, 'immune_event_TL_loss')) {
      const h = player.hitos.find((x) => x.passive.code === 'immune_event_TL_loss');
      sources.push(h ? h.name : 'Furgoneta camper');
    }
    if (player.character.advantage.code === 'immune_event_block_or_TL_loss') {
      sources.push(player.character.name);
    }
  }
  return sources;
}

export function isImmuneToEventResourceLoss(
  state: GameState,
  player: PlayerState,
  resource: ResourceKey,
): boolean {
  return getEventImmunitySources(state, player, resource).length > 0;
}

export interface GainOptions {
  allowSfOverflow?: boolean;
  chooseOverflow?: OverflowChoiceFn;
  ignoreHealingBlock?: boolean;
}

/**
 * Aplica una ganancia de recurso respetando:
 * - Contagio de gastroenteritis (bloqueo de recuperación de SF)
 * - Tope máximo de SF (config.sf_cap = 10)
 * - Desborde universal 1:1 a recursos normales elegidos por el jugador (salvo allowSfOverflow = false)
 */
export function gainResource(
  state: GameState,
  player: PlayerState,
  key: ResourceKey,
  amount: number,
  options: GainOptions = {},
): { actualGained: PartialResources; overflowed: PartialResources } {
  const actualGained: PartialResources = {};
  const overflowed: PartialResources = {};
  if (amount <= 0) return { actualGained, overflowed };

  if (key !== 'SF') {
    player.resources[key] += amount;
    actualGained[key] = amount;
    const dt = state.metrics.deepTelemetry;
    if (dt && player.resources[key] > dt.peakResources[player.id][key]) {
      dt.peakResources[player.id][key] = player.resources[key];
    }
    return { actualGained, overflowed };
  }

  // SF
  const sfCap = state.data.config.sf_cap;
  if (!options.ignoreHealingBlock && isSfHealingBlocked(state, player) && player.resources.SF < sfCap) {
    return { actualGained, overflowed };
  }

  const allowOverflow = options.allowSfOverflow !== false;
  const ratio = state.data.config.sf_overflow_ratio;

  const room = Math.max(0, sfCap - player.resources.SF);
  const directSf = Math.min(room, amount);
  const excessSf = amount - directSf;

  if (directSf > 0) {
    player.resources.SF += directSf;
    actualGained.SF = directSf;
  }

  if (excessSf > 0 && allowOverflow && ratio > 0) {
    const overflowCount = excessSf * ratio;
    const chosen: NormalResourceKey[] = options.chooseOverflow
      ? options.chooseOverflow(state, player, overflowCount)
      : Array.from({ length: overflowCount }, () => 'D');
    const dt = state.metrics.deepTelemetry;
    if (dt) {
      dt.sfOverflowCount[player.id] += 1;
    }
    for (let i = 0; i < overflowCount; i++) {
      const targetKey = chosen[i] ?? 'D';
      player.resources[targetKey] += 1;
      overflowed[targetKey] = (overflowed[targetKey] ?? 0) + 1;
      if (dt && player.resources[targetKey] > dt.peakResources[player.id][targetKey]) {
        dt.peakResources[player.id][targetKey] = player.resources[targetKey];
      }
    }
  }

  return { actualGained, overflowed };
}

/**
 * Aplica una pérdida de recurso respetando el suelo absoluto en 0.
 * Devuelve la cantidad realmente perdida.
 */
export function loseResource(player: PlayerState, key: ResourceKey, amount: number): number {
  if (amount <= 0) return 0;
  const prev = player.resources[key];
  const next = Math.max(0, prev - amount);
  player.resources[key] = next;
  return prev - next;
}

/**
 * Aplica un delta mixto (valores positivos y negativos).
 * Si source === 'perreria', respeta Voluntariado (inmune a perder SM por Perrería).
 */
export function applyResourceDelta(
  state: GameState,
  player: PlayerState,
  delta: PartialResources,
  options: GainOptions & { source?: 'perreria' | 'event' | 'card' | 'board' | 'other' } = {},
): { gained: PartialResources; lost: PartialResources; overflowed: PartialResources } {
  const gained: PartialResources = {};
  const lost: PartialResources = {};
  const overflowed: PartialResources = {};

  for (const key of ALL_RESOURCES) {
    const val = delta[key];
    if (!val) continue;
    if (val > 0) {
      const res = gainResource(state, player, key, val, options);
      for (const k of ALL_RESOURCES) {
        if (res.actualGained[k]) gained[k] = (gained[k] ?? 0) + res.actualGained[k]!;
        if (res.overflowed[k]) overflowed[k] = (overflowed[k] ?? 0) + res.overflowed[k]!;
      }
    } else {
      const absLoss = Math.abs(val);
      if (options.source === 'perreria' && key === 'SM' && hasHitoPassive(player, 'immune_perreria_SM_loss')) {
        continue;
      }
      if (options.source === 'event' && isImmuneToEventResourceLoss(state, player, key)) {
        continue;
      }
      const actualLost = loseResource(player, key, absLoss);
      if (actualLost > 0) lost[key] = actualLost;
    }
  }

  return { gained, lost, overflowed };
}

export function canAfford(player: PlayerState, cost: PartialResources): boolean {
  for (const key of ALL_RESOURCES) {
    const req = cost[key] ?? 0;
    if (req > 0 && player.resources[key] < req) return false;
  }
  return true;
}

export function payCost(player: PlayerState, cost: PartialResources): boolean {
  if (!canAfford(player, cost)) return false;
  for (const key of ALL_RESOURCES) {
    const req = cost[key] ?? 0;
    if (req > 0) player.resources[key] -= req;
  }
  return true;
}

/**
 * Regla de pagos opcionales:
 * Si hay varias opciones de pago, filtra aquellas que el jugador puede cubrir íntegramente.
 * Si puede cubrir al menos una, solo puede elegir entre las cubribles.
 * Si no puede cubrir ninguna completamente, devuelve todas para aplicar la pérdida parcial con suelo en 0.
 */
export function filterValidPaymentOptions<T extends PartialResources>(
  player: PlayerState,
  options: readonly T[],
): T[] {
  const affordable = options.filter((opt) => canAfford(player, opt));
  return affordable.length > 0 ? affordable : [...options];
}

export function getHandLimit(state: GameState, player: PlayerState): number {
  let base = state.data.config.base_hand_limit;
  if (
    player.character.advantage.code === 'base_hand_limit' &&
    typeof player.character.advantage.value === 'number'
  ) {
    base = player.character.advantage.value;
  }
  const hitoBonus = getHitoPassiveValue(player, 'hand_limit_mod', 'value');
  return base + hitoBonus;
}

export function recordCardStat(
  state: GameState,
  cardId: string,
  kind: 'played' | 'discarded2to1' | 'discardedHandLimit' | 'discardedOther',
): void {
  const map = state.metrics.cardStats;
  if (!map) return;
  let entry = map[cardId];
  if (!entry) {
    entry = { played: 0, discarded2to1: 0, discardedHandLimit: 0, discardedOther: 0 };
    map[cardId] = entry;
  }
  entry[kind] += 1;
}

/**
 * Roba `count` cartas del mazo principal. Si se agota el mazo, baraja el descarte con el PRNG.
 */
export function drawCards(
  state: GameState,
  player: PlayerState,
  count: number,
  rng: SeededRNG,
  logger: AuditLogger,
  phase: 'setup' | 'system' | 'turn_board' | 'turn_market' | 'turn_cards' | 'turn_end' | 'reaction' = 'turn_cards',
): number {
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    if (state.mainDeck.length === 0) {
      if (state.discardPile.length === 0) {
        state.metrics.deckCompletelyEmptyEvents += 1;
        break;
      }
      state.mainDeck = rng.shuffle([...state.discardPile]);
      state.discardPile = [];
      state.metrics.deckReshuffles += 1;
      logger.log(
        state.round,
        state.currentAge,
        phase,
        null,
        'Rebarajado de mazo',
        `Mazo agotado: se rebarajan ${state.mainDeck.length} cartas del descarte.`,
      );
    }
    const card = state.mainDeck.pop();
    if (!card) break;
    player.hand.push(card);
    drawn += 1;
  }
  return drawn;
}

export function discardCardFromHand(
  state: GameState,
  player: PlayerState,
  cardUid: string,
): boolean {
  const idx = player.hand.findIndex((c) => c.uid === cardUid);
  if (idx === -1) return false;
  const [removed] = player.hand.splice(idx, 1);
  state.discardPile.push(removed);
  return true;
}

/**
 * Comprueba si El Amigo Rata puede ignorar 1 Dinero de un Evento o casilla esta ronda.
 */
export function canUseAmigoRata(player: PlayerState): boolean {
  return (
    player.character.advantage.code === 'ignore_1_D_payment_per_round' &&
    !player.roundFlags.amigoRataUsedThisRound
  );
}
