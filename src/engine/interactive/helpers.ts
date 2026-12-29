import type {
  CardIcon,
  CardInstance,
  CardType,
  GameState,
  HitoDef,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerState,
  ResourceKey,
} from '../types';
import type { PactProposalPlan } from '../bot';
import { isCardPlayableInTurn, isHitoBannedForPlayer } from '../bot';
import {
  canAfford,
  canBuyMoreHitos,
  getHitoPassiveValue,
  hasHitoPassive,
  isInflationActiveForPlayer,
  isSfHealingBlocked,
  NORMAL_RESOURCES,
} from '../resources';
import type { CardTextsData, HitoPaymentChoice } from './types';

export const RESOURCE_LABELS: Record<ResourceKey, string> = {
  D: 'Dinero',
  TL: 'Tiempo Libre',
  SM: 'Salud Mental',
  SF: 'Salud Física',
};

export const ICON_LABELS: Record<CardIcon, string> = {
  contratos: 'Contratos',
  economia: 'Economía',
  vivienda: 'Vivienda',
  ocio_salud: 'Ocio y Salud',
  relaciones: 'Relaciones',
};

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  bombilla: 'Oportunidad',
  diablillo: 'Perrería',
  escudo: 'Escudo',
  pacto: 'Pacto',
};

/**
 * Generates a fresh cryptographic/high-entropy seed so two consecutive games
 * never repeat the same character, secret dreams, or deck order.
 */
