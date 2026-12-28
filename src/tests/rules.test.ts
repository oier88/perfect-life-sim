import { describe, expect, it } from 'vitest';
import { validateGameData } from '../engine/validator';
import {
  filterValidPaymentOptions,
  gainResource,
  getHandLimit,
  loseResource,
} from '../engine/resources';
import { computeEffectiveHitoCost } from '../engine/bot';
import { resolveSystemPhase } from '../engine/events';
import type { ReactionContext } from '../engine/reactions';
import { chooseOverflowResources, choosePrimoLejano, chooseShieldForThreat } from '../engine/bot';
import { createTestState, giveHito, loadRealGameData, makeCardInstance } from './helpers';

describe('Validación de datos y reglas base', () => {
  it('valida exactamente los conteos de perfect_life_v1.3.json (92/20/24/16/12/10)', () => {
    const data = loadRealGameData();
    const report = validateGameData(data);

    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.counts.board).toBe(20);
    expect(report.counts.characters).toBe(10);
    expect(report.counts.secret_dreams).toBe(12);
    expect(report.counts.hitos).toBe(24);
    expect(report.counts.system_events).toBe(16);
    expect(report.counts.deck_total_cards).toBe(92);
  });

  it('aplica suelo absoluto en 0 al perder más recursos de los disponibles', () => {
    const { state } = createTestState(2, 'floor-0');
    const p = state.players[0];
    p.resources = { D: 1, TL: 0, SM: 2, SF: 1 };

    expect(loseResource(p, 'D', 5)).toBe(1);
    expect(p.resources.D).toBe(0);
    expect(loseResource(p, 'TL', 2)).toBe(0);
    expect(p.resources.TL).toBe(0);
    expect(loseResource(p, 'SF', 4)).toBe(1);
    expect(p.resources.SF).toBe(0);
  });

  it('aplica tope en 10 de Salud Física con desborde 1:1 y excepción sin desborde en Huerto urbano', () => {
    const { state } = createTestState(2, 'sf-overflow', ['tradicional', 'criptobro'], ['rentista', 'paz_interior']);
    const p = state.players[0];
    p.resources = { D: 2, TL: 2, SM: 2, SF: 9 };

    // Ganar +3 SF desde 9: +1 SF llega a 10, +2 desbordan a Dinero (El Rentista)
    const res = gainResource(state, p, 'SF', 3, {
      allowSfOverflow: true,
      chooseOverflow: chooseOverflowResources,
    });
    expect(p.resources.SF).toBe(10);
    expect(res.actualGained.SF).toBe(1);
    expect(res.overflowed.D).toBe(2);
    expect(p.resources.D).toBe(4);

    // Con allowSfOverflow: false (Huerto urbano), en 10 no desborda
    const resNoOverflow = gainResource(state, p, 'SF', 1, {
      allowSfOverflow: false,
      chooseOverflow: chooseOverflowResources,
    });
    expect(p.resources.SF).toBe(10);
    expect(resNoOverflow.actualGained.SF).toBeUndefined();
    expect(Object.keys(resNoOverflow.overflowed)).toHaveLength(0);
  });

  it('respeta la regla de pagos opcionales (no elegir opción descubierta si puedes cubrir otra)', () => {
    const { state } = createTestState(2, 'optional-pay');
    const p = state.players[0];
    p.resources = { D: 0, TL: 3, SM: 2, SF: 10 };

    const valid = filterValidPaymentOptions(p, [{ D: 1 }, { SM: 1 }]);
    expect(valid).toEqual([{ SM: 1 }]);

    // Si no puede cubrir ninguna, devuelve todas
    p.resources = { D: 0, TL: 0, SM: 0, SF: 10 };
    const noneValid = filterValidPaymentOptions(p, [{ D: 1 }, { SM: 1 }]);
    expect(noneValid).toHaveLength(2);
  });

  it('aplica recursos iniciales especiales para La Hippie y La Fiestera y límite de mano de El Coach', () => {
    const { state } = createTestState(
      3,
      'chars-start',
      ['hippie', 'fiestera', 'coach_linkedin'],
      ['rentista', 'alma_libre', 'paz_interior'],
    );
    expect(state.players[0].resources).toEqual({ D: 0, TL: 3, SM: 3, SF: 10 });
    expect(state.players[1].resources).toEqual({ D: 2, TL: 2, SM: 2, SF: 8 });
    expect(getHandLimit(state, state.players[2])).toBe(6);

    giveHito(state.data, state.players[2], 'grupo_whatsapp');
    expect(getHandLimit(state, state.players[2])).toBe(7);
  });

  it('aplica Inflación galopante (+1 D incluso en Hitos sin D) y sustitución de La Hippie', () => {
    const { state } = createTestState(2, 'inflation', ['hippie', 'tradicional'], ['rentista', 'paz_interior']);
    const hippie = state.players[0];
    hippie.resources = { D: 0, TL: 4, SM: 2, SF: 10 };

    const inflacion = state.data.system_events.find((e) => e.id === 'inflacion')!;
    state.activeEvent = inflacion;

    const huerto = state.data.hitos.find((h) => h.id === 'huerto_urbano')!; // Coste base: 3 TL (0 D)
    const computed = computeEffectiveHitoCost(state, hippie, huerto, false);
    // Inflación añade +1 D -> coste 1 D + 3 TL -> La Hippie sustituye 1 D por 1 TL o 1 SM
    expect(computed.affordable).toBe(true);
    expect(computed.cost.D).toBe(0);
    expect(computed.cost.TL + computed.cost.SM).toBe(4);
    expect(computed.usedHippieSub).toBeDefined();
  });

  it('aplica Derrama en la comunidad conservando fichas si D+SM < 2 y descartando 1 carta (Punto 8)', () => {
    const { state, rng, logger } = createTestState(2, 'derrama-test', ['tradicional', 'coach_linkedin']);
    const p0 = state.players[0];
    const p1 = state.players[1];

    p0.resources = { D: 1, TL: 2, SM: 0, SF: 10 }; // D+SM = 1 < 2 -> conserva 1 D y descarta 1 carta
    p0.hand = [makeCardInstance(state.data, 'herencia_tia', 'd1')];
    p1.resources = { D: 1, TL: 2, SM: 2, SF: 10 }; // D+SM = 3 >= 2 -> paga 1 D y 1 SM
    p1.hand = [];

    const derrama = state.data.system_events.find((e) => e.id === 'derrama')!;
    state.round = 2;
    state.eventDeck = [derrama];

    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    resolveSystemPhase(state, rng, logger, reactionCtx);

    expect(p0.resources.D).toBe(1);
    expect(p0.resources.SM).toBe(0);
    expect(p0.hand.length).toBe(0);

    expect(p1.resources.D).toBe(0);
    expect(p1.resources.SM).toBe(1);
  });

  it('permite jugar Abogado picapleitos (Plan B) al revelarse un Evento en Fase 1 ganando +1 D (Punto 5.2)', () => {
    const { state, rng, logger } = createTestState(2, 'abogado-f1', ['tradicional', 'coach_linkedin']);
    const p0 = state.players[0];
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 10 };
    p0.hand = [makeCardInstance(state.data, 'abogado_picapleitos', 'ab1')];

    const boda = state.data.system_events.find((e) => e.id === 'boda_primo')!; // -1 D, -1 TL
    state.round = 2;
    state.eventDeck = [boda];

    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    resolveSystemPhase(state, rng, logger, reactionCtx);

    // P0 usó Abogado Plan B en Fase 1: ignora Boda (-1 D, -1 TL) y gana +1 D
    expect(p0.roundFlags.ignoresCurrentEvent).toBe(true);
    expect(p0.resources.D).toBe(3);
    expect(p0.resources.TL).toBe(2);
    expect(p0.hand.length).toBe(0);
  });

  it('salta al jugador inmune en el círculo de pase de Crisis existencial colectiva (Punto 8)', () => {
    const { state, rng, logger } = createTestState(3, 'crisis-ring', ['tradicional', 'coach_linkedin', 'hippie']);
    const [p0, p1, p2] = state.players;
    const c0 = makeCardInstance(state.data, 'herencia_tia', 'c0');
    const c1 = makeCardInstance(state.data, 'hacer_ghosting', 'c1'); // P1 anula el evento
    const c1Keep = makeCardInstance(state.data, 'paga_verano', 'c1k');
    const c2 = makeCardInstance(state.data, 'domingo_sin_planes', 'c2');

    p0.hand = [c0];
    p1.hand = [c1, c1Keep];
    p2.hand = [c2];

    const crisis = state.data.system_events.find((e) => e.id === 'crisis_existencial')!;
    state.round = 2;
    state.eventDeck = [crisis];

    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    resolveSystemPhase(state, rng, logger, reactionCtx);

    // P1 jugó Hacer ghosting: conserva su carta restante y no pierde SM; P0 y P2 intercambian entre sí
    expect(p1.roundFlags.ignoresCurrentEvent).toBe(true);
    expect(p1.hand.map((c) => c.uid)).toEqual([c1Keep.uid]);
    expect(p0.hand.map((c) => c.uid)).toEqual([c2.uid]);
    expect(p2.hand.map((c) => c.uid)).toEqual([c0.uid]);
  });

  it('cobra el robo de Combo de 3 aunque un rival anule una de las cartas con un Escudo', async () => {
    const { resolveCardPhase } = await import('../engine/cards');
    const { state, rng, logger } = createTestState(2, 'combo3-shield', ['tradicional', 'coach_linkedin']);
    const [p0, p1] = state.players;

    // P0 tiene 3 cartas de Vivienda jugables (2 bombillas + 1 diablillo) -> juega Combo de 3
    p0.hand = [
      makeCardInstance(state.data, 'piso_luz_natural', 'v1'),
      makeCardInstance(state.data, 'vivir_5_min', 'v2'),
      makeCardInstance(state.data, 'vecino_taladro', 'v3'),
    ];
    // P1 tiene Tapones para anular Vecino con taladro
    p1.hand = [makeCardInstance(state.data, 'tapones_oidos', 't1')];

    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    resolveCardPhase(state, p0, rng, logger, reactionCtx);

    expect(state.metrics.combos3).toBe(1);
    expect(state.metrics.shieldsPlayed).toBe(1);
    // P0 gastó 3 cartas y robó 1 carta extra de bonus por Combo de 3
    expect(p0.hand.length).toBe(1);
  });

  it('no recorta la mano de un rival fuera de su turno cuando roba cartas por efecto', async () => {
    const { playSingleCard } = await import('../engine/cards');
    const { state, rng, logger } = createTestState(2, 'hand-limit-offturn', ['tradicional', 'coach_linkedin']);
    const [p0, p1] = state.players;

    // P1 ya tiene 5 cartas (su límite es 6 por Coach, llenamos a 6)
    p1.hand = [
      makeCardInstance(state.data, 'herencia_tia', 'h1'),
      makeCardInstance(state.data, 'paga_verano', 'h2'),
      makeCardInstance(state.data, 'paga_navidad', 'h3'),
      makeCardInstance(state.data, 'domingo_sin_planes', 'h4'),
      makeCardInstance(state.data, 'piso_luz_natural', 'h5'),
      makeCardInstance(state.data, 'amistad_verdad', 'h6'),
    ];
    const gim = makeCardInstance(state.data, 'desahogo_terapeutico', 'dt');
    p0.hand = [gim];
    // Forzamos robo de carta en P1 fuera de su turno comprobando que no se recorta
    const prevLen = p1.hand.length;
    const { drawCards } = await import('../engine/resources');
    drawCards(state, p1, 2, rng, logger, 'turn_cards');
    expect(p1.hand.length).toBe(prevLen + 2);
    // Jugar carta en P0 tampoco toca el exceso de mano de P1
    playSingleCard(state, p0, gim, rng, logger, {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    });
    expect(p1.hand.length).toBe(prevLen + 2);
  });

  it('aplica envejecimiento exactamente en las rondas [2, 4, 6, 8] y no en rondas impares', () => {
    const { state, rng, logger } = createTestState(2, 'aging-2468', ['tradicional', 'coach_linkedin']);
    expect(state.data.config.aging_rounds).toEqual([2, 4, 6, 8]);
    const p0 = state.players[0];
    p0.resources.SF = 10;
    state.eventDeck = []; // Sin eventos para aislar envejecimiento

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    state.round = 1;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(10);

    state.round = 2;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(9);

    state.round = 3;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(9);

    state.round = 4;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(8);
  });

  it('loguea Crisis existencial sin intercambio con 1 afectado, inmunidades por Hito, (-1) único y [+X desborde] en cartas', async () => {
    const { resolveHitosMarket } = await import('../engine/board');
    const { playSingleCard } = await import('../engine/cards');

    // 1. Crisis existencial en 2J donde J2 es inmune con Hacer ghosting -> solo 1 afectado (sin intercambio)
    const { state, rng, logger } = createTestState(2, 'log-transparency', ['tradicional', 'coach_linkedin'], ['rentista', 'paz_interior']);
    const [p0, p1] = state.players;
    p0.hand = [makeCardInstance(state.data, 'analitica_perfecta', 'ap1')];
    p1.hand = [makeCardInstance(state.data, 'hacer_ghosting', 'hg1')];
    const crisis = state.data.system_events.find((e) => e.id === 'crisis_existencial')!;
    state.round = 2;
    state.eventDeck = [crisis];

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };
    resolveSystemPhase(state, rng, logger, ctx);
    const crisisEntry = logger.entries.find((e) => e.action === 'Efecto: Crisis existencial colectiva');
    expect(crisisEntry?.detail).toContain('sin intercambio de cartas');

    // 2. Inmunidad explícita por Hito en Burocracia infernal (Furgoneta camperizada)
    giveHito(state.data, p0, 'furgoneta_camper');
    const furgonetaName = state.data.hitos.find((h) => h.id === 'furgoneta_camper')!.name;
    p0.roundFlags.ignoresCurrentEvent = false;
    p1.roundFlags.ignoresCurrentEvent = false;
    const buro = state.data.system_events.find((e) => e.id === 'burocracia_infernal')!;
    state.round = 3;
    state.eventDeck = [buro];
    resolveSystemPhase(state, rng, logger, ctx);
    expect(
      logger.entries.some(
        (e) => e.actorId === p0.id && e.detail.includes(`inmune por [${furgonetaName}]`),
      ),
    ).toBe(true);

    // 3. Desborde explícito en Analítica perfecta cuando SF = 10
    p0.resources = { D: 10, TL: 10, SM: 10, SF: 10 };
    const apCard = p0.hand[0];
    playSingleCard(state, p0, apCard, rng, logger, ctx);
    expect(
      logger.entries.some(
        (e) => e.action === 'Oportunidad: Analítica perfecta' && e.detail.includes('desborde'),
      ),
    ).toBe(true);

    // 4. Descuento (-1) solo en el primer Hito comprado en Casilla 1 exacta
    state.activeEvent = null;
    state.hitosMarket = [
      state.data.hitos.find((h) => h.id === 'perro_adoptado')!,
      state.data.hitos.find((h) => h.id === 'huerto_urbano')!,
    ];
    state.hitosDeck = [];
    const bought = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: true,
      sourceLabel: 'Casilla 1 exacta',
    });
    expect(bought).toBe(2);
    const marketEntries = logger.entries.filter((e) => e.phase === 'turn_market');
    expect(marketEntries[0].action).toBe('Compra de Hito (Casilla 1 exacta (-1))');
    expect(marketEntries[1].action).toBe('Compra de Hito (Casilla 1 exacta)');
  });
});
