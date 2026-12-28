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

  const dataPath = resolve(process.cwd(), 'public/perfect_life_v1.3.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf-8'));

  const sizes = [2, 3, 4, 5, 6];
  const gamesPerSize = 2000;
  const tStart = performance.now();

  const charNames = new Map(data.characters.map((c) => [c.id, c.name]));
  const dreamNames = new Map(data.secret_dreams.map((d) => [d.id, d.name]));

  const makeEntry = (charId, dreamId) => ({
    charId,
    charName: charNames.get(charId) ?? charId,
    dreamId,
    dreamName: dreamNames.get(dreamId) ?? dreamId,
    appearances: 0,
    wins: 0,
    expectedWins: 0,
    objectivesMet: 0,
    scoreSum: 0,
    hitosSum: 0,
    sfSum: 0,
    bySize: {
      2: { apps: 0, wins: 0, scoreSum: 0, obj: 0 },
      3: { apps: 0, wins: 0, scoreSum: 0, obj: 0 },
      4: { apps: 0, wins: 0, scoreSum: 0, obj: 0 },
      5: { apps: 0, wins: 0, scoreSum: 0, obj: 0 },
      6: { apps: 0, wins: 0, scoreSum: 0, obj: 0 },
    },
  });

  const pairMap = new Map();
  const charTotals = new Map();
  const dreamTotals = new Map();

  for (const c of data.characters) {
    charTotals.set(c.id, { id: c.id, name: c.name, apps: 0, wins: 0, expectedWins: 0, scoreSum: 0 });
    for (const d of data.secret_dreams) {
      pairMap.set(`${c.id}::${d.id}`, makeEntry(c.id, d.id));
    }
  }
  for (const d of data.secret_dreams) {
    dreamTotals.set(d.id, { id: d.id, name: d.name, apps: 0, wins: 0, expectedWins: 0, scoreSum: 0 });
  }

  for (const playerCount of sizes) {
    const baseSeed = `synergy-v13-fresh-${playerCount}p`;
    const fairProb = 1 / playerCount;

    for (let i = 0; i < gamesPerSize; i++) {
      const res = simulateGame(data, {
        playerCount,
        seed: deriveSeed(baseSeed, i),
        enableLogs: false,
      });

      for (const s of res.scores) {
        const key = `${s.characterId}::${s.dreamId}`;
        const entry = pairMap.get(key);
        entry.appearances += 1;
        entry.expectedWins += fairProb;
        if (s.isWinner) entry.wins += 1;
        if (s.objectiveMet) entry.objectivesMet += 1;
        entry.scoreSum += s.totalScore;
        entry.hitosSum += s.hitosCount;
        entry.sfSum += s.finalResources.SF;

        const sz = entry.bySize[playerCount];
        sz.apps += 1;
        if (s.isWinner) sz.wins += 1;
        sz.scoreSum += s.totalScore;
        if (s.objectiveMet) sz.obj += 1;

        const ct = charTotals.get(s.characterId);
        ct.apps += 1;
        ct.expectedWins += fairProb;
        if (s.isWinner) ct.wins += 1;
        ct.scoreSum += s.totalScore;

        const dt = dreamTotals.get(s.dreamId);
        dt.apps += 1;
        dt.expectedWins += fairProb;
        if (s.isWinner) dt.wins += 1;
        dt.scoreSum += s.totalScore;
      }
    }
  }

  const charRatio = new Map();
  for (const [id, ct] of charTotals) {
    charRatio.set(id, ct.expectedWins > 0 ? ct.wins / ct.expectedWins : 1);
  }
  const dreamRatio = new Map();
  for (const [id, dt] of dreamTotals) {
    dreamRatio.set(id, dt.expectedWins > 0 ? dt.wins / dt.expectedWins : 1);
  }

  const pairs = [];
  for (const e of pairMap.values()) {
    const winIndex = e.expectedWins > 0 ? e.wins / e.expectedWins : 0;
    const expectedFromMarginals = (charRatio.get(e.charId) ?? 1) * (dreamRatio.get(e.dreamId) ?? 1);
    const pureSynergyDelta = winIndex - expectedFromMarginals;
    pairs.push({
      charId: e.charId,
      charName: e.charName,
      dreamId: e.dreamId,
      dreamName: e.dreamName,
      appearances: e.appearances,
      wins: e.wins,
      expectedWins: +e.expectedWins.toFixed(2),
      winIndex: +winIndex.toFixed(3),
      expectedFromMarginals: +expectedFromMarginals.toFixed(3),
      pureSynergyDelta: +pureSynergyDelta.toFixed(3),
      objectiveRate: e.appearances > 0 ? +((e.objectivesMet / e.appearances) * 100).toFixed(1) : 0,
      avgScore: e.appearances > 0 ? +(e.scoreSum / e.appearances).toFixed(2) : 0,
      avgHitos: e.appearances > 0 ? +(e.hitosSum / e.appearances).toFixed(2) : 0,
      avgSf: e.appearances > 0 ? +(e.sfSum / e.appearances).toFixed(2) : 0,
      bySize: Object.fromEntries(
        sizes.map((sz) => {
          const b = e.bySize[sz];
          return [
            sz,
            {
              apps: b.apps,
              wins: b.wins,
              winRate: b.apps > 0 ? +((b.wins / b.apps) * 100).toFixed(1) : null,
              winIndex: b.apps > 0 ? +((b.wins / (b.apps / sz))).toFixed(3) : null,
              objectiveRate: b.apps > 0 ? +((b.obj / b.apps) * 100).toFixed(1) : null,
              avgScore: b.apps > 0 ? +(b.scoreSum / b.apps).toFixed(2) : null,
            },
          ];
        }),
      ),
    });
  }

  const durationSec = +((performance.now() - tStart) / 1000).toFixed(2);
  const report = {
    version: data.meta.version,
    totalGames: sizes.length * gamesPerSize,
    totalSeats: sizes.reduce((acc, s) => acc + s * gamesPerSize, 0),
    gamesPerSize,
    sizes,
    durationSec,
    characters: [...charTotals.values()].map((c) => ({
      ...c,
      winIndex: +(c.wins / c.expectedWins).toFixed(3),
      avgScore: +(c.scoreSum / c.apps).toFixed(2),
    })),
    dreams: [...dreamTotals.values()].map((d) => ({
      ...d,
      winIndex: +(d.wins / d.expectedWins).toFixed(3),
      avgScore: +(d.scoreSum / d.apps).toFixed(2),
    })),
    pairs,
  };

  const outDir =
    '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/6af27adc-481a-4723-9b9b-d7bc0ce33b5b/scratch';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/synergy_v13_10k.json`, JSON.stringify(report, null, 2));
  console.log(`Synergy v1.3 audit completed in ${durationSec}s (${report.totalGames} games, ${report.totalSeats} seats).`);
} finally {
  await server.close();
}
