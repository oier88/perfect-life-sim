import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const { simulateGame } = await server.ssrLoadModule('/src/engine/simulator.ts');
  const { deriveSeed } = await server.ssrLoadModule('/src/engine/prng.ts');
  const { BatchAccumulator } = await server.ssrLoadModule('/src/analytics/aggregator.ts');

  const dataPath = resolve(process.cwd(), 'public/perfect_life_v1.3.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf-8'));

  const tAllStart = performance.now();
  const sizes = [2, 3, 4, 5, 6];
  const gamesPerSize = 2000;
  const capHitos = data.config.max_hitos_per_player ?? 4;

  const scalability = [];
  const fullBySize = {};

  for (const playerCount of sizes) {
    const baseSeed = `audit-v13-${playerCount}p`;
    const t0 = performance.now();
    const acc = new BatchAccumulator(data, playerCount, baseSeed);

    let hitosDeckEmptyCount = 0;
    let hitosDeckEmptyRoundSum = 0;
    let hitosAllBoughtCount = 0;
    let hitosAllBoughtRoundSum = 0;
    let totalReshuffles = 0;
    let totalEmptyDeckEvents = 0;
    let seatsAtCap4 = 0;
    let totalSeats = 0;
    let penalizedSeats = 0;
    let penalizedPtsSum = 0;
    const seatWins = Array.from({ length: playerCount }, () => 0);
    const colTiers = { total: 0, lt3: 0, eq3: 0, eq4: 0, winsLt3: 0, winsEq3: 0, winsEq4: 0 };

    for (let i = 0; i < gamesPerSize; i++) {
      const res = simulateGame(data, {
        playerCount,
        seed: deriveSeed(baseSeed, i),
        enableLogs: false,
      });
      acc.addGame(res);

      seatWins[res.winnerId] += 1;
      totalReshuffles += res.metrics.deckReshuffles;
      totalEmptyDeckEvents += res.metrics.deckCompletelyEmptyEvents;

      if (res.metrics.hitosDeckEmptyRound !== null) {
        hitosDeckEmptyCount += 1;
        hitosDeckEmptyRoundSum += res.metrics.hitosDeckEmptyRound;
      }
      if (res.metrics.hitosAllBoughtRound !== null) {
        hitosAllBoughtCount += 1;
        hitosAllBoughtRoundSum += res.metrics.hitosAllBoughtRound;
      }

      for (const s of res.scores) {
        totalSeats += 1;
        if (s.hitosCount >= capHitos) seatsAtCap4 += 1;
        if (s.sufferedSfPenalty) {
          penalizedSeats += 1;
          penalizedPtsSum += s.sfPenaltyFinal;
        }
        if (s.dreamId === 'coleccionista') {
          colTiers.total += 1;
          if (s.hitosCount >= 4) {
            colTiers.eq4 += 1;
            if (s.isWinner) colTiers.winsEq4 += 1;
          } else if (s.hitosCount === 3) {
            colTiers.eq3 += 1;
            if (s.isWinner) colTiers.winsEq3 += 1;
          } else {
            colTiers.lt3 += 1;
            if (s.isWinner) colTiers.winsLt3 += 1;
          }
        }
      }
    }

    const summary = acc.finalize(performance.now() - t0);

    scalability.push({
      playerCount,
      gamesCount: gamesPerSize,
      durationSec: +(summary.meta.durationMs / 1000).toFixed(2),
      fairWinRate: +(100 / playerCount).toFixed(2),
      avgHitosPerPlayer: +summary.global.avgHitosPerPlayer.toFixed(2),
      pctAtCap4: +((seatsAtCap4 / totalSeats) * 100).toFixed(2),
      hitosDeckEmptyPct: +((hitosDeckEmptyCount / gamesPerSize) * 100).toFixed(2),
      hitosDeckEmptyAvgRound:
        hitosDeckEmptyCount > 0 ? +(hitosDeckEmptyRoundSum / hitosDeckEmptyCount).toFixed(2) : null,
      hitosAllBoughtPct: +((hitosAllBoughtCount / gamesPerSize) * 100).toFixed(2),
      hitosAllBoughtAvgRound:
        hitosAllBoughtCount > 0 ? +(hitosAllBoughtRoundSum / hitosAllBoughtCount).toFixed(2) : null,
      avgReshuffles: +(totalReshuffles / gamesPerSize).toFixed(3),
      totalEmptyDeckEvents,
      seat1WinRate: +((seatWins[0] / gamesPerSize) * 100).toFixed(2),
      seatLastWinRate: +((seatWins[playerCount - 1] / gamesPerSize) * 100).toFixed(2),
      seatDeltaFirstVsLast: +(
        ((seatWins[0] - seatWins[playerCount - 1]) / gamesPerSize) *
        100
      ).toFixed(2),
      seatWinRates: seatWins.map((w) => +((w / gamesPerSize) * 100).toFixed(2)),
      sfPenaltyRate: +summary.global.sfPenaltyRate.toFixed(2),
      avgFinalSf: +summary.global.avgFinalSf.toFixed(2),
      avgPenaltyPtsGlobal: +summary.global.avgSfPenaltyPoints.toFixed(3),
      avgPenaltyPtsPenalized:
        penalizedSeats > 0 ? +(penalizedPtsSum / penalizedSeats).toFixed(2) : 0,
      overallObjectiveRate: +summary.global.overallObjectiveRate.toFixed(2),
      avgPlayerScore: +summary.global.avgPlayerScore.toFixed(2),
      avgWinningScore: +summary.global.avgWinningScore.toFixed(2),
      coleccionistaTiers: colTiers,
    });

    if (playerCount === 2 || playerCount === 4 || playerCount === 6) {
      fullBySize[`p${playerCount}`] = {
        characters: summary.characters,
        dreams: summary.dreams,
        hitos: summary.hitos,
      };
    }
  }

  const report = {
    version: data.meta.version,
    totalGames: sizes.length * gamesPerSize,
    totalDurationSec: +((performance.now() - tAllStart) / 1000).toFixed(2),
    scalability,
    fullBySize,
  };

  const outDir =
    '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/6af27adc-481a-4723-9b9b-d7bc0ce33b5b/scratch';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/audit_v13_final.json`, JSON.stringify(report, null, 2));
  console.log(`Audit v1.3 completed in ${report.totalDurationSec}s (${report.totalGames} games).`);
} finally {
  await server.close();
}
