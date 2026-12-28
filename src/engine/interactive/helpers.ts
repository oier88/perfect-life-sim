import type {
  CardIcon,
  CardInstance,
  CardType,
  GameState,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerState,
  ResourceKey,
} from '../types';
import type { PactProposalPlan } from '../bot';
import { isCardPlayableInTurn } from '../bot';
import {
  canAfford,
  hasHitoPassive,
  isSfHealingBlocked,
  NORMAL_RESOURCES,
} from '../resources';
import type { CardTextsData } from './types';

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

export function formatPartialResourcesFull(res: PartialResources): string {
  const parts: string[] = [];
  for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
    const v = res[k];
    if (v && v !== 0) {
      parts.push(`${v > 0 ? '' : ''}${Math.abs(v)} ${RESOURCE_LABELS[k]}`);
    }
  }
  return parts.length > 0 ? parts.join(' + ') : 'Gratis';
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
 * Devuelve todas las propuestas legales de Pacto (socio + reparto de coste de entrada + tasa de El Amigo Rata)
 * para que el jugador humano elija explícitamente.
 */
export function getLegalPactProposals(
  state: GameState,
  proposer: PlayerState,
  card: CardInstance,
): PactProposalPlan[] {
  if (state.activeEvent?.effect_code === 'block_new_pacts_and_pact_income_plus_1') {
    return [];
  }
  const entryCost = card.def.params?.entry_cost as [NormalResourceKey, NormalResourceKey] | undefined;
  if (!entryCost || entryCost.length < 2) return [];

  const splits: Array<[NormalResourceKey, NormalResourceKey]> =
    entryCost[0] === entryCost[1]
      ? [[entryCost[0], entryCost[1]]]
      : [
          [entryCost[0], entryCost[1]],
          [entryCost[1], entryCost[0]],
        ];

  const proposals: PactProposalPlan[] = [];
  const n = state.players.length;
  const proposerIdx = state.players.findIndex((p) => p.id === proposer.id);

  for (let offset = 1; offset < n; offset++) {
    const partner = state.players[(proposerIdx + offset) % n];

    for (const [pPay, oPay] of splits) {
      const pCostBase: PartialResources = { [pPay]: 1 };
      const oCostBase: PartialResources = { [oPay]: 1 };

      const pExtraOptions: Array<NormalResourceKey | undefined> =
        proposer.character.weakness.code === 'pact_entry_tax' ? ['TL', 'SM'] : [undefined];
      const oExtraOptions: Array<NormalResourceKey | undefined> =
        partner.character.weakness.code === 'pact_entry_tax' ? ['TL', 'SM'] : [undefined];

      for (const pExtra of pExtraOptions) {
        const pTotal: PartialResources = { ...pCostBase };
        if (pExtra) pTotal[pExtra] = (pTotal[pExtra] ?? 0) + 1;
        if (!canAfford(proposer, pTotal)) continue;

        for (const oExtra of oExtraOptions) {
          const oTotal: PartialResources = { ...oCostBase };
          if (oExtra) oTotal[oExtra] = (oTotal[oExtra] ?? 0) + 1;
          if (!canAfford(partner, oTotal)) continue;

          const existing = proposals.find(
            (pr) =>
              pr.partner.id === partner.id &&
              pr.proposerResource === pPay &&
              pr.partnerResource === oPay &&
              pr.proposerExtraTax === pExtra,
          );
          if (existing) continue;

          proposals.push({
            partner,
            proposerResource: pPay,
            partnerResource: oPay,
            proposerExtraTax: pExtra,
            partnerExtraTax: oExtra,
            score: 0,
          });
        }
      }
    }
  }

  return proposals;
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
