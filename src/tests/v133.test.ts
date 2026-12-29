import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { GameData, PlayerScoreBreakdown } from '../engine/types';
import type { CardTextsData } from '../engine/interactive/types';
import { validateGameData } from '../engine/validator';
import { compareScoreBreakdowns, evaluatePlayerScore, getNormalResourcesTotal } from '../engine/scoring';
import { createTestState, giveHito, loadRealGameData } from './helpers';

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
});
