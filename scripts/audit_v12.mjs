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

  const dataPath = resolve(process.cwd(), 'public/perfect_life_v1.2.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf-8'));

  const tAllStart = performance.now();
  const sizes = [2, 3, 4, 5, 6];
  const gamesPerSize = 2000;

  const scalability = [];
  const fullBySize = {};
  const synergiesBySize = {};
  let cardAudit4pTop8 = [];

  for (const playerCount of sizes) {
    const baseSeed = `audit-v12-${playerCount}p`;
    const t0 = performance.now();
    const acc = new BatchAccumulator(data, playerCount, baseSeed);

    const trackCards = playerCount === 4;
    const trackSynergy = playerCount === 2 || playerCount === 4;

    let hitosDeckEmptyCount = 0;
    let hitosDeckEmptyRoundSum = 0;
    let hitosAllBoughtCount = 0;
    let hitosAllBoughtRoundSum = 0;
    let totalReshuffles = 0;
    let gamesWithEmptyDeck = 0;
    let totalEmptyDeckEvents = 0;
    let penalizedSeats = 0;
    let penalizedPtsSum = 0;
    const seatWins = Array.from({ length: playerCount }, () => 0);

    const pairMap = new Map();
    const cardTotals = new Map();
    if (trackCards) {
      for (const def of data.main_deck) {
        cardTotals.set(def.id, {
          id: def.id,
          name: def.name,
          icon: def.icon,
          type: def.type,
          copies: def.copies,
          played: 0,
          discarded2to1: 0,
          discardedHandLimit: 0,
          discardedOther: 0,
        });
      }
    }

    for (let i = 0; i < gamesPerSize; i++) {
      const res = simulateGame(data, {
        playerCount,
        seed: deriveSeed(baseSeed, i),
        enableLogs: false,
        trackCardStats: trackCards,
      });
      acc.addGame(res);

      seatWins[res.winnerId] += 1;
      totalReshuffles += res.metrics.deckReshuffles;
      if (res.metrics.deckCompletelyEmptyEvents > 0) {
        gamesWithEmptyDeck += 1;
        totalEmptyDeckEvents += res.metrics.deckCompletelyEmptyEvents;
      }
      if (res.metrics.hitosDeckEmptyRound !== null) {
        hitosDeckEmptyCount += 1;
        hitosDeckEmptyRoundSum += res.metrics.hitosDeckEmptyRound;
      }
      if (res.metrics.hitosAllBoughtRound !== null) {
        hitosAllBoughtCount += 1;
        hitosAllBoughtRoundSum += res.metrics.hitosAllBoughtRound;
      }

      for (const s of res.scores) {
        if (s.sufferedSfPenalty) {
          penalizedSeats += 1;
          penalizedPtsSum += s.sfPenaltyFinal;
        }
        if (trackSynergy) {
          const key = `${s.characterId}::${s.dreamId}`;
          let entry = pairMap.get(key);
          if (!entry) {
            entry = {
              character: s.characterName,
              dream: s.dreamName,
              appearances: 0,
              wins: 0,
              scoreSum: 0,
            };
            pairMap.set(key, entry);
          }
          entry.appearances += 1;
          if (s.isWinner) entry.wins += 1;
          entry.scoreSum += s.totalScore;
        }
      }

      if (trackCards && res.metrics.cardStats) {
        for (const [cardId, st] of Object.entries(res.metrics.cardStats)) {
          const c = cardTotals.get(cardId);
          if (!c) continue;
          c.played += st.played;
          c.discarded2to1 += st.discarded2to1;
          c.discardedHandLimit += st.discardedHandLimit;
          c.discardedOther += st.discardedOther;
        }
      }
    }

    const summary = acc.finalize(performance.now() - t0);
    const charsSorted = [...summary.characters].sort((a, b) => a.winRate - b.winRate);
    const activeDreams = summary.dreams.filter((d) => d.appearances > 0);
    const dreamsSorted = [...activeDreams].sort((a, b) => a.winRate - b.winRate);

    scalability.push({
      playerCount,
      gamesCount: gamesPerSize,
      durationSec: +(summary.meta.durationMs / 1000).toFixed(2),
      fairWinRate: +(100 / playerCount).toFixed(2),
      avgHitosPerPlayer: +summary.global.avgHitosPerPlayer.toFixed(2),
      hitosDeckEmptyPct: +((hitosDeckEmptyCount / gamesPerSize) * 100).toFixed(2),
      hitosDeckEmptyAvgRound:
        hitosDeckEmptyCount > 0 ? +(hitosDeckEmptyRoundSum / hitosDeckEmptyCount).toFixed(2) : null,
      hitosAllBoughtPct: +((hitosAllBoughtCount / gamesPerSize) * 100).toFixed(2),
      hitosAllBoughtAvgRound:
        hitosAllBoughtCount > 0 ? +(hitosAllBoughtRoundSum / hitosAllBoughtCount).toFixed(2) : null,
      avgReshuffles: +(totalReshuffles / gamesPerSize).toFixed(3),
      gamesWithEmptyDeck,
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
      interaction: {
        pactsN1: +summary.interaction.pactsCreatedPerGame.toFixed(2),
        pactsN2: +summary.interaction.pactsLvl2PerGame.toFixed(2),
        punaladaBetrayal: +summary.interaction.punaladasBetrayalPerGame.toFixed(2),
        punaladaPlanB: +summary.interaction.punaladasPlanBPerGame.toFixed(2),
        punaladaTotal: +summary.interaction.punaladasPerGame.toFixed(2),
        shields: +summary.interaction.shieldsPlayedPerGame.toFixed(2),
        rebounds: +summary.interaction.reboundsTriggeredPerGame.toFixed(2),
        combos2: +summary.interaction.combos2PerGame.toFixed(2),
        combos3: +summary.interaction.combos3PerGame.toFixed(2),
      },
      charMin: { name: charsSorted[0].name, wr: +charsSorted[0].winRate.toFixed(2) },
      charMax: {
        name: charsSorted[charsSorted.length - 1].name,
        wr: +charsSorted[charsSorted.length - 1].winRate.toFixed(2),
      },
      charSpread: +(charsSorted[charsSorted.length - 1].winRate - charsSorted[0].winRate).toFixed(2),
      dreamMin: { name: dreamsSorted[0].name, wr: +dreamsSorted[0].winRate.toFixed(2) },
      dreamMax: {
        name: dreamsSorted[dreamsSorted.length - 1].name,
        wr: +dreamsSorted[dreamsSorted.length - 1].winRate.toFixed(2),
      },
      dreamSpread: +(dreamsSorted[dreamsSorted.length - 1].winRate - dreamsSorted[0].winRate).toFixed(2),
    });

    if (playerCount === 2 || playerCount === 4 || playerCount === 6) {
      fullBySize[`p${playerCount}`] = {
        characters: summary.characters,
        dreams: summary.dreams,
        hitos: summary.hitos,
      };
    }

    if (trackSynergy) {
      // Con draft activo, algunos pares con baja sinergia aparecen pocas veces; filtramos >= 15 apariciones para evitar ruido de muestra 1/1
      const allPairs = Array.from(pairMap.values()).map((p) => ({
        character: p.character,
        dream: p.dream,
        appearances: p.appearances,
        wins: p.wins,
        winRate: +((p.wins / p.appearances) * 100).toFixed(2),
        avgScore: +(p.scoreSum / p.appearances).toFixed(2),
      }));
      const minApp = playerCount === 2 ? 15 : 20;
      const reliable = allPairs.filter((p) => p.appearances >= minApp);
      reliable.sort((a, b) => b.winRate - a.winRate || b.avgScore - a.avgScore);
      synergiesBySize[`p${playerCount}`] = {
        minAppearancesThreshold: minApp,
        totalObservedPairs: allPairs.length,
        reliablePairsCount: reliable.length,
        top5: reliable.slice(0, 5),
        bottom5: [...reliable].reverse().slice(0, 5),
      };
    }

    if (trackCards) {
      const cardRows = Array.from(cardTotals.values()).map((c) => {
        const discTarget = c.discarded2to1 + c.discardedHandLimit;
        const denom = discTarget + c.played;
        const discardPct = denom > 0 ? (discTarget / denom) * 100 : 0;
        return {
          id: c.id,
          name: c.name,
          icon: c.icon,
          type: c.type,
          copies: c.copies,
          played: c.played,
          discarded2to1: c.discarded2to1,
          discardedHandLimit: c.discardedHandLimit,
          discardedOther: c.discardedOther,
          discardPct: +discardPct.toFixed(2),
        };
      });
      cardRows.sort((a, b) => b.discardPct - a.discardPct || b.discarded2to1 - a.discarded2to1);
      cardAudit4pTop8 = cardRows.slice(0, 8);
    }
  }

  const report = {
    version: data.meta.version,
    totalGames: sizes.length * gamesPerSize,
    totalDurationSec: +((performance.now() - tAllStart) / 1000).toFixed(2),
    scalability,
    fullBySize,
    synergiesBySize,
    cardAudit4pTop8,
  };

  const outDir =
    '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/6af27adc-481a-4723-9b9b-d7bc0ce33b5b/scratch';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/audit_v12_full.json`, JSON.stringify(report, null, 2));
  console.log(`Audit v1.2 completed in ${report.totalDurationSec}s (${report.totalGames} games). Saved to ${outDir}/audit_v12_full.json`);
} finally {
  await server.close();
}
