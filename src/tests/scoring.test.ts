import { describe, expect, it } from 'vitest';
import { computeFinalScoring, evaluatePlayerScore } from '../engine/scoring';
import { validateGameData } from '../engine/validator';
import { createTestState, giveHito, loadV10GameData } from './helpers';

describe('Puntuación final en orden estricto y criterios v1.0 / v1.1', () => {
  it('redondea hacia arriba una sola vez sobre el subtotal de recursos (Punto 10)', () => {
    const { state } = createTestState(
      2,
      'rounding-subtotal',
      ['tradicional', 'coach_linkedin'],
      ['millonario_terapia', 'rentista'],
    );
    const p0 = state.players[0];
    // Millonario en Terapia: D x1.5, SM x1.5. Con D=3, TL=2, SM=3, SF=8:
    // Subtotal = 3*1.5 + 2*1 + 3*1.5 + 8*1 = 19.0 -> ceil(19.0) = 19 (NO 20)
    const ev = evaluatePlayerScore(state, p0, { D: 3, TL: 2, SM: 3, SF: 8 }, []);
    expect(ev.resourceRawWeightedSum).toBeCloseTo(19.0, 5);
    expect(ev.resourcePoints).toBe(19);

    // Con D=3, TL=2, SM=2, SF=8 -> 17.5 exacto, redondeo único al final -> totalScore = 18
    const ev2 = evaluatePlayerScore(state, p0, { D: 3, TL: 2, SM: 2, SF: 8 }, []);
    expect(ev2.resourceRawWeightedSum).toBeCloseTo(17.5, 5);
    expect(ev2.totalExact).toBeCloseTo(17.5, 5);
    expect(ev2.totalScore).toBe(18);
  });

  it('cuenta Pacto en solitario como Nivel 1 activo para Compartir es vivir y Alma Libre', () => {
    const { state } = createTestState(
      2,
      'solo-pact-dream',
      ['tradicional', 'coach_linkedin'],
      ['vida_en_pareja', 'alma_libre'],
      'v132',
    );
    const p0 = state.players[0];
    const p1 = state.players[1];

    const soloPacts = [
      {
        uid: 'p1',
        cardId: 'matrimonio',
        name: 'Matrimonio',
        incomeResource: 'SM' as const,
        lvl1: 1,
        lvl2: 2,
        level: 1 as const,
        members: [p0.id],
        blockedNextRound: [],
      },
    ];

    // Pacto en solitario SÍ cuenta como Pacto activo de Nivel 1 (+4 pts en Compartir es vivir)
    const evSolo = evaluatePlayerScore(state, p0, { D: 2, TL: 2, SM: 2, SF: 8 }, soloPacts);
    expect(evSolo.activePactsCount).toBe(1);
    expect(evSolo.sharedPactsCount).toBe(0);
    expect(evSolo.maxActivePactLevel).toBe(1);
    expect(evSolo.objectiveMet).toBe(true);
    expect(evSolo.objectiveBonusPoints).toBe(4);

    // Alma Libre v1.1 exige 0 pactos activos Y al menos 2 Hitos (+3 pts)
    const evAlma0Hitos = evaluatePlayerScore(state, p1, { D: 2, TL: 2, SM: 2, SF: 8 }, []);
    expect(evAlma0Hitos.objectiveMet).toBe(false);

    giveHito(state.data, p1, 'huerto_urbano');
    const evAlma1Hito = evaluatePlayerScore(state, p1, { D: 2, TL: 2, SM: 2, SF: 8 }, []);
    expect(evAlma1Hito.objectiveMet).toBe(false);

    giveHito(state.data, p1, 'perro_adoptado');
    const evAlma2Hitos = evaluatePlayerScore(state, p1, { D: 2, TL: 2, SM: 2, SF: 8 }, []);
    expect(evAlma2Hitos.objectiveMet).toBe(true);
    expect(evAlma2Hitos.objectiveBonusPoints).toBe(3);

    // Pero si tiene un pacto en solitario, Alma Libre falla aunque tenga 2 hitos
    const soloP1 = [{ ...soloPacts[0], members: [p1.id] }];
    const evAlmaBroken = evaluatePlayerScore(state, p1, { D: 2, TL: 2, SM: 2, SF: 8 }, soloP1);
    expect(evAlmaBroken.objectiveMet).toBe(false);

    // Pacto compartido Nivel 2 sí otorga +6 pts a Vida en Pareja
    const sharedLvl2 = [{ ...soloPacts[0], level: 2 as const, members: [p0.id, p1.id] }];
    const evShared = evaluatePlayerScore(state, p0, { D: 2, TL: 2, SM: 2, SF: 8 }, sharedLvl2);
    expect(evShared.objectiveMet).toBe(true);
    expect(evShared.objectiveBonusPoints).toBe(6);
  });

  it('aplica lowest_normal=3 (El Equilibrista v1.1), Plan pensiones óptimo y Eterna Juventud v1.1 (SF x2, min_SF 9, +4)', () => {
    const { state, rng, logger } = createTestState(
      2,
      'strict-scoring-v11',
      ['tradicional', 'coach_linkedin'],
      ['equilibrista', 'eterna_juventud'],
      'v132',
    );
    const p0 = state.players[0];
    const p1 = state.players[1];

    // P0: El Equilibrista v1.2 (lowest_normal = 3) con Plan de pensiones privado, Perro adoptado (umbral 7) y Fisio en nómina
    giveHito(state.data, p0, 'plan_pensiones');
    giveHito(state.data, p0, 'perro_adoptado');
    giveHito(state.data, p0, 'fisio_nomina');
    // Plan pensiones mueve 2 fichas D->SM: queda D=4, TL=4, SM=4 -> cumple Equilibrista (+5) y lowest_normal=4*3=12
    // Recursos: 4*3 + 4 + 4 + 5 = 25 | Hitos: 4+3+3 = 10 | Objetivo: +5 | Penalización SF: 7-5=2, -1 Fisio = -1 => 39
    p0.resources = { D: 6, TL: 4, SM: 2, SF: 5 };

    // P1: Eterna Juventud v1.2 (SF x2, min_SF: 9, +4 pts) con SF = 9
    // Recursos: 2 + 2 + 2 + 9*2 = 24 | Objetivo: +4 => 28
    p1.resources = { D: 2, TL: 2, SM: 2, SF: 9 };

    const scores = computeFinalScoring(state, rng, logger);
    const s0 = scores.find((s) => s.playerId === p0.id)!;
    const s1 = scores.find((s) => s.playerId === p1.id)!;

    expect(s0.finalResources).toEqual({ D: 4, TL: 4, SM: 4, SF: 5 });
    expect(s0.pensionMoves).toHaveLength(2);
    expect(s0.sfThreshold).toBe(7);
    expect(s0.resourcePoints).toBe(25);
    expect(s0.objectiveMet).toBe(true);
    expect(s0.objectiveBonusPoints).toBe(5);
    expect(s0.sfPenaltyRaw).toBe(2);
    expect(s0.sfPenaltyFinal).toBe(1);
    expect(s0.totalScore).toBe(39);

    expect(s1.finalResources.SF).toBe(9);
    expect(s1.resourcePoints).toBe(24);
    expect(s1.objectiveMet).toBe(true);
    expect(s1.objectiveBonusPoints).toBe(4);
    expect(s1.totalScore).toBe(28);
  });

  it('aplica TL_minus_D_gte_2_and_min_hitos (Que me quiten lo bailao) y bonus_pts=6 en híbridos', () => {
    const { state } = createTestState(
      2,
      'bailao-v12',
      ['tradicional', 'coach_linkedin'],
      ['que_me_quiten_lo_bailao', 'nomada_digital'],
    );
    const p0 = state.players[0];
    const p1 = state.players[1];

    // Solo 1 hito no basta (requiere min_hitos: 2)
    giveHito(state.data, p0, 'huerto_urbano');
    const ev1 = evaluatePlayerScore(state, p0, { D: 2, TL: 5, SM: 2, SF: 8 }, []);
    expect(ev1.objectiveMet).toBe(false);

    giveHito(state.data, p0, 'perro_adoptado');
    const ev2 = evaluatePlayerScore(state, p0, { D: 2, TL: 5, SM: 2, SF: 8 }, []);
    expect(ev2.objectiveMet).toBe(true);
    expect(ev2.objectiveBonusPoints).toBe(2);

    // Híbrido Nómada Digital otorga +6 pts
    const evNom = evaluatePlayerScore(state, p1, { D: 4, TL: 4, SM: 2, SF: 8 }, []);
    expect(evNom.objectiveMet).toBe(true);
    expect(evNom.objectiveBonusPoints).toBe(6);
  });

  it('mantiene retrocompatibilidad completa con perfect_life_v1.json (v1.0)', () => {
    const v10 = loadV10GameData();
    const report = validateGameData(v10);
    expect(report.valid).toBe(true);

    const { state } = createTestState(
      2,
      'v10-compat',
      ['tradicional', 'coach_linkedin'],
      ['alma_libre', 'equilibrista'],
      'v10',
    );
    const p0 = state.players[0];
    const p1 = state.players[1];

    // En v1.0 Alma Libre usa zero_active_pacts (+4 pts con 0 hitos)
    const evAlmaV10 = evaluatePlayerScore(state, p0, { D: 2, TL: 3, SM: 2, SF: 8 }, []);
    expect(evAlmaV10.objectiveMet).toBe(true);
    expect(evAlmaV10.objectiveBonusPoints).toBe(4);

    // En v1.0 El Equilibrista usa lowest_normal: 2
    const evEqV10 = evaluatePlayerScore(state, p1, { D: 4, TL: 4, SM: 4, SF: 8 }, []);
    expect(evEqV10.resourcePoints).toBe(24); // 4*2 + 4 + 4 + 8
  });

  it('desempata por más Hitos de Vida y luego por mayor Salud Física', () => {
    const { state, rng, logger } = createTestState(
      2,
      'tiebreak',
      ['tradicional', 'coach_linkedin'],
      ['paz_interior', 'paz_interior'],
    );
    const p0 = state.players[0];
    const p1 = state.players[1];

    // Misma puntuación total (24 pts), pero P1 tiene más Hitos (con umbral SF=8, SF=7 sufre -1 penalización)
    p0.resources = { D: 5, TL: 3, SM: 5, SF: 7 }; // 5 + 3 + 10 + 7 - 1 = 24
    giveHito(state.data, p1, 'huerto_urbano'); // +3 pts
    p1.resources = { D: 2, TL: 3, SM: 5, SF: 7 }; // 2 + 3 + 10 + 7 + 3 - 1 = 24

    const scores = computeFinalScoring(state, rng, logger);
    expect(scores[0].totalScore).toBe(scores[1].totalScore);
    expect(scores[0].playerId).toBe(p1.id);
    expect(scores[0].hitosCount).toBe(1);
  });
});
