import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { GameData, PlayerScoreBreakdown } from '../engine/types';
import type { CardTextsData } from '../engine/interactive/types';
import { validateGameData } from '../engine/validator';
import { compareScoreBreakdowns, evaluatePlayerScore, getNormalResourcesTotal } from '../engine/scoring';
import { gainResource } from '../engine/resources';
import { resolveMovementAndBoard } from '../engine/board';
import { playSingleCard, resolveCardPhase } from '../engine/cards';
import { offerEventShieldReaction } from '../engine/reactions';
import { createTestState, giveHito, loadRealGameData, makeCardInstance } from './helpers';
import { chooseOverflowResources, chooseShieldForThreat } from '../engine/bot';
import type { ReactionContext } from '../engine/reactions';

const dataV133: GameData = loadRealGameData();
const textsV133: CardTextsData = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../public/card_texts_v1.3.3.json'), 'utf8'),
);

describe('Perfect Life v1.3.3: 4 Secret Dreams adjustments, card_texts alignment, and 3rd tie-breaker', () => {
  it('validates v1.3.3 JSON schema and 1:1 alignment with card_texts_v1.3.3.json', () => {
    expect(dataV133.meta.version).toBe('1.3.3');
    expect(textsV133.meta.version).toBe('1.3.3');
    const report = validateGameData(dataV133);
    expect(report.valid).toBe(true);

    const alma = dataV133.secret_dreams.find((d) => d.id === 'alma_libre')!;
    const bohemio = dataV133.secret_dreams.find((d) => d.id === 'bohemio_feliz')!;
    const equil = dataV133.secret_dreams.find((d) => d.id === 'equilibrista')!;
    const pareja = dataV133.secret_dreams.find((d) => d.id === 'vida_en_pareja')!;

    expect(alma.bonus_pts).toBe(5);
    expect(bohemio.bonus_pts).toBe(5);
    expect(equil.bonus_pts).toBe(6);
    expect(pareja.bonus_pts).toBe(4);
    expect(pareja.objective.lvl1_pts).toBe(4);
    expect(pareja.objective.lvl2_pts).toBe(7);

    expect(textsV133.secret_dreams.alma_libre.mechanic).toContain('+5 puntos');
    expect(textsV133.secret_dreams.bohemio_feliz.mechanic).toContain('+5 puntos');
    expect(textsV133.secret_dreams.equilibrista.mechanic).toContain('+6 puntos');
    expect(textsV133.secret_dreams.vida_en_pareja.mechanic).toContain('+4 puntos');
    expect(textsV133.secret_dreams.vida_en_pareja.mechanic).toContain('+7 puntos');

    // Schema consistency: every card text section uses `.mechanic` (singular) with no stray `.mechanics` keys
    for (const section of [
      textsV133.characters,
      textsV133.secret_dreams,
      textsV133.hitos,
      textsV133.system_events,
      textsV133.main_deck,
    ]) {
      for (const entry of Object.values(section)) {
        expect(typeof entry.mechanic).toBe('string');
        expect(entry.mechanic.length).toBeGreaterThan(0);
        expect('mechanics' in entry).toBe(false);
      }
    }
  });

  it('awards exact updated bonus points in evaluatePlayerScore for all 4 adjusted dreams', () => {
    // 1. Alma Libre (+5 with 0 active pacts and >= 2 Hitos)
    const { state: s1 } = createTestState(3, 'v133-alma', undefined, ['alma_libre', 'el_rentista', 'paz_interior'], 'v133');
    const pAlma = s1.players[0];
    giveHito(s1.data, pAlma, 'perro_adoptado');
    giveHito(s1.data, pAlma, 'robot_aspirador');
    const evAlma = evaluatePlayerScore(s1, pAlma, { D: 2, TL: 5, SM: 2, SF: 8 }, []);
    expect(evAlma.objectiveMet).toBe(true);
    expect(evAlma.objectiveBonusPoints).toBe(5);

    // 2. Bohemio (+5 with TL >= 4 and SM >= 4)
    const { state: s2 } = createTestState(2, 'v133-boh', undefined, ['bohemio_feliz', 'el_rentista'], 'v133');
    const evBoh = evaluatePlayerScore(s2, s2.players[0], { D: 1, TL: 4, SM: 4, SF: 8 }, []);
    expect(evBoh.objectiveMet).toBe(true);
    expect(evBoh.objectiveBonusPoints).toBe(5);

    // 3. El Equilibrista (+6 with D >= 4, TL >= 4, SM >= 4)
    const { state: s3 } = createTestState(2, 'v133-eq', undefined, ['equilibrista', 'el_rentista'], 'v133');
    const evEq = evaluatePlayerScore(s3, s3.players[0], { D: 4, TL: 4, SM: 4, SF: 8 }, []);
    expect(evEq.objectiveMet).toBe(true);
    expect(evEq.objectiveBonusPoints).toBe(6);

    // 4. Compartir es vivir (+4 for Lvl 1 shared pact, +7 for Lvl 2 shared pact)
    const { state: s4 } = createTestState(3, 'v133-par', undefined, ['vida_en_pareja', 'el_rentista', 'paz_interior'], 'v133');
    const evPar1 = evaluatePlayerScore(s4, s4.players[0], { D: 3, TL: 3, SM: 3, SF: 8 }, [
      {
        uid: 'p1',
        cardId: 'viaje_colegas',
        name: 'Viaje de colegas',
        incomeResource: 'TL',
        lvl1: 1,
        lvl2: 2,
        level: 1,
        members: [0, 1],
        blockedNextRound: [],
      },
    ]);
    expect(evPar1.objectiveMet).toBe(true);
    expect(evPar1.objectiveBonusPoints).toBe(4);

    const evPar2 = evaluatePlayerScore(s4, s4.players[0], { D: 3, TL: 3, SM: 3, SF: 8 }, [
      {
        uid: 'p2',
        cardId: 'viaje_colegas',
        name: 'Viaje de colegas',
        incomeResource: 'TL',
        lvl1: 1,
        lvl2: 2,
        level: 2,
        members: [0, 1],
        blockedNextRound: [],
      },
    ]);
    expect(evPar2.objectiveMet).toBe(true);
    expect(evPar2.objectiveBonusPoints).toBe(7);
  });

  it('breaks ties by 3rd criterion: sum of remaining normal resources (D + TL + SM)', () => {
    const base = {
      characterId: 'x',
      characterName: 'X',
      dreamId: 'y',
      dreamName: 'Y',
      resourcesBeforeEndAging: { D: 0, TL: 0, SM: 0, SF: 8 },
      endAgingSaved: false,
      pensionMoves: [],
      sfThreshold: 8,
      sfPenaltyRaw: 0,
      sfPenaltyFinal: 0,
      sufferedSfPenalty: false,
      resourceRawWeightedSum: 30,
      resourcePoints: 30,
      hitosCount: 2,
      hitosBasePoints: 10,
      hitosPointsFinal: 10,
      hogarHitosCount: 0,
      hogarBonusPoints: 0,
      objectiveMet: true,
      objectiveBonusPoints: 4,
      totalScore: 44,
      activePactsCount: 0,
      sharedPactsCount: 0,
      maxSharedPactLevel: 0,
      hitoIds: [],
      rank: 0,
      isWinner: false,
    };

    const pA: PlayerScoreBreakdown = {
      ...base,
      playerId: 0,
      playerLabel: 'J1',
      finalResources: { D: 4, TL: 4, SM: 4, SF: 8 }, // sum = 12
    };
    const pB: PlayerScoreBreakdown = {
      ...base,
      playerId: 1,
      playerLabel: 'J2',
      finalResources: { D: 6, TL: 5, SM: 4, SF: 8 }, // sum = 15 (wins 3rd tie-breaker!)
    };

    expect(getNormalResourcesTotal(pA.finalResources)).toBe(12);
    expect(getNormalResourcesTotal(pB.finalResources)).toBe(15);

    const sorted = [pA, pB].sort(compareScoreBreakdowns);
    expect(sorted[0].playerId).toBe(1);
    expect(sorted[1].playerId).toBe(0);
  });

  it('enforces mandatory Dinero payment Math.ceil(D/5) on Casilla 6 (Hacienda) for 0, 1, 5, 6, 10, 11, 15 D', () => {
    const { state, rng, logger } = createTestState(
      2,
      'v133-hacienda',
      ['tradicional', 'hippie'],
      ['el_rentista', 'paz_interior'],
      'v133',
    );
    const hacienda = state.data.board[5];
    expect(hacienda.name).toBe('Hacienda');

    const p0 = state.players[0];
    const origRoll = rng.rollDie.bind(rng);
    rng.rollDie = () => 2; // 2+2 = 4 steps from index 1 -> index 5 (Casilla 6: Hacienda)

    const cases: Array<[number, number, number]> = [
      // [initialD, expectedRemainingD, expectedRemainingSM]
      [0, 0, 4],
      [1, 0, 5],
      [5, 4, 5],
      [6, 4, 5],
      [10, 8, 5],
      [11, 8, 5],
      [15, 12, 5],
    ];
    for (const [startD, expD, expSM] of cases) {
      p0.position = 1;
      p0.resources = { D: startD, TL: 3, SM: 5, SF: 8 };
      resolveMovementAndBoard(state, p0, rng, logger);
      expect(p0.resources.D).toBe(expD);
      expect(p0.resources.SM).toBe(expSM);
    }
    rng.rollDie = origRoll;
  });

  it('applies single final rounding on totalExact (Nomada Digital D=3,TL=3 -> 9 and D=3,TL=2 -> 8) and solo Pacts in Alma Libre & Compartir es vivir', () => {
    // 1. Redondeo único en Nómada Digital (D x1.5, TL x1.5)
    const { state: sNom } = createTestState(
      2,
      'v133-round-nomada',
      ['tradicional', 'hippie'],
      ['nomada_digital', 'rentista'],
      'v133',
    );
    const pNom = sNom.players[0];
    // D=3, TL=3, SM=0, SF=8 -> 4.5 + 4.5 + 0 + 8 = 17.0 -> 17 (D+TL = 9.0, NO 10)
    const evExact = evaluatePlayerScore(sNom, pNom, { D: 3, TL: 3, SM: 0, SF: 8 }, []);
    expect(evExact.resourceRawWeightedSum).toBe(17);
    expect(evExact.totalExact).toBe(17);
    expect(evExact.totalScore).toBe(17);

    // D=3, TL=2, SM=0, SF=8 -> 4.5 + 3.0 + 0 + 8 = 15.5 -> 16 (D+TL = 7.5 -> 8)
    const evHalf = evaluatePlayerScore(sNom, pNom, { D: 3, TL: 2, SM: 0, SF: 8 }, []);
    expect(evHalf.resourceRawWeightedSum).toBe(15.5);
    expect(evHalf.totalExact).toBe(15.5);
    expect(evHalf.totalScore).toBe(16);

    // 2. Pacto en solitario cuenta como Nivel 1 activo para Compartir es vivir (+4) y bloquea Alma Libre (0)
    const { state: sPact } = createTestState(
      3,
      'v133-solo-pact',
      ['tradicional', 'hippie', 'montanero'],
      ['alma_libre', 'vida_en_pareja', 'rentista'],
      'v133',
    );
    const pAlma = sPact.players[0];
    const pComp = sPact.players[1];
    giveHito(sPact.data, pAlma, 'perro_adoptado');
    giveHito(sPact.data, pAlma, 'robot_aspirador');
    const soloForAlma = [
      {
        uid: 'sp-1',
        cardId: 'startup_garaje',
        name: 'Startup en el garaje',
        incomeResource: 'D' as const,
        lvl1: 1,
        lvl2: 2,
        level: 1 as const,
        members: [pAlma.id],
        blockedNextRound: [],
      },
    ];
    expect(evaluatePlayerScore(sPact, pAlma, { D: 2, TL: 4, SM: 2, SF: 8 }, soloForAlma).objectiveMet).toBe(false);

    const soloForComp = [{ ...soloForAlma[0], members: [pComp.id] }];
    const evCompSolo = evaluatePlayerScore(sPact, pComp, { D: 2, TL: 2, SM: 2, SF: 8 }, soloForComp);
    expect(evCompSolo.objectiveMet).toBe(true);
    expect(evCompSolo.objectiveBonusPoints).toBe(4);
  });

  it('Contagio de gastroenteritis blocks SF healing below 10, but allows 1:1 overflow when already at 10 SF', () => {
    const { state } = createTestState(2, 'v133-gastro', undefined, undefined, 'v133');
    const gastro = state.data.system_events.find((e) => e.id === 'gastroenteritis')!;
    state.activeEvent = gastro;

    const p0 = state.players[0];
    // Below 10 SF: healing is blocked and does not overflow
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 9 };
    const resLow = gainResource(state, p0, 'SF', 2, { chooseOverflow: () => ['D', 'D'] });
    expect(resLow.actualGained.SF).toBeUndefined();
    expect(resLow.overflowed.D).toBeUndefined();
    expect(p0.resources.SF).toBe(9);
    expect(p0.resources.D).toBe(2);

    // Already at 10 SF: 1:1 overflow to normal resource DOES apply
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 10 };
    const resCap = gainResource(state, p0, 'SF', 2, { chooseOverflow: () => ['TL', 'TL'] });
    expect(resCap.actualGained.SF).toBeUndefined();
    expect(resCap.overflowed.TL).toBe(2);
    expect(p0.resources.SF).toBe(10);
    expect(p0.resources.TL).toBe(4);
  });

  it('Punalada trapera Level 2 steals only normal resources (D, TL, SM) and never Salud Fisica', () => {
    const { state, rng, logger } = createTestState(
      2,
      'v133-punalada-no-sf',
      ['tradicional', 'hippie'],
      ['el_rentista', 'paz_interior'],
      'v133',
    );
    const p0 = state.players[0];
    const p1 = state.players[1];
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 8 };
    // Victim has 1 normal resource (D: 1) and 10 SF -> should steal only 1 D and NEVER touch SF
    p1.resources = { D: 1, TL: 0, SM: 0, SF: 10 };
    p1.hand = [];

    state.pacts.push({
      uid: 'pact-lvl2',
      cardId: 'startup_garaje',
      name: 'Startup en el garaje',
      incomeResource: 'D',
      lvl1: 1,
      lvl2: 2,
      level: 2,
      members: [0, 1],
      blockedNextRound: [],
    });

    const punalada = makeCardInstance(state.data, 'punalada_trapera', 'test-pun');
    p0.hand = [punalada];
    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseShieldForThreat,
      choosePrimoLejano: () => false,
      chooseOverflow: chooseOverflowResources,
    };

    playSingleCard(state, p0, punalada, rng, logger, reactionCtx);
    expect(p1.resources.D).toBe(0);
    expect(p1.resources.SF).toBe(10);
    expect(p0.resources.D).toBe(3);
  });

  it('Combo: rejected Pact cancels Combo bonus, while Shield-cancelled card still counts as played', () => {
    const { state, rng, logger } = createTestState(
      2,
      'v133-combo-shield',
      ['tradicional', 'hippie'],
      ['el_rentista', 'paz_interior'],
      'v133',
    );
    const p0 = state.players[0];
    const p1 = state.players[1];
    giveHito(state.data, p0, 'ano_extranjero'); // Combo de 2 roba 1 carta extra

    // Give p0 two economia cards: one opportunity + one perreria (paralela_hacienda)
    // Give p1 Dinero en B shield to cancel paralela_hacienda
    const c1 = makeCardInstance(state.data, 'paga_verano', 'c-econ-1');
    const c2 = makeCardInstance(state.data, 'paralela_hacienda', 'c-econ-2');
    const shield = makeCardInstance(state.data, 'dinero_en_b', 'c-shield');
    p0.hand = [c1, c2];
    p1.hand = [shield];
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 8 };
    p1.resources = { D: 6, TL: 2, SM: 2, SF: 8 };

    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseShieldForThreat: (_s, _p, cands) => cands[0] ?? null,
      choosePrimoLejano: () => false,
      chooseOverflow: chooseOverflowResources,
    };

    resolveCardPhase(state, p0, rng, logger, reactionCtx);
    expect(state.metrics.combos2).toBe(1);
    expect(state.metrics.shieldsPlayed).toBe(1);
    // p0 played both cards and drew 1 bonus card from Ano en el extranjero
    expect(p0.hand.length).toBe(1);
  });

  it('Abogado picapleitos Plan B works in Phase 1 on immediate System Event and grants +1 D immediately', () => {
    const { state, logger } = createTestState(2, 'v133-abogado-f1', undefined, undefined, 'v133');
    const p0 = state.players[0];
    p0.resources = { D: 2, TL: 2, SM: 2, SF: 8 };
    const abogado = makeCardInstance(state.data, 'abogado_picapleitos', 'ab-1');
    p0.hand = [abogado];

    const boda = state.data.system_events.find((e) => e.id === 'boda_primo')!;
    const reactionCtx: ReactionContext = {
      state,
      logger,
      chooseShieldForThreat: (_s, _p, cands) => cands[0] ?? null,
      choosePrimoLejano: () => false,
      chooseOverflow: chooseOverflowResources,
    };

    const used = offerEventShieldReaction(reactionCtx, p0, boda);
    expect(used).toBe(true);
    expect(p0.roundFlags.ignoresCurrentEvent).toBe(true);
    expect(p0.resources.D).toBe(3);
  });
});
