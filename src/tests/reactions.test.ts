import { describe, expect, it } from 'vitest';
import {
  resolvePerreriaReactionStack,
  resolvePrimoLejanoReactions,
} from '../engine/reactions';
import type { ReactionContext } from '../engine/reactions';
import { chooseOverflowResources, choosePrimoLejano, chooseShieldForThreat } from '../engine/bot';
import { playSingleCard } from '../engine/cards';
import { createTestState, makeCardInstance } from './helpers';

describe('Pila de reacciones, rebotes ilimitados y Primo lejano', () => {
  it('encadena rebotes múltiples de Puñalada trapera con Abogado picapleitos', () => {
    const { state, logger } = createTestState(2, 'rebound-chain');
    const p0 = state.players[0];
    const p1 = state.players[1];

    // P0 tiene 1 Abogado, P1 tiene 2 Abogados -> P0 apuñala a P1 -> P1 rebota -> P0 rebota -> P1 rebota (3 rebotes)
    p0.hand = [makeCardInstance(state.data, 'abogado_picapleitos', 'a0')];
    p1.hand = [
      makeCardInstance(state.data, 'abogado_picapleitos', 'a1'),
      makeCardInstance(state.data, 'abogado_picapleitos', 'a2'),
    ];

    const punalada = makeCardInstance(state.data, 'punalada_trapera', 'p1');
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    const res = resolvePerreriaReactionStack(ctx, p0, p1, punalada, false);
    expect(res.cancelled).toBe(false);
    expect(res.reboundCount).toBe(3);
    expect(res.finalAttacker.id).toBe(p1.id);
    expect(res.finalTarget.id).toBe(p0.id);
    expect(state.metrics.reboundsTriggered).toBe(3);
    expect(state.metrics.shieldsPlayed).toBe(3);
  });

  it('anula el Plan B de Puñalada trapera con Abogado picapleitos sin rebotar robo (Punto 5.1)', () => {
    const { state, rng, logger } = createTestState(3, 'punalada-planb-cancel');
    const p0 = state.players[0]; // sin pactos
    const p1 = state.players[1]; // en pacto con p2, tiene Abogado
    const p2 = state.players[2];

    p0.resources = { D: 2, TL: 2, SM: 2, SF: 10 };
    p1.resources = { D: 5, TL: 2, SM: 2, SF: 10 };
    p2.resources = { D: 1, TL: 2, SM: 2, SF: 10 };

    state.pacts.push({
      uid: 'pact_1',
      cardId: 'startup_garaje',
      name: 'Startup en el garaje',
      incomeResource: 'D',
      lvl1: 1,
      lvl2: 2,
      level: 2,
      members: [p1.id, p2.id],
      blockedNextRound: [],
    });

    const punalada = makeCardInstance(state.data, 'punalada_trapera', 'pb');
    p0.hand = [punalada];
    p1.hand = [makeCardInstance(state.data, 'abogado_picapleitos', 'ab')];
    p2.hand = [];

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    playSingleCard(state, p0, punalada, rng, logger, ctx);

    // P1 anuló el Plan B con su Abogado -> nadie pierde ni gana Dinero
    expect(p0.resources.D).toBe(2);
    expect(p1.resources.D).toBe(5);
    expect(state.metrics.punaladasPlanB).toBe(0);
    expect(state.metrics.shieldsPlayed).toBe(1);
  });

  it('rebota Perrería de Vivienda y permite anularla con Seguro del hogar ganando +1 D', () => {
    const { state, logger } = createTestState(2, 'vivienda-rebound-cancel');
    const p0 = state.players[0];
    const p1 = state.players[1];
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 10 };

    // P0 lanza Vecino con taladro -> P1 rebota con Volverse a casa de los padres -> P0 anula con Seguro del hogar (+1 D)
    p0.hand = [makeCardInstance(state.data, 'seguro_hogar', 'sh0')];
    p1.hand = [makeCardInstance(state.data, 'casa_padres', 'cp1')];
    const taladro = makeCardInstance(state.data, 'vecino_taladro', 'vt');

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    const res = resolvePerreriaReactionStack(ctx, p0, p1, taladro, false);
    expect(res.cancelled).toBe(true);
    expect(res.reboundCount).toBe(1);
    expect(p0.resources.D).toBe(3); // +1 D de Seguro del hogar
  });

  it('aplica Primo lejano robando 2 D cuando un rival iba a ganar 3 D con Herencia de la tía abuela', () => {
    const { state, logger } = createTestState(2, 'primo-lejano');
    const p0 = state.players[0];
    const p1 = state.players[1];
    p1.resources = { D: 1, TL: 2, SM: 2, SF: 10 };
    p1.hand = [makeCardInstance(state.data, 'primo_lejano', 'pl1')];

    const herencia = makeCardInstance(state.data, 'herencia_tia', 'ht');
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    const remaining = resolvePrimoLejanoReactions(ctx, p0, herencia, 3);
    expect(remaining).toBe(1);
    expect(p1.resources.D).toBe(3);
    expect(p1.hand.length).toBe(0);
  });
});
