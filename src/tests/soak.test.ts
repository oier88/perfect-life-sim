import { describe, expect, it } from 'vitest';
import { deriveSeed } from '../engine/prng';
import { simulateGame } from '../engine/simulator';
import { loadRealGameData } from './helpers';

describe('Determinismo estricto y estabilidad (soak test)', () => {
  it('produce resultados y logs idénticos byte a byte con la misma semilla', () => {
    const data = loadRealGameData();
    const runA = simulateGame(data, { playerCount: 4, seed: 'determinism-check-42', enableLogs: true });
    const runB = simulateGame(data, { playerCount: 4, seed: 'determinism-check-42', enableLogs: true });

    expect(runA).toEqual(runB);
    expect(runA.logs.length).toBeGreaterThan(40);
  });

  it('ejecuta 500 partidas completas (2, 3, 4, 5 y 6 jugadores) sin errores ni invariantes rotos', () => {
    const data = loadRealGameData();
    const counts = [2, 3, 4, 5, 6];
    let totalPacts = 0;
    let totalCombos = 0;
    let totalHitos = 0;

    for (const playerCount of counts) {
      for (let i = 0; i < 100; i++) {
        const res = simulateGame(data, {
          playerCount,
          seed: deriveSeed(`soak-${playerCount}p`, i),
          enableLogs: false,
        });

        expect(res.scores).toHaveLength(playerCount);
        expect(res.scores[0].isWinner).toBe(true);
        for (const s of res.scores) {
          expect(s.finalResources.D).toBeGreaterThanOrEqual(0);
          expect(s.finalResources.TL).toBeGreaterThanOrEqual(0);
          expect(s.finalResources.SM).toBeGreaterThanOrEqual(0);
          expect(s.finalResources.SF).toBeGreaterThanOrEqual(0);
          expect(s.finalResources.SF).toBeLessThanOrEqual(data.config.sf_cap);
          expect(s.hitosCount).toBeLessThanOrEqual(data.config.max_hitos_per_player ?? 99);
          expect(Number.isInteger(s.totalScore)).toBe(true);
          totalHitos += s.hitosCount;
        }
        totalPacts += res.metrics.pactsCreated;
        totalCombos += res.metrics.combos2 + res.metrics.combos3;
      }
    }

    // Comprobar que el motor ejercita de verdad pactos, hitos y combos
    expect(totalHitos).toBeGreaterThan(200);
    expect(totalPacts).toBeGreaterThan(50);
    expect(totalCombos).toBeGreaterThan(50);
  });

  it('agrega métricas con BatchAccumulator y genera CSV válido con todas las secciones', async () => {
    const { BatchAccumulator } = await import('../analytics/aggregator');
    const { buildSummaryCsv } = await import('../analytics/exporter');
    const data = loadRealGameData();
    const acc = new BatchAccumulator(data, 4, 'csv-test');

    for (let i = 0; i < 20; i++) {
      acc.addGame(simulateGame(data, { playerCount: 4, seed: deriveSeed('csv-test', i), enableLogs: false }));
    }

    const summary = acc.finalize(123);
    expect(summary.meta.gamesCount).toBe(20);
    expect(summary.characters).toHaveLength(10);
    expect(summary.dreams).toHaveLength(12);
    expect(summary.hitos).toHaveLength(24);

    const csv = buildSummaryCsv(summary);
    expect(csv).toContain('PERSONAJE_ID');
    expect(csv).toContain('SUENO_ID');
    expect(csv).toContain('HITO_ID');
    expect(csv).toContain('Pactos creados');
  });
});
