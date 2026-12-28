import { describe, expect, it } from 'vitest';
import { validateGameData } from '../engine/validator';
import { resolveHitosMarket, resolveMovementAndBoard } from '../engine/board';
import { playSingleCard, resolveCardPhase } from '../engine/cards';
import {
  chooseBestDraftDream,
  chooseOverflowResources,
  choosePrimoLejano,
  chooseShieldForThreat,
  isHitoBannedForPlayer,
} from '../engine/bot';
import type { ReactionContext } from '../engine/reactions';
import { getEligibleSecretDreams, simulateGame } from '../engine/simulator';
import { evaluatePlayerScore } from '../engine/scoring';
import {
  createTestState,
  giveHito,
  loadRealGameData,
  loadV10GameData,
  loadV11GameData,
  loadV12GameData,
  makeCardInstance,
} from './helpers';

describe('Nuevas reglas y Hitos de Perfect Life v1.2', () => {
  it('valida v1.3 (24 hitos), v1.2 (20 hitos), v1.1 (16 hitos) y v1.0 (16 hitos) sin errores ni avisos', () => {
    const r13 = validateGameData(loadRealGameData());
    const r12 = validateGameData(loadV12GameData());
    const r11 = validateGameData(loadV11GameData());
    const r10 = validateGameData(loadV10GameData());

    expect(r13.valid).toBe(true);
    expect(r13.warnings).toEqual([]);
    expect(r13.counts.hitos).toBe(24);

    expect(r12.valid).toBe(true);
    expect(r12.warnings).toEqual([]);
    expect(r12.counts.hitos).toBe(20);

    expect(r11.valid).toBe(true);
    expect(r11.warnings).toEqual([]);
    expect(r11.counts.hitos).toBe(16);

    expect(r10.valid).toBe(true);
    expect(r10.warnings).toEqual([]);
    expect(r10.counts.hitos).toBe(16);
  });

  it('Robot aspirador: +1 TL al comprar y +1 TL una sola vez por turno al jugar carta de Vivienda', () => {
    const { state, rng, logger } = createTestState(2, 'robot-asp', ['tradicional', 'coach_linkedin'], ['que_me_quiten_lo_bailao', 'rentista']);
    const p0 = state.players[0];
    p0.resources = { D: 5, TL: 1, SM: 5, SF: 10 };

    // Compra Robot aspirador (El Tradicional tiene -1 descuento por [Hogar])
    const robot = state.data.hitos.find((h) => h.id === 'robot_aspirador')!;
    state.hitosMarket = [robot];
    state.hitosDeck = [];
    const bought = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: false,
      sourceLabel: 'Mercado',
    });
    expect(bought).toBe(1);
    expect(p0.resources.TL).toBe(2); // 1 + 1 on_buy

    // Juega dos cartas de Vivienda en el mismo turno: solo dispara +1 TL la primera vez
    const c1 = makeCardInstance(state.data, 'piso_luz_natural', 'v1');
    const c2 = makeCardInstance(state.data, 'casero_bueno', 'v2');
    p0.hand = [c1, c2];

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    playSingleCard(state, p0, c1, rng, logger, ctx);
    expect(p0.resources.TL).toBe(3); // +1 TL por Robot aspirador
    playSingleCard(state, p0, c2, rng, logger, ctx);
    expect(p0.resources.TL).toBe(3); // No dispara una segunda vez en el mismo turno
  });

  it('Gimnasio al que sí vas: on_buy +1 SF sin desborde en 10 y pasiva elimina coste SF en casillas de tablero', () => {
    const { state, rng, logger } = createTestState(2, 'gimnasio-test', ['tradicional', 'coach_linkedin'], ['rentista', 'paz_interior']);
    const p0 = state.players[0];

    // 1. Al comprarlo con SF=10: no_overflow:true impide desbordar a D/TL/SM
    p0.resources = { D: 3, TL: 2, SM: 2, SF: 10 };
    const gym = state.data.hitos.find((h) => h.id === 'gimnasio_constante')!; // cost: 2D, 1TL
    state.hitosMarket = [gym];
    state.hitosDeck = [];
    const bought = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: false,
      sourceLabel: 'Mercado',
    });
    expect(bought).toBe(1);
    expect(p0.resources).toEqual({ D: 1, TL: 1, SM: 2, SF: 10 }); // Sin desborde

    // 2. En casilla Turno de noche (index 3, #4: paga 1 SF -> gana +2 D), no paga SF
    p0.resources = { D: 1, TL: 1, SM: 2, SF: 7 };
    // Posicionamos de forma que caiga en Casilla 4 (index 3) con 1d6/2d6 controlado: usamos mock simple de rng
    const fixedRng = {
      rollDie: () => 2,
      next: () => 0.5,
      nextInt: (min: number) => min,
      shuffle: <T,>(arr: T[]) => arr,
      pick: <T,>(arr: readonly T[]) => arr[0],
    } as unknown as typeof rng;
    // prevPos = 19 (Casilla 20) + 4 (2+2) = 23 % 20 = 3 (Casilla 4: Turno de noche)
    p0.position = 19;
    state.hitosMarket = []; // Sin compras en Casilla 1 al pasar
    resolveMovementAndBoard(state, p0, fixedRng, logger);

    expect(p0.position).toBe(3);
    expect(p0.resources.SF).toBe(7); // No pagó 1 SF
    expect(p0.resources.D).toBe(3); // Ganó +2 D gratis
  });

  it('Gestor de confianza: +1 D al comprar y al caer en Hacienda (Casilla 6) es inmune y gana +1 D', () => {
    const { state, rng, logger } = createTestState(2, 'gestor-test', ['tradicional', 'coach_linkedin'], ['rentista', 'paz_interior']);
    const p0 = state.players[0];
    p0.resources = { D: 10, TL: 2, SM: 3, SF: 10 };

    const gestor = state.data.hitos.find((h) => h.id === 'gestor_confianza')!; // on_buy: +1D
    const expectedDAfterBuy = 10 - (gestor.cost.D ?? 0) + 1;
    const expectedTLAfterBuy = 2 - (gestor.cost.TL ?? 0);
    const expectedSMAfterBuy = 3 - (gestor.cost.SM ?? 0);
    state.hitosMarket = [gestor];
    state.hitosDeck = [];
    resolveHitosMarket(state, p0, rng, logger, { exactDiscount: false, sourceLabel: 'Mercado' });
    expect(p0.resources.D).toBe(expectedDAfterBuy);
    expect(p0.resources.TL).toBe(expectedTLAfterBuy);
    expect(p0.resources.SM).toBe(expectedSMAfterBuy);

    // Caer en Casilla 6 (index 5: Hacienda) -> inmune y gana +1 D
    const fixedRng = {
      rollDie: () => 2,
      next: () => 0.5,
      nextInt: (min: number) => min,
      shuffle: <T,>(arr: T[]) => arr,
      pick: <T,>(arr: readonly T[]) => arr[0],
    } as unknown as typeof rng;
    p0.position = 1; // index 1 + 4 = index 5 (Casilla 6: Hacienda)
    resolveMovementAndBoard(state, p0, fixedRng, logger);

    expect(p0.position).toBe(5);
    expect(p0.resources.D).toBe(expectedDAfterBuy + 1);
    expect(logger.entries.some((e) => e.detail.includes('[Gestor de confianza]'))).toBe(true);
  });

  it('Jornada de 4 días: +2 TL al comprar y +1 TL adicional en Combos de Ocio y Salud', () => {
    const { state, rng, logger } = createTestState(2, 'jornada-test', ['tradicional', 'coach_linkedin'], ['que_me_quiten_lo_bailao', 'rentista']);
    const p0 = state.players[0];
    p0.resources = { D: 4, TL: 1, SM: 4, SF: 8 };

    const jornada = state.data.hitos.find((h) => h.id === 'jornada_4_dias')!; // cost: 2D, 2SM; on_buy: +2 TL
    state.hitosMarket = [jornada];
    state.hitosDeck = [];
    resolveHitosMarket(state, p0, rng, logger, { exactDiscount: false, sourceLabel: 'Mercado' });
    expect(p0.resources.TL).toBe(3); // 1 + 2

    // Combo de 2 cartas de ocio_salud (+2 TL + 1 TL + 1 SF) + 1 TL por Jornada de 4 días
    p0.hand = [
      makeCardInstance(state.data, 'domingo_sin_planes', 'o1'), // +2 TL
      makeCardInstance(state.data, 'escapada_rural', 'o2'), // +1 TL, +1 SF
    ];
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };
    resolveCardPhase(state, p0, rng, logger, ctx);

    expect(state.metrics.combos2).toBe(1);
    expect(p0.resources.TL).toBe(7); // 3 + 2 + 1 + 1 (Jornada de 4 días)
  });

  it('La Perroflauta lee dinámicamente sus Hitos prohibidos v1.2 (plan_pensiones y fondo_indexado, pero permite piso_propiedad)', () => {
    const { state } = createTestState(2, 'perroflauta-v12', ['perroflauta', 'tradicional']);
    const pf = state.players[0];
    const plan = state.data.hitos.find((h) => h.id === 'plan_pensiones')!;
    const fondo = state.data.hitos.find((h) => h.id === 'fondo_indexado')!;
    const piso = state.data.hitos.find((h) => h.id === 'piso_propiedad')!;

    expect(isHitoBannedForPlayer(pf, plan)).toBe(true);
    expect(isHitoBannedForPlayer(pf, fondo)).toBe(true);
    expect(isHitoBannedForPlayer(pf, piso)).toBe(false);
  });

  it('excluye alma_libre y vida_en_pareja en 2J y aplica draft de 2 Sueños con sinergia en v1.2', () => {
    const data = loadRealGameData();
    const eligible2p = getEligibleSecretDreams(data, 2).map((d) => d.id);
    const eligible3p = getEligibleSecretDreams(data, 3).map((d) => d.id);

    expect(eligible2p).not.toContain('alma_libre');
    expect(eligible2p).not.toContain('vida_en_pareja');
    expect(eligible2p).toHaveLength(10);
    expect(eligible3p).toContain('alma_libre');
    expect(eligible3p).toContain('vida_en_pareja');
    expect(eligible3p).toHaveLength(12);

    // En 50 partidas de 2J nunca deben aparecer alma_libre ni vida_en_pareja
    for (let i = 0; i < 50; i++) {
      const res = simulateGame(data, { playerCount: 2, seed: `2p-dreams-${i}`, enableLogs: false });
      for (const s of res.scores) {
        expect(s.dreamId).not.toBe('alma_libre');
        expect(s.dreamId).not.toBe('vida_en_pareja');
      }
    }

    // Verificar sinergia de draft: La Fiestera prefiere Que me quiten lo bailao sobre Eterna Juventud
    const fiestera = data.characters.find((c) => c.id === 'fiestera')!;
    const bailao = data.secret_dreams.find((d) => d.id === 'que_me_quiten_lo_bailao')!;
    const eterna = data.secret_dreams.find((d) => d.id === 'eterna_juventud')!;
    expect(chooseBestDraftDream(fiestera, [eterna, bailao], 4, data).id).toBe('que_me_quiten_lo_bailao');

    // El Tradicional prefiere Señor/a de su Casa sobre Alma Libre
    const trad = data.characters.find((c) => c.id === 'tradicional')!;
    const casa = data.secret_dreams.find((d) => d.id === 'senor_casa')!;
    const alma = data.secret_dreams.find((d) => d.id === 'alma_libre')!;
    expect(chooseBestDraftDream(trad, [alma, casa], 4, data).id).toBe('senor_casa');

    // En 6J con draft de 2 (6*2=12 sueños), todos los jugadores reciben sueños únicos
    const res6 = simulateGame(data, { playerCount: 6, seed: 'draft-6p-unique', enableLogs: true });
    const uniqueDreams = new Set(res6.scores.map((s) => s.dreamId));
    expect(uniqueDreams.size).toBe(6);
    expect(res6.logs.some((l) => l.phase === 'setup' && l.detail.includes('Draft: ofrecidos'))).toBe(true);
  });

  it('rota el jugador inicial en partidas de 3 a 6 jugadores y lo mantiene fijo en 2 jugadores', () => {
    const data = loadRealGameData();

    // 4 jugadores: el primer movimiento de cada ronda rota J1 -> J2 -> J3 -> J4 -> J1...
    const res4 = simulateGame(data, { playerCount: 4, seed: 'rot-4p', enableLogs: true });
    const firstMoverByRound4: number[] = [];
    for (let r = 1; r <= 8; r++) {
      const moveLog = res4.logs.find((l) => l.round === r && l.phase === 'turn_move');
      firstMoverByRound4.push(moveLog!.actorId!);
    }
    expect(firstMoverByRound4).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);

    // 2 jugadores: el orden se mantiene fijo (siempre inicia J1 = actorId 0)
    const res2 = simulateGame(data, { playerCount: 2, seed: 'rot-2p', enableLogs: true });
    const firstMoverByRound2: number[] = [];
    for (let r = 1; r <= 8; r++) {
      const moveLog = res2.logs.find((l) => l.round === r && l.phase === 'turn_move');
      firstMoverByRound2.push(moveLog!.actorId!);
    }
    expect(firstMoverByRound2).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('aplica umbral de SF en 8 (y 7 con Perro adoptado) en v1.2', () => {
    const { state } = createTestState(2, 'sf-thresh-8', ['tradicional', 'coach_linkedin'], ['rentista', 'paz_interior']);
    const [p0, p1] = state.players;
    giveHito(state.data, p1, 'perro_adoptado');

    const ev0 = evaluatePlayerScore(state, p0, { D: 2, TL: 2, SM: 2, SF: 7 }, []);
    const ev1 = evaluatePlayerScore(state, p1, { D: 2, TL: 2, SM: 2, SF: 7 }, []);

    expect(ev0.sfThreshold).toBe(8);
    expect(ev0.sfPenaltyFinal).toBe(1);
    expect(ev1.sfThreshold).toBe(7);
    expect(ev1.sfPenaltyFinal).toBe(0);
  });
});
