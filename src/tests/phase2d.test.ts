import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { CardInstance, GameData, NormalResourceKey } from '../engine/types';
import { InteractiveGameSession } from '../engine/interactive/session';
import {
  generateFreshSeed,
  getComboCompatibleUids,
  getLegalHitoPaymentOptions,
  getPactProposalDiagnostics,
  isValidComboSelection,
} from '../engine/interactive/helpers';
import type {
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
} from '../engine/interactive/types';

const dataV132: GameData = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../public/perfect_life_v1.3.2.json'), 'utf8'),
);

function makeController(
  onRequest?: (req: DecisionRequest) => unknown | undefined,
): DecisionController {
  return {
    request: async <K extends DecisionRequest['kind']>(
      req: Extract<DecisionRequest, { kind: K }>,
    ): Promise<DecisionResponseMap[K]> => {
      const r: DecisionRequest = req;
      const override = onRequest?.(r);
      if (override !== undefined) return override as DecisionResponseMap[K];
      switch (r.kind) {
        case 'draft_dream':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'event_shield':
          return null as DecisionResponseMap[K];
        case 'event_payment':
          return { optionIndex: 0, useRata: false } as DecisionResponseMap[K];
        case 'event_crisis_card':
          return r.cards[0].uid as DecisionResponseMap[K];
        case 'optional_criptobro':
          return false as DecisionResponseMap[K];
        case 'strike_movement':
          return '1d6' as DecisionResponseMap[K];
        case 'roll_dice':
          return true as DecisionResponseMap[K];
        case 'reroll_die':
          return null as DecisionResponseMap[K];
        case 'movement_mod':
          return 0 as DecisionResponseMap[K];
        case 'market_buy':
          return null as DecisionResponseMap[K];
        case 'board_exchange':
          return { mode: 'plan_b_draw' } as DecisionResponseMap[K];
        case 'board_hacienda':
          return (r.hasMoney ? 'pay_D' : 'pay_SM') as DecisionResponseMap[K];
        case 'board_crisis40':
          return { mode: 'draw' } as DecisionResponseMap[K];
        case 'board_loteria':
          return 'skip' as DecisionResponseMap[K];
        case 'card_phase':
          return { kind: 'pass' } as DecisionResponseMap[K];
        case 'choose_target':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'propose_pact':
          return null as DecisionResponseMap[K];
        case 'respond_pact':
          return false as DecisionResponseMap[K];
        case 'punalada_choice':
          return { mode: 'cancel' } as DecisionResponseMap[K];
        case 'vinted_choice':
          return null as DecisionResponseMap[K];
        case 'gimbros_choice':
          return { partnerId: r.rivals[0].id, bonus: 'SF' } as DecisionResponseMap[K];
        case 'perreria_shield':
          return null as DecisionResponseMap[K];
        case 'primo_lejano':
          return false as DecisionResponseMap[K];
        case 'overflow_resource':
          return Array.from({ length: r.amount }, () => 'D') as DecisionResponseMap[K];
        case 'turn_end_discard':
          return {
            kind: 'discard',
            cardUids: r.player.hand.slice(0, r.mustDiscard).map((c) => c.uid),
          } as DecisionResponseMap[K];
        case 'pension_reallocate':
          return { ...r.initialResources } as DecisionResponseMap[K];
        case 'round_summary':
        case 'dice_outcome':
        case 'attack_impact':
        case 'notice':
          return true as DecisionResponseMap[K];
      }
    },
  };
}

