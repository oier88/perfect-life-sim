import { describe, expect, it } from 'vitest';
import { InteractiveGameSession } from '../engine/interactive/session';
import type {
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
} from '../engine/interactive/types';
import {
  chooseBoardExchangeOrPlanB,
  chooseOverflowResources,
  choosePrimoLejano,
  chooseShieldForThreat,
  isCardPlayableInTurn,
} from '../engine/bot';
import { resolvePerreriaReactionStack } from '../engine/reactions';
import type { ReactionContext } from '../engine/reactions';
import { createTestState, loadRealGameData, loadV131GameData, makeCardInstance } from './helpers';

/**
 * Controlador determinista automatizado para tests del flujo interactivo humano.
 * Registra todos los tipos de decisión solicitados al jugador humano.
 */
function createAutoHumanController(
  onRequest?: (req: DecisionRequest) => void,
): { controller: DecisionController; seenKinds: Set<DecisionRequest['kind']> } {
  const seenKinds = new Set<DecisionRequest['kind']>();

  const controller: DecisionController = {
    async request<K extends DecisionRequest['kind']>(
      req: Extract<DecisionRequest, { kind: K }>,
    ): Promise<DecisionResponseMap[K]> {
      const r: DecisionRequest = req;
      seenKinds.add(r.kind);
      onRequest?.(r);

      switch (r.kind) {
        case 'draft_dream':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'event_shield':
          return r.candidates[0].uid as DecisionResponseMap[K];
        case 'event_payment':
          return { optionIndex: 0, useRata: r.canUseRata } as DecisionResponseMap[K];
        case 'event_crisis_card':
          return r.cards[0].uid as DecisionResponseMap[K];
        case 'optional_criptobro':
          return true as DecisionResponseMap[K];
        case 'strike_movement':
          return (r.canUseRata ? 'use_rata' : r.canPayD ? 'pay_D' : '1d6') as DecisionResponseMap[K];
        case 'roll_dice':
          return true as DecisionResponseMap[K];
        case 'reroll_die':
          return null as DecisionResponseMap[K];
        case 'movement_mod':
          return 0 as DecisionResponseMap[K];
        case 'market_buy': {
          const affordable = r.options.find((o) => o.computed.affordable);
          return (affordable ? affordable.marketIndex : null) as DecisionResponseMap[K];
        }
        case 'board_exchange':
          return (
            r.canExchange
              ? { mode: 'exchange', useRata: r.canUseRata }
              : { mode: 'plan_b_resource', resource: 'D' }
          ) as DecisionResponseMap[K];
        case 'board_hacienda':
          return (r.canUseRata ? 'use_rata' : 'pay_D') as DecisionResponseMap[K];
        case 'board_crisis40':
          return { mode: 'draw' } as DecisionResponseMap[K];
        case 'board_loteria':
          return (r.canAfford ? 'play' : 'skip') as DecisionResponseMap[K];
        case 'card_phase': {
          const playable = r.player.hand.find(
            (c) =>
              c.def.type !== 'pacto' &&
              c.def.id !== 'punalada_trapera' &&
              !r.rejectedPactUids.includes(c.uid),
          );
          if (playable) {
            return { kind: 'play_single', cardUid: playable.uid } as DecisionResponseMap[K];
          }
          return { kind: 'pass' } as DecisionResponseMap[K];
        }
        case 'choose_target':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'propose_pact':
          return 0 as DecisionResponseMap[K];
        case 'respond_pact':
          return true as DecisionResponseMap[K];
        case 'punalada_choice':
          if (r.betrayalPacts.length > 0) {
            return { mode: 'betray', pactUid: r.betrayalPacts[0].uid } as DecisionResponseMap[K];
          }
          if (r.planBTargets.length > 0) {
            return {
              mode: 'plan_b',
              pactUid: r.planBTargets[0].pact.uid,
              victimId: r.planBTargets[0].victim.id,
            } as DecisionResponseMap[K];
          }
          return { mode: 'cancel' } as DecisionResponseMap[K];
        case 'vinted_choice':
          return null as DecisionResponseMap[K];
        case 'gimbros_choice':
          return { partnerId: r.rivals[0].id, bonus: 'SF' } as DecisionResponseMap[K];
        case 'perreria_shield':
          return r.candidates[0].uid as DecisionResponseMap[K];
        case 'primo_lejano':
          return true as DecisionResponseMap[K];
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

  return { controller, seenKinds };
}

describe('Controlador interactivo (Fase 2A: 1 humano vs bots)', () => {
  it('setup 2J retira Alma Libre y Compartir es vivir del draft y completa la partida hasta 65 años', async () => {
    const data = loadRealGameData();
    const offeredDreamIds: string[] = [];
    const { controller, seenKinds } = createAutoHumanController((req) => {
      if (req.kind === 'draft_dream') {
        offeredDreamIds.push(...req.candidates.map((d) => d.id));
      }
    });

    const session = new InteractiveGameSession(
      data,
      {
        playerCount: 2,
        seed: 'interactive-2p-test',
        humanCharacterId: 'coach_linkedin',
        speed: 'instant',
      },
      controller,
      () => {},
    );

    const scores = await session.run();
    expect(scores).toHaveLength(2);
    expect(session.phase).toBe('finished');
    expect(session.state.players[0].character.id).toBe('coach_linkedin');
    expect(offeredDreamIds).toHaveLength(2);
    expect(offeredDreamIds).not.toContain('alma_libre');
    expect(offeredDreamIds).not.toContain('vida_en_pareja');
    expect(seenKinds.has('draft_dream')).toBe(true);
    expect(seenKinds.has('roll_dice')).toBe(true);
    expect(seenKinds.has('card_phase')).toBe(true);
    expect(scores[0].rank).toBe(1);
    expect(scores[0].isWinner).toBe(true);
    expect(scores[0].totalScore).toBeGreaterThanOrEqual(scores[1].totalScore);
  });

  it('setup 4J ejecuta turnos humanos completos, respeta tope de 4 Hitos y produce puntuación final válida', async () => {
    const data = loadRealGameData();
    let cardPhaseCount = 0;
    const { controller, seenKinds } = createAutoHumanController((req) => {
      if (req.kind === 'card_phase') {
        cardPhaseCount += 1;
        // Verificar que isCardPlayableInTurn no falla sobre la mano del humano
        for (const c of req.player.hand) {
          expect(typeof isCardPlayableInTurn(session.state, req.player, c)).toBe('boolean');
        }
      }
    });

    const session = new InteractiveGameSession(
      data,
      {
        playerCount: 4,
        seed: 'interactive-4p-test',
        humanCharacterId: 'tradicional',
        speed: 'instant',
      },
      controller,
      () => {},
    );

    const scores = await session.run();
    expect(scores).toHaveLength(4);
    expect(cardPhaseCount).toBe(8); // 8 rondas completas
    expect(seenKinds.has('draft_dream')).toBe(true);
    expect(seenKinds.has('roll_dice')).toBe(true);
    for (const s of scores) {
      expect(s.hitosCount).toBeLessThanOrEqual(4);
      expect(s.finalResources.D).toBeGreaterThanOrEqual(0);
      expect(s.finalResources.TL).toBeGreaterThanOrEqual(0);
      expect(s.finalResources.SM).toBeGreaterThanOrEqual(0);
      expect(s.finalResources.SF).toBeGreaterThanOrEqual(0);
      expect(s.finalResources.SF).toBeLessThanOrEqual(10);
    }
  });

  it('dispara ventana de reacción con Escudo (perreria_shield / event_shield) en partidas interactivas de 4J', async () => {
    const data = loadRealGameData();
    let reactionTriggered = false;
    let totalShieldsPlayed = 0;

    for (let s = 0; s < 12 && !reactionTriggered; s++) {
      const { controller, seenKinds } = createAutoHumanController();
      const session = new InteractiveGameSession(
        data,
        {
          playerCount: 4,
          seed: `interactive-react-${s}`,
          speed: 'instant',
        },
        controller,
        () => {},
      );
      await session.run();
      if (seenKinds.has('perreria_shield') || seenKinds.has('event_shield')) {
        reactionTriggered = true;
        totalShieldsPlayed = session.state.metrics.shieldsPlayed;
      }
    }

    expect(reactionTriggered).toBe(true);
    expect(totalShieldsPlayed).toBeGreaterThan(0);
  });
});

describe('Fase 2B: Plan B por recurso de casilla y cadenas ilimitadas de rebotes', () => {
  it('Plan B (1_tile_resource_or_1_card) en las 4 zonas de recursos y bloqueo con Contagio de gastroenteritis', () => {
    const data = loadRealGameData();
    const exchangeSpaces = data.board.filter((b) => b.type === 'exchange');
    expect(exchangeSpaces.length).toBe(12);
    for (const sp of exchangeSpaces) {
      expect(sp.params.plan_b).toBe('1_tile_resource_or_1_card');
    }

    // Retrocompatibilidad: v1.3.1 conserva 1_normal_or_1_card
    const v131 = loadV131GameData();
    expect(v131.board.find((b) => b.number === 2)!.params.plan_b).toBe('1_normal_or_1_card');

    const { state } = createTestState(2, 'planb-zones', ['tradicional', 'coach_linkedin'], ['rentista', 'paz_interior']);
    const p0 = state.players[0];
    state.round = 8; // En ronda 8, robar carta vale 0.5 -> siempre prefiere +1 recurso si es legal
    p0.resources = { D: 0, TL: 0, SM: 0, SF: 7 }; // No puede pagar intercambios -> cae a Plan B

    // Una casilla de intercambio por cada uno de los 4 recursos (D, TL, SF, SM)
    const targetResources: Array<'D' | 'TL' | 'SF' | 'SM'> = ['D', 'TL', 'SF', 'SM'];
    for (const expectedRes of targetResources) {
      const sp = state.data.board.find(
        (b) => b.type === 'exchange' && b.params.gain && (b.params.gain as Record<string, number>)[expectedRes] > 0,
      )!;
      const choice = chooseBoardExchangeOrPlanB(
        state,
        p0,
        sp.params.pay as Record<string, number>,
        sp.params.gain as Record<string, number>,
        String(sp.params.plan_b),
      );
      expect(choice.mode).toBe('plan_b_resource');
      expect(choice.resource).toBe(expectedRes);
    }

    // Con Contagio de gastroenteritis activo en una casilla de SF, no puede elegir +1 SF -> elige robar 1 carta
    const gastro = state.data.system_events.find((e) => e.effect_code === 'block_SF_healing_round')!;
    state.activeEvent = gastro;
    const sfSpace = state.data.board.find(
      (b) => b.type === 'exchange' && b.params.gain && (b.params.gain as Record<string, number>).SF > 0,
    )!;
    const blockedChoice = chooseBoardExchangeOrPlanB(
      state,
      p0,
      sfSpace.params.pay as Record<string, number>,
      sfSpace.params.gain as Record<string, number>,
      String(sfSpace.params.plan_b),
    );
    expect(blockedChoice.mode).toBe('plan_b_draw');
  });

  it('cadena de doble rebote de Abogado picapleitos: A -> Puñalada -> B -> Abogado -> A -> Abogado -> B', () => {
    const { state, logger } = createTestState(
      2,
      'double-rebound-abogado',
      ['tradicional', 'coach_linkedin'],
      ['rentista', 'paz_interior'],
    );
    const [pA, pB] = state.players;
    const punalada = makeCardInstance(state.data, 'punalada_trapera', 'pun1');
    const abogadoA = makeCardInstance(state.data, 'abogado_picapleitos', 'abA');
    const abogadoB = makeCardInstance(state.data, 'abogado_picapleitos', 'abB');
    abogadoA.displayName = 'Letra pequeña del contrato';
    abogadoB.displayName = 'Cuñado que estudió Derecho';

    pA.hand = [abogadoA];
    pB.hand = [abogadoB];

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    const res = resolvePerreriaReactionStack(ctx, pA, pB, punalada, false);
    expect(res.cancelled).toBe(false);
    expect(res.reboundCount).toBe(2);
    expect(res.finalAttacker.id).toBe(pA.id);
    expect(res.finalTarget.id).toBe(pB.id);
    expect(pA.hand).toHaveLength(0);
    expect(pB.hand).toHaveLength(0);
  });

  it('cadena de doble rebote de Perrería: A -> Perrería -> B -> Rebote -> A -> Rebote -> B', () => {
    const { state, logger } = createTestState(
      2,
      'double-rebound-perreria',
      ['tradicional', 'coach_linkedin'],
      ['rentista', 'paz_interior'],
    );
    const [pA, pB] = state.players;
    // Perrería de Ocio y Salud + 2 Escudos de rebote de Ocio y Salud (Contagiar el catarro)
    const perreria = state.data.main_deck.find(
      (c) => c.icon === 'ocio_salud' && c.type === 'diablillo',
    )!;
    const reboundDef = state.data.main_deck.find(
      (c) => c.icon === 'ocio_salud' && c.effect_code === 'react_rebound_perreria',
    )!;

    const attackCard = makeCardInstance(state.data, perreria.id, 'atk1');
    const rebA = makeCardInstance(state.data, reboundDef.id, 'rebA');
    const rebB = makeCardInstance(state.data, reboundDef.id, 'rebB');
    pA.hand = [rebA];
    pB.hand = [rebB];

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    const res = resolvePerreriaReactionStack(ctx, pA, pB, attackCard, false);
    expect(res.cancelled).toBe(false);
    expect(res.reboundCount).toBe(2);
    expect(res.finalAttacker.id).toBe(pA.id);
    expect(res.finalTarget.id).toBe(pB.id);
    expect(pA.hand).toHaveLength(0);
    expect(pB.hand).toHaveLength(0);
  });
});
