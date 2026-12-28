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

  const dataPath = resolve(process.cwd(), 'public/perfect_life_v1.1.json');
  const baseData = JSON.parse(readFileSync(dataPath, 'utf-8'));

  const tAllStart = performance.now();

  // =========================================================================
  // PRUEBA 1: Barrido de escalabilidad (2..8 jugadores, 2.000 partidas c/u)
  // =========================================================================
  const scalability = [];
  for (const playerCount of [2, 3, 4, 5, 6, 7, 8]) {
    const gamesCount = 2000;
    const baseSeed = `scale-v11-${playerCount}p`;
    const t0 = performance.now();
    const acc = new BatchAccumulator(baseData, playerCount, baseSeed);

    let hitosDeckEmptyCount = 0;
    let hitosDeckEmptyRoundSum = 0;
    let hitosAllBoughtCount = 0;
    let hitosAllBoughtRoundSum = 0;
    let totalReshuffles = 0;
    let gamesWithEmptyDeck = 0;
    let totalEmptyDeckEvents = 0;
    const seatWins = Array.from({ length: playerCount }, () => 0);

    for (let i = 0; i < gamesCount; i++) {
      const res = simulateGame(baseData, {
        playerCount,
        seed: deriveSeed(baseSeed, i),
        enableLogs: false,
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
    }

    const summary = acc.finalize(performance.now() - t0);
    const charsSorted = [...summary.characters].sort((a, b) => a.winRate - b.winRate);
    const dreamsSorted = [...summary.dreams].sort((a, b) => a.winRate - b.winRate);

    scalability.push({
      playerCount,
      gamesCount,
      durationSec: +(summary.meta.durationMs / 1000).toFixed(2),
      fairWinRate: +(100 / playerCount).toFixed(2),
      avgHitosPerPlayer: +summary.global.avgHitosPerPlayer.toFixed(2),
      hitosDeckEmptyPct: +((hitosDeckEmptyCount / gamesCount) * 100).toFixed(2),
      hitosDeckEmptyAvgRound:
        hitosDeckEmptyCount > 0 ? +(hitosDeckEmptyRoundSum / hitosDeckEmptyCount).toFixed(2) : null,
      hitosAllBoughtPct: +((hitosAllBoughtCount / gamesCount) * 100).toFixed(2),
      hitosAllBoughtAvgRound:
        hitosAllBoughtCount > 0 ? +(hitosAllBoughtRoundSum / hitosAllBoughtCount).toFixed(2) : null,
      avgReshuffles: +(totalReshuffles / gamesCount).toFixed(3),
      gamesWithEmptyDeck,
      totalEmptyDeckEvents,
      seat1WinRate: +((seatWins[0] / gamesCount) * 100).toFixed(2),
      seatLastWinRate: +((seatWins[playerCount - 1] / gamesCount) * 100).toFixed(2),
      seatDeltaFirstVsLast: +(
        ((seatWins[0] - seatWins[playerCount - 1]) / gamesCount) *
        100
      ).toFixed(2),
      seatWinRates: seatWins.map((w) => +((w / gamesCount) * 100).toFixed(2)),
      charMin: { name: charsSorted[0].name, wr: +charsSorted[0].winRate.toFixed(2) },
      charMax: {
        name: charsSorted[charsSorted.length - 1].name,
        wr: +charsSorted[charsSorted.length - 1].winRate.toFixed(2),
      },
      charSpread: +(
        charsSorted[charsSorted.length - 1].winRate - charsSorted[0].winRate
      ).toFixed(2),
      dreamMin: { name: dreamsSorted[0].name, wr: +dreamsSorted[0].winRate.toFixed(2) },
      dreamMax: {
        name: dreamsSorted[dreamsSorted.length - 1].name,
        wr: +dreamsSorted[dreamsSorted.length - 1].winRate.toFixed(2),
      },
      dreamSpread: +(
        dreamsSorted[dreamsSorted.length - 1].winRate - dreamsSorted[0].winRate
      ).toFixed(2),
    });
  }

  // =========================================================================
  // PRUEBAS 2 y 3: Sinergias extremas (4J, 3.000 partidas) + Auditoría cartas
  // =========================================================================
  function runSynergyAndCardAudit(playerCount, gamesCount, baseSeed, trackCards) {
    const pairMap = new Map();
    const cardTotals = new Map();
    for (const def of baseData.main_deck) {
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

    for (let i = 0; i < gamesCount; i++) {
      const res = simulateGame(baseData, {
        playerCount,
        seed: deriveSeed(baseSeed, i),
        enableLogs: false,
        trackCardStats: trackCards,
      });

      for (const s of res.scores) {
        const key = `${s.characterId}::${s.dreamId}`;
        let entry = pairMap.get(key);
        if (!entry) {
          entry = {
            characterId: s.characterId,
            characterName: s.characterName,
            dreamId: s.dreamId,
            dreamName: s.dreamName,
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

      if (trackCards && res.metrics.cardStats) {
        for (const [cardId, st] of Object.entries(res.metrics.cardStats)) {
          const acc = cardTotals.get(cardId);
          if (!acc) continue;
          acc.played += st.played;
          acc.discarded2to1 += st.discarded2to1;
          acc.discardedHandLimit += st.discardedHandLimit;
          acc.discardedOther += st.discardedOther;
        }
      }
    }

    const pairs = Array.from(pairMap.values()).map((p) => ({
      character: p.characterName,
      dream: p.dreamName,
      appearances: p.appearances,
      wins: p.wins,
      winRate: +((p.wins / p.appearances) * 100).toFixed(2),
      avgScore: +(p.scoreSum / p.appearances).toFixed(2),
    }));

    pairs.sort((a, b) => b.winRate - a.winRate || b.avgScore - a.avgScore);
    const top5 = pairs.slice(0, 5);
    const bottom5 = [...pairs].reverse().slice(0, 5);

    let cardAuditTop8 = null;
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
          discardedTargetTotal: discTarget,
          discardedOther: c.discardedOther,
          discardPct: +discardPct.toFixed(2),
        };
      });
      cardRows.sort((a, b) => b.discardPct - a.discardPct || b.discardedTargetTotal - a.discardedTargetTotal);
      cardAuditTop8 = cardRows.slice(0, 8);
    }

    return { top5, bottom5, totalPairsObserved: pairs.length, cardAuditTop8 };
  }

  const audit4p = runSynergyAndCardAudit(4, 3000, 'synergy-cards-4p-v11', true);

  // =========================================================================
  // PRUEBA 5: Sinergias extremas (2J, 3.000 partidas)
  // =========================================================================
  const audit2p = runSynergyAndCardAudit(2, 3000, 'synergy-2p-v11', false);

  // =========================================================================
  // PRUEBA 4: Sensibilidad Salud Física (umbral 7 vs 8 en 2J, 4J y 6J; 1000 p.)
  // =========================================================================
  const dataThreshold8 = structuredClone(baseData);
  dataThreshold8.config.sf_retirement_threshold = 8;
  const perro = dataThreshold8.hitos.find((h) => h.id === 'perro_adoptado');
  if (perro && perro.passive) {
    perro.passive.value = 7;
  }

  const sfSensitivity = [];
  for (const playerCount of [2, 4, 6]) {
    const gamesCount = 1000;
    const baseSeed = `sf-sens-v11-${playerCount}p`;

    function runSfScenario(dataset, label) {
      const acc = new BatchAccumulator(dataset, playerCount, baseSeed);
      let penalizedCount = 0;
      let penalizedPtsSum = 0;

      for (let i = 0; i < gamesCount; i++) {
        const res = simulateGame(dataset, {
          playerCount,
          seed: deriveSeed(baseSeed, i),
          enableLogs: false,
        });
        acc.addGame(res);
        for (const s of res.scores) {
          if (s.sufferedSfPenalty) {
            penalizedCount += 1;
            penalizedPtsSum += s.sfPenaltyFinal;
          }
        }
      }

      const sum = acc.finalize(0);
      const findChar = (id) => sum.characters.find((c) => c.id === id);
      const findDream = (id) => sum.dreams.find((d) => d.id === id);

      return {
        label,
        sfPenaltyRate: +sum.global.sfPenaltyRate.toFixed(2),
        avgFinalSf: +sum.global.avgFinalSf.toFixed(2),
        avgPenaltyPtsGlobal: +sum.global.avgSfPenaltyPoints.toFixed(3),
        avgPenaltyPtsAmongPenalized:
          penalizedCount > 0 ? +(penalizedPtsSum / penalizedCount).toFixed(2) : 0,
        fiesteraWR: +(findChar('fiestera')?.winRate ?? 0).toFixed(2),
        montaneroWR: +(findChar('montanero')?.winRate ?? 0).toFixed(2),
        eternaJuventudWR: +(findDream('eterna_juventud')?.winRate ?? 0).toFixed(2),
        eternaJuventudObj: +(findDream('eterna_juventud')?.objectiveRate ?? 0).toFixed(2),
      };
    }

    const t7 = runSfScenario(baseData, 'Umbral 7 (Perro 6)');
    const t8 = runSfScenario(dataThreshold8, 'Umbral 8 (Perro 7)');
    sfSensitivity.push({ playerCount, gamesCount, t7, t8 });
  }

  const totalSec = +((performance.now() - tAllStart) / 1000).toFixed(2);
  const fullReport = {
    version: baseData.meta.version,
    totalDurationSec: totalSec,
    scalability,
    synergy4p: { top5: audit4p.top5, bottom5: audit4p.bottom5 },
    cardAudit4pTop8: audit4p.cardAuditTop8,
    sfSensitivity,
    synergy2p: { top5: audit2p.top5, bottom5: audit2p.bottom5 },
  };

  const outDir = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/6af27adc-481a-4723-9b9b-d7bc0ce33b5b/scratch';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/audit_v11_deep.json`, JSON.stringify(fullReport, null, 2));

  console.log(JSON.stringify(fullReport, null, 2));
} finally {
  await server.close();
}