describe('Phase 2D: Seeds, Mixed Combos, Solo-Pact Re-opening, and Manual Hito Discounts', () => {
  it('generates distinct seeds on consecutive calls', () => {
    const seeds = new Set<string>();
    for (let i = 0; i < 20; i++) {
      seeds.add(generateFreshSeed());
    }
    expect(seeds.size).toBe(20);
  });

  it('allows mixed Bombilla + Perreria and Perreria + Perreria combos of the same icon and prompts targets for each Perreria', async () => {
    let sessionRef: InteractiveGameSession | null = null;
    let playedMixedCombo = false;
    let targetPromptsForCombo = 0;

    const econOpp = dataV132.main_deck.find((c) => c.icon === 'economia' && c.type === 'bombilla' && c.effect_code === 'gain')!;
    const econPerr1 = dataV132.main_deck.find((c) => c.id === 'factura_luz')!;
    const econPerr2 = dataV132.main_deck.find((c) => c.id === 'cena_escote')!;

    const controller = makeController((req) => {
      if (req.kind === 'card_phase' && req.player.id === 0 && !playedMixedCombo && sessionRef) {
        const p0 = sessionRef.state.players[0];
        const cOpp: CardInstance = { uid: 'mix-opp', defId: econOpp.id, def: econOpp, displayName: econOpp.name };
        const cPerr1: CardInstance = { uid: 'mix-p1', defId: econPerr1.id, def: econPerr1, displayName: econPerr1.name };
        const cPerr2: CardInstance = { uid: 'mix-p2', defId: econPerr2.id, def: econPerr2, displayName: econPerr2.name };
        p0.hand = [cOpp, cPerr1, cPerr2];

        // Verify Bombilla + Perreria compatibility
        const compatFromOpp = getComboCompatibleUids(sessionRef.state, p0, cOpp);
        expect(compatFromOpp.has('mix-p1')).toBe(true);
        expect(compatFromOpp.has('mix-p2')).toBe(true);
        expect(isValidComboSelection(sessionRef.state, p0, [cOpp, cPerr1])).toBe(true);
        // Verify Perreria + Perreria compatibility
        expect(isValidComboSelection(sessionRef.state, p0, [cPerr1, cPerr2])).toBe(true);
        // Verify 3-card mixed combo
        expect(isValidComboSelection(sessionRef.state, p0, [cOpp, cPerr1, cPerr2])).toBe(true);

        playedMixedCombo = true;
        return { kind: 'play_combo', cardUids: ['mix-opp', 'mix-p1', 'mix-p2'] };
      }
      if (req.kind === 'choose_target' && req.player.id === 0) {
        if (req.card.uid === 'mix-p1' || req.card.uid === 'mix-p2') {
          targetPromptsForCombo += 1;
        }
        return req.candidates[0].id;
      }
      return undefined;
    });

    const session = new InteractiveGameSession(
      dataV132,
      { playerCount: 3, seed: 'p2d-mixed-combo', humanPlayerId: 0, speed: 'instant' },
      controller,
      () => {},
    );
    sessionRef = session;

    const scores = await session.run();
    expect(scores.length).toBe(3);
    expect(playedMixedCombo).toBe(true);
    expect(targetPromptsForCombo).toBe(2);
    expect(session.state.metrics.combos3).toBeGreaterThanOrEqual(1);
  });

  it('allows opening a new shared Pact of the same type after a solo Pact from Punalada trapera even in 2P', async () => {
    let sessionRef: InteractiveGameSession | null = null;
    let checked = false;

    const pactDef = dataV132.main_deck.find((c) => c.type === 'pacto')!;
    const pactCard: CardInstance = { uid: 'pact-new', defId: pactDef.id, def: pactDef, displayName: pactDef.name };

    const controller = makeController((req) => {
      if (req.kind === 'card_phase' && req.player.id === 0 && !checked && sessionRef) {
        const st = sessionRef.state;
        const p0 = st.players[0];
        const p1 = st.players[1];
        p0.resources = { D: 5, TL: 5, SM: 5, SF: 8 };
        p1.resources = { D: 5, TL: 5, SM: 5, SF: 8 };

        // Simulate solo pact held by p0 after expelling p1 with Puñalada trapera
        st.pacts.push({
          uid: 'solo-pact-1',
          cardId: pactDef.id,
          name: pactDef.name,
          incomeResource: pactDef.params!.income_resource as NormalResourceKey,
          lvl1: Number(pactDef.params!.lvl1 ?? 1),
          lvl2: Number(pactDef.params!.lvl2 ?? 2),
          level: 1,
          members: [p0.id], // Solo pact!
          blockedNextRound: [],
        });

        const diag = getPactProposalDiagnostics(st, p0, pactCard);
        expect(diag.blockedReason).toBeNull();
        expect(diag.proposals.length).toBeGreaterThan(0);
        expect(diag.proposals[0].partner.id).toBe(p1.id);
        expect(diag.proposals[0].isUpgradeLvl2).toBe(false); // Must open a NEW shared Level 1 pact, not upgrade solo pact

        // Also verify that if a SHARED Level 2 pact already exists with p1, it IS blocked with explicit reason
        st.pacts.push({
          uid: 'shared-lvl2-pact',
          cardId: pactDef.id,
          name: pactDef.name,
          incomeResource: pactDef.params!.income_resource as NormalResourceKey,
          lvl1: Number(pactDef.params!.lvl1 ?? 1),
          lvl2: Number(pactDef.params!.lvl2 ?? 2),
          level: 2,
          members: [p0.id, p1.id],
          blockedNextRound: [],
        });
        const diagLvl2 = getPactProposalDiagnostics(st, p0, pactCard);
        expect(diagLvl2.proposals.length).toBe(0);
        expect(diagLvl2.partnerReasons.some((r) => r.reason.includes('Nivel 2'))).toBe(true);

        checked = true;
      }
      return undefined;
    });

    const session = new InteractiveGameSession(
      dataV132,
      { playerCount: 2, seed: 'p2d-solo-pact-2p', humanPlayerId: 0, speed: 'instant' },
      controller,
      () => {},
    );
    sessionRef = session;

    await session.run();
    expect(checked).toBe(true);
  });

  it('lets El Tradicional manually choose which resource to discount on a multi-resource Hogar Hito', async () => {
    let sessionRef: InteractiveGameSession | null = null;
    let verifiedDiscountChoice = false;

    // Pick a Hogar Hito whose cost has at least 2 different resources (e.g. D and TL or SM)
    const multiHogar = dataV132.hitos.find(
      (h) => h.tags.includes('hogar') && Object.values(h.cost).filter((v) => (v ?? 0) > 0).length >= 2,
    )!;
    expect(multiHogar).toBeDefined();

    const controller = makeController((req) => {
      if (req.kind === 'card_phase' && req.player.id === 0 && !verifiedDiscountChoice && sessionRef) {
        const st = sessionRef.state;
        const p0 = st.players[0];
        p0.resources = { D: 6, TL: 6, SM: 6, SF: 8 };

        const payOpts = getLegalHitoPaymentOptions(st, p0, multiHogar, false);
        expect(payOpts.discountsCount).toBeGreaterThanOrEqual(1);
        expect(payOpts.discountSources.some((s) => s.includes('El Tradicional'))).toBe(true);
        // Must have >= 2 distinct legal cost splits (one saving each resource type)
        expect(payOpts.legalCosts.length).toBeGreaterThanOrEqual(2);
        verifiedDiscountChoice = true;
      }
      return undefined;
    });

    const tradicionalChar = dataV132.characters.find((c) => c.advantage.code === 'hogar_discount')!;

    const session = new InteractiveGameSession(
      dataV132,
      {
        playerCount: 2,
        seed: 'p2d-tradicional-discount',
        humanCharacterId: tradicionalChar.id,
        humanPlayerId: 0,
        speed: 'instant',
      },
      controller,
      () => {},
    );
    sessionRef = session;

    await session.run();
    expect(verifiedDiscountChoice).toBe(true);
  });
});
