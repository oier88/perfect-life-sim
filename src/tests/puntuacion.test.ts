import { describe, expect, it } from 'vitest';
import { loadRealGameData } from './helpers';
import {
  applyValidatedPensionMoves,
  buildBreakdownMatrix,
  buildOlympicCeremonyPlan,
  computeBaseRevealOrder,
  computeFinalAwards,
  formatSummaryText,
  getOutOfPodiumEntries,
  scoreAndRankPlayers,
  scoreSingleEntry,
} from '../puntuacion/calc';
import { generateUnambiguousCode, normalizePlayer, normalizeRoom, toSafeArray } from '../puntuacion/roomStore';
import { shouldStartOrTransitionCeremony } from '../puntuacion/ceremonySync';
import type { PlayerEntryInput } from '../puntuacion/types';

const data = loadRealGameData();

function makeEntry(overrides: Partial<PlayerEntryInput> & { id: string; name: string; dreamId: string }): PlayerEntryInput {
  return {
    resources: { D: 3, TL: 3, SM: 3, SF: 8 },
    hitoIds: [],
    pensionMoves: [],
    pactStatus: 'none',
    submittedAt: 1,
    deviceOrigin: 'local',
    ...overrides,
  };
}

describe('Calculadora oficial de puntuación final (puntuacion.html)', () => {
  it('calcula correctamente los 12 Sueños Secretos con multiplicadores y objetivos exactos', () => {
    // 1. El Rentista: D x2 | +2 si >=3 Hitos
    const rRentista = scoreSingleEntry(
      data,
      makeEntry({
        id: '1',
        name: 'A',
        dreamId: 'rentista',
        resources: { D: 5, TL: 2, SM: 2, SF: 8 },
        hitoIds: ['huerto_urbano', 'perro_adoptado', 'teletrabajo'], // 3+3+3 = 9
      }),
    );
    // 5*2 + 2 + 2 + 8 = 22 + 9 + 2 = 33
    expect(rRentista.evaluation.objectiveMet).toBe(true);
    expect(rRentista.evaluation.objectiveBonusPoints).toBe(2);
    expect(rRentista.evaluation.totalScore).toBe(33);

    // 2. Que me quiten lo bailao: TL x2 | +2 si TL-D >= 2 y >=2 Hitos
    const rBailao = scoreSingleEntry(
      data,
      makeEntry({
        id: '2',
        name: 'B',
        dreamId: 'que_me_quiten_lo_bailao',
        resources: { D: 2, TL: 4, SM: 1, SF: 8 },
        hitoIds: ['huerto_urbano', 'robot_aspirador'], // 6
      }),
    );
    // 2 + 8 + 1 + 8 = 19 + 6 + 2 = 27
    expect(rBailao.evaluation.objectiveMet).toBe(true);
    expect(rBailao.evaluation.totalScore).toBe(27);

    // 3. Paz Interior: SM x2 | +2 si SF >= 8 y >=1 Hito
    const rPaz = scoreSingleEntry(
      data,
      makeEntry({
        id: '3',
        name: 'C',
        dreamId: 'paz_interior',
        resources: { D: 1, TL: 1, SM: 5, SF: 8 },
        hitoIds: ['huerto_urbano'], // 3
      }),
    );
    // 1 + 1 + 10 + 8 = 20 + 3 + 2 = 25
    expect(rPaz.evaluation.objectiveMet).toBe(true);
    expect(rPaz.evaluation.totalScore).toBe(25);

    // 4. Alma Libre: TL x2 | +5 si 0 Pactos activos (incluidos en solitario) y >=2 Hitos
    const rAlmaOk = scoreSingleEntry(
      data,
      makeEntry({
        id: '4',
        name: 'D',
        dreamId: 'alma_libre',
        resources: { D: 1, TL: 4, SM: 1, SF: 8 },
        hitoIds: ['huerto_urbano', 'robot_aspirador'],
        pactStatus: 'none',
      }),
    );
    expect(rAlmaOk.evaluation.objectiveMet).toBe(true);
    expect(rAlmaOk.evaluation.objectiveBonusPoints).toBe(5);
    expect(rAlmaOk.evaluation.totalScore).toBe(1 + 8 + 1 + 8 + 6 + 5);

    const rAlmaSoloFail = scoreSingleEntry(
      data,
      makeEntry({
        id: '4b',
        name: 'D2',
        dreamId: 'alma_libre',
        resources: { D: 1, TL: 4, SM: 1, SF: 8 },
        hitoIds: ['huerto_urbano', 'robot_aspirador'],
        pactStatus: 'lvl1', // incluye Pacto en solitario -> rompe Alma Libre
      }),
    );
    expect(rAlmaSoloFail.evaluation.objectiveMet).toBe(false);
    expect(rAlmaSoloFail.evaluation.objectiveBonusPoints).toBe(0);

    // 5. Millonario en Terapia: D x1.5, SM x1.5 | +6 si D>=4 y SM>=4
    const rMill = scoreSingleEntry(
      data,
      makeEntry({
        id: '5',
        name: 'E',
        dreamId: 'millonario_terapia',
        resources: { D: 5, TL: 2, SM: 5, SF: 8 },
      }),
    );
    // 7.5 + 2 + 7.5 + 8 = 25.0 + 6 = 31
    expect(rMill.evaluation.totalExact).toBe(31);
    expect(rMill.evaluation.totalScore).toBe(31);

    // 6. Nómada Digital: D x1.5, TL x1.5 | +6 si D>=4 y TL>=4
    const rNom1 = scoreSingleEntry(
      data,
      makeEntry({
        id: '6',
        name: 'F',
        dreamId: 'nomada_digital',
        resources: { D: 3, TL: 3, SM: 0, SF: 8 },
      }),
    );
    // 4.5 + 4.5 + 0 + 8 = 17.0 -> 17 (NO 18)
    expect(rNom1.evaluation.totalExact).toBe(17);
    expect(rNom1.evaluation.totalScore).toBe(17);

    const rNom2 = scoreSingleEntry(
      data,
      makeEntry({
        id: '6b',
        name: 'F2',
        dreamId: 'nomada_digital',
        resources: { D: 3, TL: 2, SM: 0, SF: 8 },
      }),
    );
    // 4.5 + 3.0 + 0 + 8 = 15.5 -> 16
    expect(rNom2.evaluation.totalExact).toBe(15.5);
    expect(rNom2.evaluation.totalScore).toBe(16);

    // 7. Bohemio: TL x1.5, SM x1.5 | +5 si TL>=4 y SM>=4
    const rBoh = scoreSingleEntry(
      data,
      makeEntry({
        id: '7',
        name: 'G',
        dreamId: 'bohemio_feliz',
        resources: { D: 0, TL: 5, SM: 4, SF: 8 },
      }),
    );
    // 0 + 7.5 + 6 + 8 + 5 = 26.5 -> 27
    expect(rBoh.evaluation.totalExact).toBe(26.5);
    expect(rBoh.evaluation.totalScore).toBe(27);

    // 8. Eterna Juventud: SF x2 | +4 si SF >= 9
    const rJuv = scoreSingleEntry(
      data,
      makeEntry({
        id: '8',
        name: 'H',
        dreamId: 'eterna_juventud',
        resources: { D: 2, TL: 2, SM: 2, SF: 9 },
      }),
    );
    // 2 + 2 + 2 + 18 + 4 = 28
    expect(rJuv.evaluation.objectiveMet).toBe(true);
    expect(rJuv.evaluation.totalScore).toBe(28);

    // 9. Coleccionista de Logros: Hitos x1.5 | +4 con 3 Hitos, +7 con 4 Hitos
    const rCol3 = scoreSingleEntry(
      data,
      makeEntry({
        id: '9',
        name: 'I',
        dreamId: 'coleccionista',
        resources: { D: 1, TL: 1, SM: 1, SF: 8 },
        hitoIds: ['huerto_urbano', 'robot_aspirador', 'teletrabajo'], // 9 * 1.5 = 13.5
      }),
    );
    // 11 + 13.5 + 4 = 28.5 -> 29
    expect(rCol3.evaluation.objectiveBonusPoints).toBe(4);
    expect(rCol3.evaluation.totalExact).toBe(28.5);
    expect(rCol3.evaluation.totalScore).toBe(29);

    const rCol4 = scoreSingleEntry(
      data,
      makeEntry({
        id: '9b',
        name: 'I2',
        dreamId: 'coleccionista',
        resources: { D: 1, TL: 1, SM: 1, SF: 8 },
        hitoIds: ['piso_propiedad', 'coche_familiar', 'plan_pensiones', 'teletrabajo'], // 4+4+4+3=15 * 1.5 = 22.5
      }),
    );
    // 11 + 22.5 + 7 = 40.5 -> 41
    expect(rCol4.evaluation.objectiveBonusPoints).toBe(7);
    expect(rCol4.evaluation.totalExact).toBe(40.5);
    expect(rCol4.evaluation.totalScore).toBe(41);

    // 10. El Equilibrista: recurso normal más bajo x3 (en empate, solo uno) | +6 si D,TL,SM >= 4
    const rEqTie = scoreSingleEntry(
      data,
      makeEntry({
        id: '10',
        name: 'J',
        dreamId: 'equilibrista',
        resources: { D: 4, TL: 4, SM: 6, SF: 8 },
      }),
    );
    // Solo un 4 se multiplica x3: 4*3 + 4 + 6 + 8 = 30, +6 objetivo = 36
    expect(rEqTie.evaluation.lowestNormalKey).toBe('D');
    expect(rEqTie.evaluation.resourceRawWeightedSum).toBe(30);
    expect(rEqTie.evaluation.objectiveBonusPoints).toBe(6);
    expect(rEqTie.evaluation.totalScore).toBe(36);

    // 11. Señor/a de su Casa: D x1.5, +2 por Hito Hogar | +3 con 1 Hogar, +6 con 2+
    const rCasa = scoreSingleEntry(
      data,
      makeEntry({
        id: '11',
        name: 'K',
        dreamId: 'senor_casa',
        resources: { D: 3, TL: 2, SM: 2, SF: 8 },
        hitoIds: ['piso_propiedad', 'hipoteca_tipo_fijo'], // 4+3=7, 2 Hogar -> +4 extra Hogar, +6 objetivo
      }),
    );
    // Recursos: 4.5 + 2 + 2 + 8 = 16.5; Hitos: 7; Hogar: 4; Obj: 6 => 33.5 -> 34
    expect(rCasa.evaluation.hogarHitosCount).toBe(2);
    expect(rCasa.evaluation.hogarBonusPoints).toBe(4);
    expect(rCasa.evaluation.objectiveBonusPoints).toBe(6);
    expect(rCasa.evaluation.totalExact).toBe(33.5);
    expect(rCasa.evaluation.totalScore).toBe(34);

    // 12. Compartir es vivir: SM x1.5, D x1.5 | +4 Nivel 1 (incluye en solitario), +7 Nivel 2
    const rComp1 = scoreSingleEntry(
      data,
      makeEntry({
        id: '12',
        name: 'L1',
        dreamId: 'vida_en_pareja',
        resources: { D: 3, TL: 2, SM: 3, SF: 8 },
        pactStatus: 'lvl1',
      }),
    );
    // 4.5 + 2 + 4.5 + 8 + 4 = 23.0 -> 23
    expect(rComp1.evaluation.objectiveMet).toBe(true);
    expect(rComp1.evaluation.objectiveBonusPoints).toBe(4);
    expect(rComp1.evaluation.totalScore).toBe(23);

    const rComp2 = scoreSingleEntry(
      data,
      makeEntry({
        id: '12b',
        name: 'L2',
        dreamId: 'vida_en_pareja',
        resources: { D: 3, TL: 2, SM: 3, SF: 8 },
        pactStatus: 'lvl2',
      }),
    );
    expect(rComp2.evaluation.objectiveBonusPoints).toBe(7);
    expect(rComp2.evaluation.totalScore).toBe(26);

    const rCompBoth = scoreSingleEntry(
      data,
      makeEntry({
        id: '12c',
        name: 'L3',
        dreamId: 'vida_en_pareja',
        resources: { D: 3, TL: 2, SM: 3, SF: 8 },
        pactStatus: 'both',
      }),
    );
    expect(rCompBoth.evaluation.maxActivePactLevel).toBe(2);
    expect(rCompBoth.evaluation.objectiveBonusPoints).toBe(7);
    expect(rCompBoth.evaluation.totalScore).toBe(26);
  });

  it('aplica Plan de pensiones privado + Perro adoptado + Fisio en nómina y revalida movimientos si bajan recursos', () => {
    const entry = makeEntry({
      id: 'pen-1',
      name: 'Marta',
      dreamId: 'equilibrista',
      resources: { D: 6, TL: 4, SM: 2, SF: 5 },
      hitoIds: ['plan_pensiones', 'perro_adoptado', 'fisio_nomina'], // 4+3+3 = 10
      pensionMoves: [
        { from: 'D', to: 'SM' },
        { from: 'D', to: 'SM' },
      ],
    });
    const res = scoreSingleEntry(data, entry);
    // Tras reajuste: D=4, TL=4, SM=4, SF=5 -> Equilibrista x3 en uno: 12+4+4+5=25
    // Hitos=10, Obj=+6, SF umbral 7 (Perro) -> raw penalty 2, Fisio -1 -> final penalty 1
    // Total: 25 + 10 + 6 - 1 = 40
    expect(res.finalResources).toEqual({ D: 4, TL: 4, SM: 4, SF: 5 });
    expect(res.evaluation.sfThreshold).toBe(7);
    expect(res.evaluation.sfPenaltyRaw).toBe(2);
    expect(res.evaluation.sfPenaltyFinal).toBe(1);
    expect(res.evaluation.totalScore).toBe(40);

    // Revalidación cuando D baja a 1: solo 1 de los 2 movimientos es válido
    const reval = applyValidatedPensionMoves(
      { D: 1, TL: 4, SM: 2, SF: 8 },
      [
        { from: 'D', to: 'SM' },
        { from: 'D', to: 'SM' },
      ],
      true,
    );
    expect(reval.validMoves).toHaveLength(1);
    expect(reval.finalResources).toEqual({ D: 0, TL: 4, SM: 3, SF: 8 });
  });

  it('resuelve los 3 criterios de desempate en orden estricto y detecta victoria compartida', () => {
    // 1.er desempate: más Hitos de Vida (ambos 25 pts)
    const t1 = scoreAndRankPlayers(data, [
      makeEntry({ id: 'a', name: 'A', dreamId: 'paz_interior', resources: { D: 5, TL: 5, SM: 3, SF: 9 }, hitoIds: [] }), // 5+5+6+9=25, 0 Hitos
      makeEntry({ id: 'b', name: 'B', dreamId: 'paz_interior', resources: { D: 4, TL: 4, SM: 2, SF: 8 }, hitoIds: ['huerto_urbano'] }), // 4+4+4+8 + 3 + 2 = 25, 1 Hito
    ]);
    expect(t1[0].entry.id).toBe('b');
    expect(t1[0].tieBreakReason).toContain('Hitos');

    // 2.º desempate: mayor Salud Física final (mismos puntos y mismos Hitos)
    const t2 = scoreAndRankPlayers(data, [
      makeEntry({ id: 'a', name: 'A', dreamId: 'rentista', resources: { D: 4, TL: 4, SM: 4, SF: 8 }, hitoIds: [] }), // 8+4+4+8=24
      makeEntry({ id: 'b', name: 'B', dreamId: 'rentista', resources: { D: 4, TL: 3, SM: 4, SF: 9 }, hitoIds: [] }), // 8+3+4+9=24, SF=9 > 8
    ]);
    expect(t2[0].entry.id).toBe('b');
    expect(t2[0].tieBreakReason).toContain('Salud Física');

    // 3.er desempate: mayor suma de recursos normales (mismos puntos, mismos Hitos, misma SF)
    const t3 = scoreAndRankPlayers(data, [
      makeEntry({ id: 'a', name: 'A', dreamId: 'rentista', resources: { D: 6, TL: 2, SM: 2, SF: 8 }, hitoIds: [] }), // 12+2+2+8=24, norm=10
      makeEntry({ id: 'b', name: 'B', dreamId: 'rentista', resources: { D: 4, TL: 4, SM: 4, SF: 8 }, hitoIds: [] }), // 8+4+4+8=24, norm=12
    ]);
    expect(t3[0].entry.id).toBe('b');
    expect(t3[0].tieBreakReason).toContain('recursos normales');

    // Victoria compartida: todo exactamente igual
    const tShared = scoreAndRankPlayers(data, [
      makeEntry({ id: 'a', name: 'Ana', dreamId: 'rentista', resources: { D: 4, TL: 4, SM: 4, SF: 8 }, hitoIds: [] }),
      makeEntry({ id: 'b', name: 'Luis', dreamId: 'rentista', resources: { D: 4, TL: 4, SM: 4, SF: 8 }, hitoIds: [] }),
    ]);
    expect(tShared[0].rank).toBe(1);
    expect(tShared[1].rank).toBe(1);
    expect(tShared[0].isWinner).toBe(true);
    expect(tShared[1].isWinner).toBe(true);
    expect(tShared[0].tieBreakReason).toContain('victoria compartida');
  });

  it('ordena revelación base de menor a mayor, genera menciones y códigos sin ambigüedades', () => {
    const entries = [
      makeEntry({ id: 'high', name: 'Alta', dreamId: 'rentista', resources: { D: 6, TL: 4, SM: 4, SF: 9 } }),
      makeEntry({ id: 'low', name: 'Baja', dreamId: 'eterna_juventud', resources: { D: 1, TL: 1, SM: 1, SF: 10 } }),
    ];
    const order = computeBaseRevealOrder(data, entries);
    expect(order).toEqual(['low', 'high']);

    const ranked = scoreAndRankPlayers(data, entries);
    const awards = computeFinalAwards(ranked);
    expect(awards.length).toBeGreaterThan(0);
    const summary = formatSummaryText(ranked, awards);
    expect(summary).toContain('Perfect Life');
    expect(summary).not.toContain('v1.3.3');

    for (let i = 0; i < 50; i++) {
      const code = generateUnambiguousCode(4);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    }
  });

  it('normaliza salas de Firebase con arrays eliminados (hitoIds/pensionMoves undefined, objetos numéricos, players vacío) y pactStatus both', () => {
    expect(toSafeArray(undefined)).toEqual([]);
    expect(toSafeArray(null)).toEqual([]);
    expect(toSafeArray({ 0: 'piso_propiedad', 1: 'perro_adoptado' })).toEqual([
      'piso_propiedad',
      'perro_adoptado',
    ]);

    // Simular payload real de Firebase donde todos los arrays vacíos fueron eliminados
    const rawFirebaseRoom = {
      code: 'ABCD',
      createdAt: 1700000000000,
      phase: 'base_ranking',
      ceremonyRunId: 'cer_abc',
      players: {
        p1: {
          id: 'p1',
          name: 'Ana',
          resources: { D: 4, TL: 3, SM: 3, SF: 8 },
          // hitoIds y pensionMoves AUSENTES (eliminados por Firebase)
          pactStatus: 'both',
          dreamId: 'vida_en_pareja',
          submittedAt: 100,
          deviceOrigin: 'remote',
        },
        p2: {
          id: 'p2',
          name: 'Luis',
          resources: { D: 5, TL: 2, SM: 2, SF: 9 },
          // Firebase devolvió hitoIds como objeto con claves numéricas
          hitoIds: { 0: 'piso_propiedad', 1: 'teletrabajo' },
          pactStatus: 'none',
          dreamId: 'rentista',
          submittedAt: 200,
          deviceOrigin: 'remote',
        },
      },
    };

    const norm = normalizeRoom('ABCD', rawFirebaseRoom);
    expect(norm).not.toBeNull();
    expect(norm!.revealOrder).toEqual([]);
    expect(norm!.players.p1.hitoIds).toEqual([]);
    expect(norm!.players.p1.pensionMoves).toEqual([]);
    expect(norm!.players.p1.pactStatus).toBe('both');
    expect(norm!.players.p2.hitoIds).toEqual(['piso_propiedad', 'teletrabajo']);
    expect(norm!.players.p2.pensionMoves).toEqual([]);

    // Puntuar directamente sin lanzar "Cannot read properties of undefined (reading 'map')"
    const ranked = scoreAndRankPlayers(data, Object.values(norm!.players));
    expect(ranked).toHaveLength(2);
    const ana = ranked.find((r) => r.entry.id === 'p1')!;
    expect(ana.evaluation.maxActivePactLevel).toBe(2);
    expect(ana.evaluation.objectiveBonusPoints).toBe(7);

    // Sala con players vacío/ausente
    const emptyRoom = normalizeRoom('WXYZ', { createdAt: 1700000000000 });
    expect(emptyRoom).not.toBeNull();
    expect(emptyRoom!.players).toEqual({});
    expect(normalizePlayer('x', null)).toBeNull();
  });

  it('evita reiniciar la ceremonia cuando llegan snapshots idénticos de polling/SSE con el mismo ceremonyRunId y fase', () => {
    const snapBase = {
      phase: 'base_ranking' as const,
      ceremonyRunId: 'cer_run_1',
      revealStep: 1,
      podiumStep: 0,
    };
    // Transición lobby -> base_ranking: SÍ arranca
    const t1 = shouldStartOrTransitionCeremony('', snapBase);
    expect(t1.shouldTransition).toBe(true);

    // Snapshot idéntico de polling 2.5s después: NO debe reiniciar
    const t2 = shouldStartOrTransitionCeremony(t1.nextSyncKey, { ...snapBase });
    expect(t2.shouldTransition).toBe(false);

    // Anfitrión pulsa Continuar -> phase: 'revealing' con mismo ceremonyRunId: SÍ transiciona
    const snapRev = { ...snapBase, phase: 'revealing' as const, revealStep: 2 };
    const t3 = shouldStartOrTransitionCeremony(t1.nextSyncKey, snapRev);
    expect(t3.shouldTransition).toBe(true);

    // Polling idéntico durante la tragaperras: NO reinicia
    const t4 = shouldStartOrTransitionCeremony(t3.nextSyncKey, { ...snapRev });
    expect(t4.shouldTransition).toBe(false);

    // Repetir ceremonia genera nuevo ceremonyRunId -> SÍ reinicia
    const snapReplay = { ...snapBase, ceremonyRunId: 'cer_run_2', revealStep: 3 };
    const t5 = shouldStartOrTransitionCeremony(t3.nextSyncKey, snapReplay);
    expect(t5.shouldTransition).toBe(true);
  });

  it('calcula correctamente ceremonias de 2, 3 y 6 jugadores y resetea Plan de pensiones al desmarcar el Hito', () => {
    // 6 jugadores (cubre fuera del podio 4.º-6.º + podio 1.º-3.º)
    const sixEntries: PlayerEntryInput[] = [
      makeEntry({ id: 'p1', name: 'Jugador Uno Largo', dreamId: 'rentista', resources: { D: 8, TL: 2, SM: 2, SF: 9 }, hitoIds: ['piso_propiedad', 'coche_familiar', 'teletrabajo'] }),
      makeEntry({ id: 'p2', name: 'Jugador Dos Largo', dreamId: 'eterna_juventud', resources: { D: 3, TL: 3, SM: 3, SF: 10 }, hitoIds: ['perro_adoptado', 'gimnasio_constante'] }),
      makeEntry({ id: 'p3', name: 'Jugador Tres', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 6, SF: 8 }, hitoIds: ['terapia_semanal'] }),
      makeEntry({ id: 'p4', name: 'Jugador Cuatro', dreamId: 'bohemio_feliz', resources: { D: 1, TL: 4, SM: 4, SF: 8 } }),
      makeEntry({ id: 'p5', name: 'Jugador Cinco', dreamId: 'nomada_digital', resources: { D: 3, TL: 3, SM: 1, SF: 7 } }),
      makeEntry({ id: 'p6', name: 'Jugador Seis', dreamId: 'coleccionista', resources: { D: 1, TL: 1, SM: 1, SF: 6 } }),
    ];
    const ranked6 = scoreAndRankPlayers(data, sixEntries);
    expect(ranked6).toHaveLength(6);
    expect(ranked6.slice(0, 3)).toHaveLength(3);
    expect(ranked6.slice(3)).toHaveLength(3); // 4.º, 5.º y 6.º fuera del podio
    expect(ranked6[0].rank).toBe(1);
    expect(ranked6[5].rank).toBe(6);

    // 3 jugadores (sin paso fuera del podio)
    const ranked3 = scoreAndRankPlayers(data, sixEntries.slice(0, 3));
    expect(ranked3).toHaveLength(3);
    expect(ranked3.slice(3)).toHaveLength(0);

    // 2 jugadores (sin paso fuera del podio ni 3.º puesto)
    const ranked2 = scoreAndRankPlayers(data, sixEntries.slice(0, 2));
    expect(ranked2).toHaveLength(2);

    // Reset de Plan de pensiones privado al desmarcar el Hito (hasPlanPensiones = false)
    const resetRes = applyValidatedPensionMoves(
      { D: 5, TL: 2, SM: 2, SF: 8 },
      [
        { from: 'D', to: 'SM' },
        { from: 'D', to: 'TL' },
      ],
      false,
    );
    expect(resetRes.validMoves).toEqual([]);
    expect(resetRes.finalResources).toEqual({ D: 5, TL: 2, SM: 2, SF: 8 });
  });

  it('aplica ranking olímpico real en empates absolutos: 1+4 en 2.º, empate en 1.º, empate en 3.º y empate en 4.º', () => {
    const baseEntries: PlayerEntryInput[] = [
      makeEntry({ id: 'p1', name: 'Primero', dreamId: 'rentista', resources: { D: 8, TL: 2, SM: 2, SF: 9 } }),
      makeEntry({ id: 'p2', name: 'Segundo', dreamId: 'eterna_juventud', resources: { D: 3, TL: 3, SM: 3, SF: 10 } }),
      makeEntry({ id: 'p3', name: 'Tercero', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 5, SF: 8 } }),
      makeEntry({ id: 'p4', name: 'Cuarto', dreamId: 'bohemio_feliz', resources: { D: 1, TL: 3, SM: 3, SF: 8 } }),
      makeEntry({ id: 'p5', name: 'Quinto', dreamId: 'nomada_digital', resources: { D: 2, TL: 2, SM: 1, SF: 8 } }),
      makeEntry({ id: 'p6', name: 'Sexto', dreamId: 'coleccionista', resources: { D: 1, TL: 1, SM: 1, SF: 7 } }),
    ];

    // Sin empates en 4, 5 y 6 jugadores: el primero fuera del podio es siempre 4.º
    expect(getOutOfPodiumEntries(scoreAndRankPlayers(data, baseEntries.slice(0, 4))).map((x) => x.displayRank)).toEqual([4]);
    expect(getOutOfPodiumEntries(scoreAndRankPlayers(data, baseEntries.slice(0, 5))).map((x) => x.displayRank)).toEqual([4, 5]);
    expect(getOutOfPodiumEntries(scoreAndRankPlayers(data, baseEntries)).map((x) => x.displayRank)).toEqual([4, 5, 6]);

    // 1) 5 jugadores: 1 ganador + 4 empatados absolutos en 2.º puesto
    const tieFourSecond: PlayerEntryInput[] = [
      makeEntry({ id: 'w1', name: 'Campeón', dreamId: 'rentista', resources: { D: 9, TL: 2, SM: 2, SF: 9 } }),
      makeEntry({ id: 's1', name: 'Emp2A', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 3, SF: 8 } }),
      makeEntry({ id: 's2', name: 'Emp2B', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 3, SF: 8 } }),
      makeEntry({ id: 's3', name: 'Emp2C', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 3, SF: 8 } }),
      makeEntry({ id: 's4', name: 'Emp2D', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 3, SF: 8 } }),
    ];
    const plan1plus4 = buildOlympicCeremonyPlan(scoreAndRankPlayers(data, tieFourSecond));
    expect(plan1plus4.first).toHaveLength(1);
    expect(plan1plus4.second).toHaveLength(4);
    expect(plan1plus4.third).toHaveLength(0);
    expect(plan1plus4.outOfPodiumGroups).toHaveLength(0);
    expect(plan1plus4.showSecondPedestal).toBe(true);
    expect(plan1plus4.showThirdPedestal).toBe(false);

    // 2) Empate absoluto en 1.º puesto (2 co-campeones -> sin escalón de plata, el siguiente es 3.º en bronce)
    const tieTwoFirst: PlayerEntryInput[] = [
      makeEntry({ id: 'f1', name: 'OroA', dreamId: 'rentista', resources: { D: 8, TL: 2, SM: 2, SF: 9 } }),
      makeEntry({ id: 'f2', name: 'OroB', dreamId: 'rentista', resources: { D: 8, TL: 2, SM: 2, SF: 9 } }),
      makeEntry({ id: 'b1', name: 'Bronce', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 3, SF: 8 } }),
      makeEntry({ id: 'o4', name: 'Cuarto', dreamId: 'coleccionista', resources: { D: 1, TL: 1, SM: 1, SF: 8 } }),
    ];
    const planShared1 = buildOlympicCeremonyPlan(scoreAndRankPlayers(data, tieTwoFirst));
    expect(planShared1.hasSharedVictory).toBe(true);
    expect(planShared1.first).toHaveLength(2);
    expect(planShared1.second).toHaveLength(0);
    expect(planShared1.showSecondPedestal).toBe(false);
    expect(planShared1.third).toHaveLength(1);
    expect(planShared1.showThirdPedestal).toBe(true);
    expect(planShared1.outOfPodiumGroups).toHaveLength(1);
    expect(planShared1.outOfPodiumGroups[0].rank).toBe(4);

    // 3) Empate absoluto en 3.º puesto (ambos en bronce; el siguiente pasa a 5.º fuera del podio)
    const tieTwoThird: PlayerEntryInput[] = [
      baseEntries[0],
      baseEntries[1],
      makeEntry({ id: 't3a', name: 'BronceA', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 4, SF: 8 } }),
      makeEntry({ id: 't3b', name: 'BronceB', dreamId: 'paz_interior', resources: { D: 2, TL: 2, SM: 4, SF: 8 } }),
      baseEntries[5],
    ];
    const planTie3 = buildOlympicCeremonyPlan(scoreAndRankPlayers(data, tieTwoThird));
    expect(planTie3.third).toHaveLength(2);
    expect(planTie3.outOfPodiumGroups).toHaveLength(1);
    expect(planTie3.outOfPodiumGroups[0].rank).toBe(5);

    // 4) Empate absoluto en 4.º puesto (agrupados en 4.º · Empate y el último es 6.º)
    const tieTwoFourth: PlayerEntryInput[] = [
      baseEntries[0],
      baseEntries[1],
      baseEntries[2],
      makeEntry({ id: 'o4a', name: 'CuartoA', dreamId: 'bohemio_feliz', resources: { D: 1, TL: 3, SM: 3, SF: 8 } }),
      makeEntry({ id: 'o4b', name: 'CuartoB', dreamId: 'bohemio_feliz', resources: { D: 1, TL: 3, SM: 3, SF: 8 } }),
      baseEntries[5],
    ];
    const planTie4 = buildOlympicCeremonyPlan(scoreAndRankPlayers(data, tieTwoFourth));
    expect(planTie4.outOfPodiumGroups).toHaveLength(2);
    expect(planTie4.outOfPodiumGroups[0].rank).toBe(4);
    expect(planTie4.outOfPodiumGroups[0].isTie).toBe(true);
    expect(planTie4.outOfPodiumGroups[0].players).toHaveLength(2);
    expect(planTie4.outOfPodiumGroups[1].rank).toBe(6);
  });

  it('genera las 6 filas comparativas y resalta correctamente a los líderes por categoría en la matriz de desglose', () => {
    const entries: PlayerEntryInput[] = [
      makeEntry({
        id: 'm1',
        name: 'Elena',
        dreamId: 'rentista',
        resources: { D: 6, TL: 2, SM: 2, SF: 8 }, // Base 18, Sueno +6, Hitos 10, Bonus +2, SF 0 -> Total 36
        hitoIds: ['piso_propiedad', 'perro_adoptado', 'teletrabajo'],
      }),
      makeEntry({
        id: 'm2',
        name: 'Carlos',
        dreamId: 'eterna_juventud',
        resources: { D: 3, TL: 4, SM: 4, SF: 10 }, // Base 21 (lider Base!), Sueno +10 (lider Sueno!), Hitos 0, Bonus +4 (lider Bonus!), SF 0 -> Total 35
        hitoIds: [],
      }),
    ];
    const ranked = scoreAndRankPlayers(data, entries);
    const matrix = buildBreakdownMatrix(ranked);

    expect(matrix.map((r) => r.key)).toEqual(['base', 'dream', 'hitos', 'bonus', 'sf', 'total']);

    const rowBase = matrix.find((r) => r.key === 'base')!;
    expect(rowBase.values.find((v) => v.playerId === 'm2')?.isLeader).toBe(true);
    expect(rowBase.values.find((v) => v.playerId === 'm1')?.isLeader).toBe(false);

    const rowHitos = matrix.find((r) => r.key === 'hitos')!;
    expect(rowHitos.values.find((v) => v.playerId === 'm1')?.isLeader).toBe(true);

    const rowBonus = matrix.find((r) => r.key === 'bonus')!;
    expect(rowBonus.values.find((v) => v.playerId === 'm2')?.display).toBe('+4');
    expect(rowBonus.values.find((v) => v.playerId === 'm2')?.isLeader).toBe(true);

    const rowTotal = matrix.find((r) => r.key === 'total')!;
    expect(rowTotal.values.find((v) => v.playerId === 'm1')?.isLeader).toBe(true);
  });
});