export function generateFreshSeed(): string {
  try {
    if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(2);
      globalThis.crypto.getRandomValues(buf);
      const hex = `${buf[0].toString(36)}-${buf[1].toString(36)}`;
      return `pl-${hex}`;
    }
  } catch {
    // fallback below
  }
  const mix = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  return `pl-${mix.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function formatPartialResourcesFull(res: PartialResources): string {
  const parts: string[] = [];
  for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    const v = res[k];
    if (v && v !== 0) {
      parts.push(`${Math.abs(v)} ${RESOURCE_LABELS[k]}`);
    }
  }
  return parts.length > 0 ? parts.join(' + ') : 'Gratis';
}

export function formatSignedDeltaFull(delta: PartialResources): string {
  const parts: string[] = [];
  for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    const v = delta[k];
    if (v && v !== 0) {
      parts.push(`${v > 0 ? '+' : ''}${v} ${RESOURCE_LABELS[k]}`);
    }
  }
  return parts.length > 0 ? parts.join(', ') : 'Sin cambio';
}

export function formatDiceTableFromOutcomes(
  outcomes: Record<string, PartialResources & { draw?: number }> | undefined,
): string[] {
  if (!outcomes) return [];
  const lines: string[] = [];
  for (const [range, raw] of Object.entries(outcomes)) {
    const { draw, ...resDelta } = raw;
    const parts: string[] = [];
    for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
      const v = resDelta[k];
      if (v && v !== 0) {
        parts.push(`${v > 0 ? '+' : ''}${v} ${RESOURCE_LABELS[k]}`);
      }
    }
    if (draw && draw > 0) {
      parts.push(`+${draw} carta${draw > 1 ? 's' : ''}`);
    }
    lines.push(`${range}: ${parts.length > 0 ? parts.join(', ') : 'Sin efecto'}`);
  }
  return lines;
}

export function getCardTextInfo(
  texts: CardTextsData | null,
  card: CardInstance,
): { title: string; mechanic: string; flavor: string } {
  const entry = texts?.main_deck?.[card.defId];
  if (!entry) {
    return {
      title: card.displayName,
      mechanic: card.def.effect_code ?? card.def.type,
      flavor: '',
    };
  }
  if (entry.variants && entry.variants.length > 0) {
    const matched = entry.variants.find((v) => v.name === card.displayName) ?? entry.variants[0];
    return {
      title: card.displayName,
      mechanic: entry.mechanic,
      flavor: matched.flavor,
    };
  }
  return {
    title: card.displayName,
    mechanic: entry.mechanic,
    flavor: entry.flavor ?? '',
  };
}

export function canUseHuertoNow(state: GameState, player: PlayerState): boolean {
  return (
    hasHitoPassive(player, 'discard_1_for_1_SF_if_lt_10') &&
    !player.roundFlags.huertoUsedThisRound &&
    player.resources.SF < state.data.config.sf_cap &&
    !isSfHealingBlocked(state, player) &&
    player.hand.length > 0
  );
}

export function canUseCriptobroNow(player: PlayerState): boolean {
  return (
    player.character.advantage.code === 'gamble_1d6_once_per_round' &&
    !player.roundFlags.criptobroUsedThisRound &&
    player.resources.D >= 1
  );
}

/**
 * Computes all distinct affordable payment combinations for buying a Hito,
 * allowing human players to explicitly pick which resource(s) to discount
 * (El Tradicional, Hipoteca a tipo fijo, Black Friday, Casilla 1 exacta, La Hippie).
 */
export function getLegalHitoPaymentOptions(
  state: GameState,
  player: PlayerState,
  hito: HitoDef,
  exactMarketDiscount = false,
): {
  baseCost: Record<NormalResourceKey, number>;
  discountsCount: number;
  discountSources: string[];
  legalCosts: HitoPaymentChoice[];
} {
  const baseCost: Record<NormalResourceKey, number> = {
    D: hito.cost.D ?? 0,
    TL: hito.cost.TL ?? 0,
    SM: hito.cost.SM ?? 0,
  };

  if (
    player.character.weakness.code === 'lvl2_money_hito_surcharge' &&
    hito.level === 2 &&
    (hito.cost.D ?? 0) > 0
  ) {
    baseCost.D += Number(player.character.weakness.extra_D ?? 1);
  }
  if (isInflationActiveForPlayer(state, player)) {
    baseCost.D += 1;
  }

  let discounts = 0;
  const discountSources: string[] = [];
  if (player.character.advantage.code === 'hogar_discount' && hito.tags.includes('hogar')) {
    const val = Number(player.character.advantage.value ?? 1);
    discounts += val;
    discountSources.push(`El Tradicional (-${val} en Hogar)`);
  }
  if (hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')) {
    const val = getHitoPassiveValue(player, 'immune_inflacion_and_hito_discount_any', 'value') || 1;
    discounts += val;
    discountSources.push(`Hipoteca a tipo fijo (-${val})`);
  }
  if (
    state.activeEvent?.effect_code === 'hitos_discount_1_round' &&
    !player.roundFlags.ignoresCurrentEvent
  ) {
    discounts += 1;
    discountSources.push('Black Friday (-1)');
  }
  if (exactMarketDiscount) {
    const val = Number(state.data.board[0]?.params?.exact_discount ?? 1);
    discounts += val;
    discountSources.push(`Caída exacta en Casilla 1 (-${val})`);
  }

  if (!canBuyMoreHitos(state, player) || isHitoBannedForPlayer(player, hito)) {
    return { baseCost, discountsCount: discounts, discountSources, legalCosts: [] };
  }

  const canHippieSub = player.character.advantage.code === 'hito_substitute_1_D';
  const seen = new Map<string, HitoPaymentChoice>();

  function recordCandidate(c: Record<NormalResourceKey, number>, hippieSub?: NormalResourceKey): void {
    if (!canAfford(player, c)) return;
    const key = `${c.D}-${c.TL}-${c.SM}-${hippieSub ?? ''}`;
    if (seen.has(key)) return;
    const saved: PartialResources = {};
    for (const k of NORMAL_RESOURCES) {
      const diff = baseCost[k] - c[k];
      if (diff > 0) saved[k] = diff;
    }
    seen.set(key, {
      cost: { ...c },
      usedHippieSub: hippieSub,
      savedBreakdown: saved,
    });
  }

  function applyDiscounts(c: Record<NormalResourceKey, number>, rem: number): void {
    if (rem <= 0 || (c.D === 0 && c.TL === 0 && c.SM === 0)) {
      recordCandidate(c);
      if (canHippieSub && c.D > 0) {
        const subOptions = (player.character.advantage.with as NormalResourceKey[]) ?? ['TL', 'SM'];
        for (const sub of subOptions) {
          const alt = { ...c, D: c.D - 1, [sub]: c[sub] + 1 };
          recordCandidate(alt, sub);
        }
      }
      return;
    }
    for (const key of NORMAL_RESOURCES) {
      if (c[key] > 0) {
        applyDiscounts({ ...c, [key]: c[key] - 1 }, rem - 1);
      }
    }
  }

  applyDiscounts(baseCost, discounts);

  return {
    baseCost,
    discountsCount: discounts,
    discountSources,
    legalCosts: Array.from(seen.values()),
  };
}

export interface PactProposalWithMeta extends PactProposalPlan {
  isUpgradeLvl2: boolean;
}

export interface PactProposalDiagnostics {
  proposals: PactProposalWithMeta[];
  blockedReason: string | null;
  partnerReasons: Array<{ partnerLabel: string; reason: string }>;
}

/**
 * Devuelve todas las propuestas legales de Pacto + diagnósticos explícitos de por qué
 * no se puede proponer el Pacto o por qué un socio concreto no está disponible.
 * Regla clave: un Pacto en solitario (members.length === 1 tras Puñalada) NO bloquea
 * abrir un nuevo Pacto compartido del mismo tipo con otro jugador (incluso en 2J).
 */
export function getPactProposalDiagnostics(
  state: GameState,
  proposer: PlayerState,
  card: CardInstance,
): PactProposalDiagnostics {
  if (state.activeEvent?.effect_code === 'block_new_pacts_and_pact_income_plus_1') {
    return {
      proposals: [],
      blockedReason: `Evento "${state.activeEvent.name}" activo: no se pueden abrir ni mejorar Pactos esta ronda.`,
      partnerReasons: [],
    };
  }
  const entryCost = card.def.params?.entry_cost as [NormalResourceKey, NormalResourceKey] | undefined;
  if (!entryCost || entryCost.length < 2) {
    return { proposals: [], blockedReason: 'Esta carta de Pacto no tiene coste de entrada válido.', partnerReasons: [] };
  }

  const splits: Array<[NormalResourceKey, NormalResourceKey]> =
    entryCost[0] === entryCost[1]
      ? [[entryCost[0], entryCost[1]]]
      : [
          [entryCost[0], entryCost[1]],
          [entryCost[1], entryCost[0]],
        ];

  const pExtraOptions: Array<NormalResourceKey | undefined> =
    proposer.character.weakness.code === 'pact_entry_tax' ? ['TL', 'SM'] : [undefined];

  // Check if proposer can afford ANY split at all
  let proposerCanAffordAny = false;
  for (const [pPay] of splits) {
    for (const pExtra of pExtraOptions) {
      const pTotal: PartialResources = { [pPay]: 1 };
      if (pExtra) pTotal[pExtra] = (pTotal[pExtra] ?? 0) + 1;
      if (canAfford(proposer, pTotal)) proposerCanAffordAny = true;
    }
  }
  if (!proposerCanAffordAny) {
    return {
      proposals: [],
      blockedReason: `No tienes recursos suficientes para pagar tu parte del coste de entrada (${RESOURCE_LABELS[entryCost[0]]} / ${RESOURCE_LABELS[entryCost[1]]}${proposer.character.weakness.code === 'pact_entry_tax' ? ' + tasa extra de El Amigo Rata' : ''}).`,
      partnerReasons: [],
    };
  }

  const proposals: PactProposalWithMeta[] = [];
  const partnerReasons: Array<{ partnerLabel: string; reason: string }> = [];
  const n = state.players.length;
  const proposerIdx = state.players.findIndex((p) => p.id === proposer.id);

  for (let offset = 1; offset < n; offset++) {
    const partner = state.players[(proposerIdx + offset) % n];

    // Check shared pacts ONLY (members.length === 2). Solo pacts after Puñalada NEVER block a new shared pact.
    const existingSharedSamePair = state.pacts.find(
      (p) =>
        p.cardId === card.defId &&
        p.members.length === 2 &&
        p.members.includes(proposer.id) &&
        p.members.includes(partner.id),
    );
    if (existingSharedSamePair && existingSharedSamePair.level >= 2) {
      partnerReasons.push({
        partnerLabel: `${partner.label} (${partner.character.name})`,
        reason: 'Ya tenéis este Pacto al máximo (Nivel 2).',
      });
      continue;
    }

    const isUpgradeLvl2 = Boolean(existingSharedSamePair && existingSharedSamePair.level === 1);
    const oExtraOptions: Array<NormalResourceKey | undefined> =
      partner.character.weakness.code === 'pact_entry_tax' ? ['TL', 'SM'] : [undefined];

    let addedForPartner = false;
    for (const [pPay, oPay] of splits) {
      const pCostBase: PartialResources = { [pPay]: 1 };
      const oCostBase: PartialResources = { [oPay]: 1 };

      for (const pExtra of pExtraOptions) {
        const pTotal: PartialResources = { ...pCostBase };
        if (pExtra) pTotal[pExtra] = (pTotal[pExtra] ?? 0) + 1;
        if (!canAfford(proposer, pTotal)) continue;

        for (const oExtra of oExtraOptions) {
          const oTotal: PartialResources = { ...oCostBase };
          if (oExtra) oTotal[oExtra] = (oTotal[oExtra] ?? 0) + 1;
          if (!canAfford(partner, oTotal)) continue;

          const dup = proposals.find(
            (pr) =>
              pr.partner.id === partner.id &&
              pr.proposerResource === pPay &&
              pr.partnerResource === oPay &&
              pr.proposerExtraTax === pExtra,
          );
          if (dup) continue;

          proposals.push({
            partner,
            proposerResource: pPay,
            partnerResource: oPay,
            proposerExtraTax: pExtra,
            partnerExtraTax: oExtra,
            score: 0,
            isUpgradeLvl2,
          });
          addedForPartner = true;
        }
      }
    }

    if (!addedForPartner) {
      partnerReasons.push({
        partnerLabel: `${partner.label} (${partner.character.name})`,
        reason: 'No tiene recursos suficientes para pagar su parte del coste de entrada.',
      });
    }
  }

  return {
    proposals,
    blockedReason:
      proposals.length === 0
        ? 'Ningún rival puede firmar o mejorar este Pacto ahora mismo.'
        : null,
    partnerReasons,
  };
}

export function getLegalPactProposals(
  state: GameState,
  proposer: PlayerState,
  card: CardInstance,
): PactProposalWithMeta[] {
  return getPactProposalDiagnostics(state, proposer, card).proposals;
}

/**
 * Devuelve las opciones legales de Puñalada trapera (traicionar pacto compartido o Plan B de robo de renta).
 */
export function getLegalPunaladaOptions(
  state: GameState,
  player: PlayerState,
): {
  betrayalPacts: PactInstance[];
  planBTargets: Array<{ pact: PactInstance; victim: PlayerState; share: number }>;
} {
  const betrayalPacts = state.pacts.filter(
    (p) => p.members.includes(player.id) && p.members.length >= 2,
  );
  const planBTargets: Array<{ pact: PactInstance; victim: PlayerState; share: number }> = [];
  const hasAnyActivePact = state.pacts.some((p) => p.members.includes(player.id));
  const blockedByWeakness =
    player.character.weakness.code === 'cannot_use_punalada_plan_b_or_econ_dice_cards';

  if (!hasAnyActivePact && !blockedByWeakness) {
    for (const pact of state.pacts) {
      if (pact.members.includes(player.id)) continue;
      const share = pact.level === 2 ? pact.lvl2 : pact.lvl1;
      for (const mId of pact.members) {
        const victim = state.players.find((p) => p.id === mId);
        if (victim) {
          planBTargets.push({ pact, victim, share });
        }
      }
    }
  }

  return { betrayalPacts, planBTargets };
}

/**
 * Comprueba si un conjunto de 2 o 3 cartas seleccionadas forma un Combo legal en este turno.
 */
export function isValidComboSelection(
  state: GameState,
  player: PlayerState,
  cards: CardInstance[],
): boolean {
  if (!state.data.config.combo_rules.allowed_sizes.includes(cards.length)) return false;
  const icon = cards[0].def.icon;
  return cards.every((c) => c.def.icon === icon && isCardPlayableInTurn(state, player, c));
}

/**
 * Devuelve los UIDs de cartas en mano que pueden combinar en un Combo con `anchorCard`.
 */
export function getComboCompatibleUids(
  state: GameState,
  player: PlayerState,
  anchorCard: CardInstance,
): Set<string> {
  const result = new Set<string>();
  if (!isCardPlayableInTurn(state, player, anchorCard)) return result;
  for (const c of player.hand) {
    if (c.uid !== anchorCard.uid && c.def.icon === anchorCard.def.icon && isCardPlayableInTurn(state, player, c)) {
      result.add(c.uid);
    }
  }
  return result;
}

export function getNormalResourcesList(): readonly NormalResourceKey[] {
  return NORMAL_RESOURCES;
}
