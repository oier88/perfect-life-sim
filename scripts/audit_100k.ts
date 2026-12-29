import fs from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { GameData, NormalResourceKey } from '../src/engine/types';
import { simulateGame } from '../src/engine/simulator';

const GAMES_PER_MODE = 20000;
const MODES = [2, 3, 4, 5, 6] as const;
const V132_MODIFIED_HITOS = new Set([
  'amigos_sanos',
  'teletrabajo',
  'gestor_confianza',
  'furgoneta_camper',
  'negocio_propio',
]);

interface HistStats {
  mean: number;
  p95: number;
  p99: number;
  p999: number;
  max: number;
  gt15Pct: number;
  gt20Pct: number;
  gt25Pct: number;
  gt30Pct: number;
}

function summarizeHistogram(hist: number[], total: number): HistStats {
  let sum = 0;
  let max = 0;
  let gt15 = 0;
  let gt20 = 0;
  let gt25 = 0;
  let gt30 = 0;
  for (let v = 0; v < hist.length; v++) {
    const c = hist[v];
    if (c === 0) continue;
    sum += v * c;
    if (v > max) max = v;
    if (v > 15) gt15 += c;
    if (v > 20) gt20 += c;
    if (v > 25) gt25 += c;
    if (v > 30) gt30 += c;
  }
  const quantile = (q: number): number => {
    const target = Math.ceil(total * q);
    let acc = 0;
    for (let v = 0; v < hist.length; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return max;
  };
  return {
    mean: total > 0 ? sum / total : 0,
    p95: quantile(0.95),
    p99: quantile(0.99),
    p999: quantile(0.999),
    max,
    gt15Pct: total > 0 ? (gt15 / total) * 100 : 0,
    gt20Pct: total > 0 ? (gt20 / total) * 100 : 0,
    gt25Pct: total > 0 ? (gt25 / total) * 100 : 0,
    gt30Pct: total > 0 ? (gt30 / total) * 100 : 0,
  };
}

interface ModeReport {
  playerCount: number;
  games: number;
  seats: number;
  elapsedMs: number;
  // A. Resource peaks & SF
  peakHist: Record<NormalResourceKey, number[]>;
  sfFinalSum: number;
  sfPenalizedSeats: number;
  sfOverflowTriggeredSeats: number;
  sfOverflowTotalEvents: number;
  // B. Balance
  charStats: Record<string, { games: number; wins: number; scoreSum: number }>;
  dreamStats: Record<
    string,
    { games: number; wins: number; objMet: number; scoreSum: number; offered: number; chosen: number }
  >;
  pairStats: Record<string, { charId: string; dreamId: string; games: number; wins: number }>;
  seatWins: number[];
  // C. Hitos
  hitosTotalBought: number;
  seatsAtMaxHitos: number;
  gamesHitosDeckEmpty: number;
  gamesHitosMarketEmpty: number;
  hitoStats: Record<string, { boughtSeats: number; winsWhenOwned: number }>;
  // D. Components & edge cases
  pactsPerPlayerHist: number[];
  pactsTableHist: number[];
  totalPactsCreated: number;
  totalPactsUpgradedLvl2: number;
  totalPunaladasBetrayal: number;
  totalPunaladasPlanB: number;
  soloPactThenNewSharedSameType: number;
  maxReboundChainAbogado: number;
  maxReboundChainPerreria: number;
  deckReshufflesSum: number;
  deckReshufflesMax: number;
  deckEmptyEvents: number;
  cardPhaseActions: { single: number; combo2: number; combo3: number; discard: number; pass: number };
  cardStats: Record<
    string,
    { played: number; discarded2to1: number; discardedHandLimit: number; discardedOther: number }
  >;
  boardExchangeChoices: { exchange: number; planBResource: number; planBDraw: number };
  // Scores & ties
  winnerScoreSum: number;
  lastScoreSum: number;
  marginSum: number;
  tiesTotal: number;
  tiesResolvedByHitos: number;
  tiesResolvedBySF: number;
  tiesResolvedByNormalRes: number;
  tiesUnresolved: number;
}

function runWorkerMode(data: GameData, playerCount: number, games: number): ModeReport {
  const t0 = Date.now();
  const HIST_CAP = 128;
  const peakHist: Record<NormalResourceKey, number[]> = {
    D: new Array(HIST_CAP).fill(0),
    TL: new Array(HIST_CAP).fill(0),
    SM: new Array(HIST_CAP).fill(0),
  };
  const pactsPerPlayerHist = new Array(32).fill(0);
  const pactsTableHist = new Array(64).fill(0);

  const charStats: ModeReport['charStats'] = {};
  for (const c of data.characters) charStats[c.id] = { games: 0, wins: 0, scoreSum: 0 };

  const dreamStats: ModeReport['dreamStats'] = {};
  for (const d of data.secret_dreams) {
    dreamStats[d.id] = { games: 0, wins: 0, objMet: 0, scoreSum: 0, offered: 0, chosen: 0 };
  }

  const hitoStats: ModeReport['hitoStats'] = {};
  for (const h of data.hitos) hitoStats[h.id] = { boughtSeats: 0, winsWhenOwned: 0 };

  const pairStats: ModeReport['pairStats'] = {};
  const seatWins = new Array(playerCount).fill(0);
  const cardStats: ModeReport['cardStats'] = {};
  for (const c of data.main_deck) {
    cardStats[c.id] = { played: 0, discarded2to1: 0, discardedHandLimit: 0, discardedOther: 0 };
  }

  let sfFinalSum = 0;
  let sfPenalizedSeats = 0;
  let sfOverflowTriggeredSeats = 0;
  let sfOverflowTotalEvents = 0;
  let hitosTotalBought = 0;
  let seatsAtMaxHitos = 0;
  let gamesHitosDeckEmpty = 0;
  let gamesHitosMarketEmpty = 0;
  let totalPactsCreated = 0;
  let totalPactsUpgradedLvl2 = 0;
  let totalPunaladasBetrayal = 0;
  let totalPunaladasPlanB = 0;
  let soloPactThenNewSharedSameType = 0;
  let maxReboundChainAbogado = 0;
  let maxReboundChainPerreria = 0;
  let deckReshufflesSum = 0;
  let deckReshufflesMax = 0;
  let deckEmptyEvents = 0;
  const cardPhaseActions = { single: 0, combo2: 0, combo3: 0, discard: 0, pass: 0 };
  const boardExchangeChoices = { exchange: 0, planBResource: 0, planBDraw: 0 };

  let winnerScoreSum = 0;
  let lastScoreSum = 0;
  let marginSum = 0;
  let tiesTotal = 0;
  let tiesResolvedByHitos = 0;
  let tiesResolvedBySF = 0;
  let tiesResolvedByNormalRes = 0;
  let tiesUnresolved = 0;

  const maxHitos = data.config.max_hitos_per_player ?? 4;

  for (let g = 0; g < games; g++) {
    const res = simulateGame(data, {
      playerCount,
      seed: `audit100k-v133-${playerCount}p-${g}`,
      enableLogs: false,
      trackCardStats: true,
      deepTelemetry: true,
    });

    const winnerId = res.winnerId;
    seatWins[winnerId] += 1;

    const first = res.scores[0];
    const second = res.scores[1];
    const last = res.scores[res.scores.length - 1];
    winnerScoreSum += first.totalScore;
    lastScoreSum += last.totalScore;
    marginSum += first.totalScore - second.totalScore;

    if (first.totalScore === second.totalScore) {
      tiesTotal += 1;
      const n1 = first.finalResources.D + first.finalResources.TL + first.finalResources.SM;
      const n2 = second.finalResources.D + second.finalResources.TL + second.finalResources.SM;
      if (first.hitosCount !== second.hitosCount) {
        tiesResolvedByHitos += 1;
      } else if (first.finalResources.SF !== second.finalResources.SF) {
        tiesResolvedBySF += 1;
      } else if (n1 !== n2) {
        tiesResolvedByNormalRes += 1;
      } else {
        tiesUnresolved += 1;
      }
    }

    const m = res.metrics;
    const dt = m.deepTelemetry!;
    if (m.hitosDeckEmptyRound !== null) gamesHitosDeckEmpty += 1;
    if (m.hitosAllBoughtRound !== null) gamesHitosMarketEmpty += 1;
    totalPactsCreated += m.pactsCreated;
    totalPactsUpgradedLvl2 += m.pactsUpgradedLvl2;
    totalPunaladasBetrayal += m.punaladasBetrayal;
    totalPunaladasPlanB += m.punaladasPlanB;
    soloPactThenNewSharedSameType += dt.soloPactThenNewSharedSameType;
    if (dt.maxReboundChainAbogado > maxReboundChainAbogado) {
      maxReboundChainAbogado = dt.maxReboundChainAbogado;
    }
    if (dt.maxReboundChainPerreria > maxReboundChainPerreria) {
      maxReboundChainPerreria = dt.maxReboundChainPerreria;
    }
    deckReshufflesSum += m.deckReshuffles;
    if (m.deckReshuffles > deckReshufflesMax) deckReshufflesMax = m.deckReshuffles;
    deckEmptyEvents += m.deckCompletelyEmptyEvents;

    cardPhaseActions.single += dt.cardPhaseActions.single;
    cardPhaseActions.combo2 += dt.cardPhaseActions.combo2;
    cardPhaseActions.combo3 += dt.cardPhaseActions.combo3;
    cardPhaseActions.discard += dt.cardPhaseActions.discard;
    cardPhaseActions.pass += dt.cardPhaseActions.pass;

    boardExchangeChoices.exchange += dt.boardExchangeChoices.exchange;
    boardExchangeChoices.planBResource += dt.boardExchangeChoices.planBResource;
    boardExchangeChoices.planBDraw += dt.boardExchangeChoices.planBDraw;

    pactsTableHist[Math.min(pactsTableHist.length - 1, dt.maxSimultaneousPactsTable)] += 1;

    for (const [dId, cnt] of Object.entries(dt.draftOfferedByDream)) {
      if (dreamStats[dId]) dreamStats[dId].offered += cnt;
    }
    for (const [dId, cnt] of Object.entries(dt.draftChosenByDream)) {
      if (dreamStats[dId]) dreamStats[dId].chosen += cnt;
    }

    if (m.cardStats) {
      for (const [cId, st] of Object.entries(m.cardStats)) {
        const dst = cardStats[cId];
        if (!dst) continue;
        dst.played += st.played;
        dst.discarded2to1 += st.discarded2to1;
        dst.discardedHandLimit += st.discardedHandLimit;
        dst.discardedOther += st.discardedOther;
      }
    }

    for (const sc of res.scores) {
      const pid = sc.playerId;
      const isWin = pid === winnerId ? 1 : 0;

      // Peaks
      const pk = dt.peakResources[pid];
      peakHist.D[Math.min(HIST_CAP - 1, pk.D)] += 1;
      peakHist.TL[Math.min(HIST_CAP - 1, pk.TL)] += 1;
      peakHist.SM[Math.min(HIST_CAP - 1, pk.SM)] += 1;

      // SF
      sfFinalSum += sc.finalResources.SF;
      if (sc.sufferedSfPenalty) sfPenalizedSeats += 1;
      if (dt.sfOverflowCount[pid] > 0) {
        sfOverflowTriggeredSeats += 1;
        sfOverflowTotalEvents += dt.sfOverflowCount[pid];
      }

      // Pacts per player peak
      pactsPerPlayerHist[Math.min(pactsPerPlayerHist.length - 1, dt.maxSimultaneousPactsPerPlayer[pid])] += 1;

      // Character & Dream & Pair
      const cs = charStats[sc.characterId];
      cs.games += 1;
      cs.wins += isWin;
      cs.scoreSum += sc.totalScore;

      const ds = dreamStats[sc.dreamId];
      ds.games += 1;
      ds.wins += isWin;
      if (sc.objectiveMet) ds.objMet += 1;
      ds.scoreSum += sc.totalScore;

      const pairKey = `${sc.characterId}::${sc.dreamId}`;
      let ps = pairStats[pairKey];
      if (!ps) {
        ps = { charId: sc.characterId, dreamId: sc.dreamId, games: 0, wins: 0 };
        pairStats[pairKey] = ps;
      }
      ps.games += 1;
      ps.wins += isWin;

      // Hitos
      hitosTotalBought += sc.hitosCount;
      if (sc.hitosCount >= maxHitos) seatsAtMaxHitos += 1;
      const ownedHitoIds = dt.hitosOwnedByPlayer?.[pid] ?? [];
      for (const hid of ownedHitoIds) {
        hitoStats[hid].boughtSeats += 1;
        hitoStats[hid].winsWhenOwned += isWin;
      }
    }
  }

  return {
    playerCount,
    games,
    seats: games * playerCount,
    elapsedMs: Date.now() - t0,
    peakHist,
    sfFinalSum,
    sfPenalizedSeats,
    sfOverflowTriggeredSeats,
    sfOverflowTotalEvents,
    charStats,
    dreamStats,
    pairStats,
    seatWins,
    hitosTotalBought,
    seatsAtMaxHitos,
    gamesHitosDeckEmpty,
    gamesHitosMarketEmpty,
    hitoStats,
    pactsPerPlayerHist,
    pactsTableHist,
    totalPactsCreated,
    totalPactsUpgradedLvl2,
    totalPunaladasBetrayal,
    totalPunaladasPlanB,
    soloPactThenNewSharedSameType,
    maxReboundChainAbogado,
    maxReboundChainPerreria,
    deckReshufflesSum,
    deckReshufflesMax,
    deckEmptyEvents,
    cardPhaseActions,
    cardStats,
    boardExchangeChoices,
    winnerScoreSum,
    lastScoreSum,
    marginSum,
    tiesTotal,
    tiesResolvedByHitos,
    tiesResolvedBySF,
    tiesResolvedByNormalRes,
    tiesUnresolved,
  };
}

function fmt(n: number, d = 2): string {
  return n.toFixed(d);
}

function pct(num: number, den: number, d = 2): string {
  if (den <= 0) return '0.00%';
  return `${((num / den) * 100).toFixed(d)}%`;
}

if (!isMainThread) {
  const { data, playerCount, games } = workerData as {
    data: GameData;
    playerCount: number;
    games: number;
  };
  const rep = runWorkerMode(data, playerCount, games);
  parentPort!.postMessage(rep);
} else {
  const scriptPath = fileURLToPath(import.meta.url);
  const projectRoot = path.resolve('/home/antigravity/perfect-life-sim');
  const targetVersion = process.argv[2] || '1.3.3';
  const dataPath = path.join(projectRoot, `public/perfect_life_v${targetVersion}.json`);
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8')) as GameData;

  console.log(`Iniciando auditoria masiva v${data.meta.version}: ${MODES.length * GAMES_PER_MODE} partidas (20.000 x 2J..6J)...`);
  const tStart = Date.now();

  const promises = MODES.map(
    (pc) =>
      new Promise<ModeReport>((resolve, reject) => {
        const w = new Worker(scriptPath, {
          workerData: { data, playerCount: pc, games: GAMES_PER_MODE },
        });
        w.on('message', (msg: ModeReport) => {
          console.log(`  [${pc}J] ${msg.games} partidas completadas en ${(msg.elapsedMs / 1000).toFixed(1)}s`);
          resolve(msg);
        });
        w.on('error', reject);
        w.on('exit', (code) => {
          if (code !== 0) reject(new Error(`Worker ${pc}J exited with code ${code}`));
        });
      }),
  );

  Promise.all(promises).then((reports) => {
    const totalMs = Date.now() - tStart;
    const totalGames = reports.reduce((s, r) => s + r.games, 0);
    const totalSeats = reports.reduce((s, r) => s + r.seats, 0);

    const charName = new Map(data.characters.map((c) => [c.id, c.name]));
    const dreamName = new Map(data.secret_dreams.map((d) => [d.id, d.name]));
    const hitoMap = new Map(data.hitos.map((h) => [h.id, h]));
    const cardMap = new Map(data.main_deck.map((c) => [c.id, c]));

    const lines: string[] = [];
    lines.push(`# Auditoria Estadistica Masiva — Perfect Life v${data.meta.version}`);
    lines.push('');
    lines.push(`- **Partidas totales simuladas:** ${totalGames.toLocaleString('es-ES')} (${GAMES_PER_MODE.toLocaleString('es-ES')} por modo: 2J, 3J, 4J, 5J y 6J)`);
    lines.push(`- **Asientos totales analizados:** ${totalSeats.toLocaleString('es-ES')}`);
    lines.push(`- **Tiempo total de ejecucion:** ${(totalMs / 1000).toFixed(1)}s`);
    lines.push(`- **Fuente de datos:** \`public/perfect_life_v${data.meta.version}.json\``);
    lines.push('');

    // ==================== SECCION A: PICOS DE RECURSOS Y SF ====================
    lines.push('## A. Picos de recursos (validacion del tarjeton fisico 0-25) y Salud Fisica');
    lines.push('');
    lines.push('### A.1 Picos maximos alcanzados en cualquier momento de la partida (global y por modo)');
    lines.push('');
    lines.push('| Modo | Recurso | Media pico | p95 | p99 | p99.9 | Max abs | >15 | >20 | >25 | >30 |');
    lines.push('|------|---------|-----------:|----:|----:|------:|--------:|----:|----:|----:|----:|');

    const globalPeakHist: Record<NormalResourceKey, number[]> = {
      D: new Array(128).fill(0),
      TL: new Array(128).fill(0),
      SM: new Array(128).fill(0),
    };
    for (const r of reports) {
      for (const k of ['D', 'TL', 'SM'] as NormalResourceKey[]) {
        for (let v = 0; v < 128; v++) globalPeakHist[k][v] += r.peakHist[k][v];
      }
    }

    const resLabel: Record<NormalResourceKey, string> = {
      D: 'Dinero',
      TL: 'Tiempo Libre',
      SM: 'Salud Mental',
    };

    for (const k of ['D', 'TL', 'SM'] as NormalResourceKey[]) {
      const s = summarizeHistogram(globalPeakHist[k], totalSeats);
      lines.push(
        `| **Global** | **${resLabel[k]}** | ${fmt(s.mean)} | ${s.p95} | ${s.p99} | ${s.p999} | ${s.max} | ${fmt(s.gt15Pct)}% | ${fmt(s.gt20Pct)}% | ${fmt(s.gt25Pct)}% | ${fmt(s.gt30Pct)}% |`,
      );
    }
    for (const r of reports) {
      for (const k of ['D', 'TL', 'SM'] as NormalResourceKey[]) {
        const s = summarizeHistogram(r.peakHist[k], r.seats);
        lines.push(
          `| ${r.playerCount}J | ${resLabel[k]} | ${fmt(s.mean)} | ${s.p95} | ${s.p99} | ${s.p999} | ${s.max} | ${fmt(s.gt15Pct)}% | ${fmt(s.gt20Pct)}% | ${fmt(s.gt25Pct)}% | ${fmt(s.gt30Pct)}% |`,
        );
      }
    }

    lines.push('');
    lines.push('### A.2 Salud Fisica y desborde 1:1 en tope 10 SF');
    lines.push('');
    lines.push('| Modo | SF media final | % Penalizados (<8 o <7 Perro) | % Jugadores con desborde 10 SF | Desbordes/partida (media) |');
    lines.push('|------|---------------:|------------------------------:|-------------------------------:|--------------------------:|');
    let gSfSum = 0;
    let gSfPen = 0;
    let gSfOvfSeats = 0;
    let gSfOvfEvents = 0;
    for (const r of reports) {
      gSfSum += r.sfFinalSum;
      gSfPen += r.sfPenalizedSeats;
      gSfOvfSeats += r.sfOverflowTriggeredSeats;
      gSfOvfEvents += r.sfOverflowTotalEvents;
      lines.push(
        `| ${r.playerCount}J | ${fmt(r.sfFinalSum / r.seats)} | ${pct(r.sfPenalizedSeats, r.seats)} | ${pct(r.sfOverflowTriggeredSeats, r.seats)} | ${fmt(r.sfOverflowTotalEvents / r.games)} |`,
      );
    }
    lines.push(
      `| **Global** | **${fmt(gSfSum / totalSeats)}** | **${pct(gSfPen, totalSeats)}** | **${pct(gSfOvfSeats, totalSeats)}** | **${fmt(gSfOvfEvents / totalGames)}** |`,
    );
    lines.push('');

    // ==================== SECCION B: BALANCE GLOBAL ====================
    lines.push('## B. Balance global (tasa de victoria normalizada: equilibrio = 1.00x)');
    lines.push('');
    lines.push('### B.1 Los 10 Personajes (multiplicador de victoria respecto al esperado `1/N`)');
    lines.push('');
    lines.push('| Personaje | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | Ptos medios |');
    lines.push('|-----------|-----------:|-------:|-------:|-------:|-------:|-------:|------------:|');

    const charRows = data.characters.map((c) => {
      let expectedWins = 0;
      let actualWins = 0;
      let totalGamesChar = 0;
      let scoreSum = 0;
      const byMode: Record<number, number> = {};
      for (const r of reports) {
        const st = r.charStats[c.id];
        const norm = st.games > 0 ? (st.wins / st.games) * r.playerCount : 0;
        byMode[r.playerCount] = norm;
        expectedWins += st.games / r.playerCount;
        actualWins += st.wins;
        totalGamesChar += st.games;
        scoreSum += st.scoreSum;
      }
      const globalNorm = expectedWins > 0 ? actualWins / expectedWins : 0;
      return { id: c.id, name: c.name, globalNorm, byMode, avgScore: scoreSum / Math.max(1, totalGamesChar) };
    });
    charRows.sort((a, b) => b.globalNorm - a.globalNorm);
    for (const row of charRows) {
      lines.push(
        `| ${row.name} | **${fmt(row.globalNorm)}x** | ${fmt(row.byMode[2])}x | ${fmt(row.byMode[3])}x | ${fmt(row.byMode[4])}x | ${fmt(row.byMode[5])}x | ${fmt(row.byMode[6])}x | ${fmt(row.avgScore, 1)} |`,
      );
    }

    lines.push('');
    lines.push('### B.2 Los 12 Suenos Secretos (victoria normalizada, % eleccion en draft y % objetivo)');
    lines.push('');
    lines.push('| Sueno Secreto | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | % Elegido draft | % Objetivo |');
    lines.push('|---------------|-----------:|-------:|-------:|-------:|-------:|-------:|----------------:|-----------:|');

    const dreamRows = data.secret_dreams.map((d) => {
      let expectedWins = 0;
      let actualWins = 0;
      let totalG = 0;
      let totalObj = 0;
      let totalOff = 0;
      let totalCh = 0;
      const byMode: Record<number, string> = {};
      for (const r of reports) {
        const st = r.dreamStats[d.id];
        if (st.games === 0) {
          byMode[r.playerCount] = 'N/A';
        } else {
          byMode[r.playerCount] = `${fmt((st.wins / st.games) * r.playerCount)}x`;
          expectedWins += st.games / r.playerCount;
          actualWins += st.wins;
          totalG += st.games;
          totalObj += st.objMet;
        }
        totalOff += st.offered;
        totalCh += st.chosen;
      }
      const globalNorm = expectedWins > 0 ? actualWins / expectedWins : 0;
      return {
        id: d.id,
        name: d.name,
        globalNorm,
        byMode,
        draftPickPct: totalOff > 0 ? (totalCh / totalOff) * 100 : 0,
        objPct: totalG > 0 ? (totalObj / totalG) * 100 : 0,
      };
    });
    dreamRows.sort((a, b) => b.globalNorm - a.globalNorm);
    for (const row of dreamRows) {
      lines.push(
        `| ${row.name} | **${fmt(row.globalNorm)}x** | ${row.byMode[2]} | ${row.byMode[3]} | ${row.byMode[4]} | ${row.byMode[5]} | ${row.byMode[6]} | ${fmt(row.draftPickPct, 1)}% | ${fmt(row.objPct, 1)}% |`,
      );
    }

    lines.push('');
    lines.push('### B.3 Pares Personaje x Sueno Secreto (con draft activo, muestra >= 500 partidas)');
    lines.push('');
    const pairAgg: Record<string, { charId: string; dreamId: string; games: number; wins: number; expectedWins: number }> = {};
    for (const r of reports) {
      for (const [k, ps] of Object.entries(r.pairStats)) {
        let dst = pairAgg[k];
        if (!dst) {
          dst = { charId: ps.charId, dreamId: ps.dreamId, games: 0, wins: 0, expectedWins: 0 };
          pairAgg[k] = dst;
        }
        dst.games += ps.games;
        dst.wins += ps.wins;
        dst.expectedWins += ps.games / r.playerCount;
      }
    }
    const validPairs = Object.values(pairAgg)
      .filter((p) => p.games >= 500)
      .map((p) => ({
        ...p,
        norm: p.wins / p.expectedWins,
      }))
      .sort((a, b) => b.norm - a.norm);

    lines.push(`- **Rango total de pares validos (${validPairs.length} pares con n >= 500):** minimo **${fmt(validPairs[validPairs.length - 1].norm)}x** a maximo **${fmt(validPairs[0].norm)}x**`);
    lines.push('');
    lines.push('**Top 10 pares (mayor tasa de victoria normalizada):**');
    lines.push('');
    lines.push('| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |');
    lines.push('|---|-----------|---------------|-------------:|---------:|');
    validPairs.slice(0, 10).forEach((p, idx) => {
      lines.push(`| ${idx + 1} | ${charName.get(p.charId)} | ${dreamName.get(p.dreamId)} | **${fmt(p.norm)}x** | ${p.games.toLocaleString('es-ES')} |`);
    });

    lines.push('');
    lines.push('**Bottom 10 pares (menor tasa de victoria normalizada):**');
    lines.push('');
    lines.push('| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |');
    lines.push('|---|-----------|---------------|-------------:|---------:|');
    validPairs
      .slice(-10)
      .reverse()
      .forEach((p, idx) => {
        lines.push(`| ${idx + 1} | ${charName.get(p.charId)} | ${dreamName.get(p.dreamId)} | **${fmt(p.norm)}x** | ${p.games.toLocaleString('es-ES')} |`);
      });

    lines.push('');
    lines.push('### B.4 Sesgo de asiento (Jugador Inicial)');
    lines.push('');
    lines.push('| Modo | J1 | J2 | J3 | J4 | J5 | J6 | Esperado |');
    lines.push('|------|---:|---:|---:|---:|---:|---:|---------:|');
    for (const r of reports) {
      const cells = [0, 1, 2, 3, 4, 5].map((i) =>
        i < r.playerCount ? pct(r.seatWins[i], r.games, 2) : '-',
      );
      lines.push(`| ${r.playerCount}J | ${cells.join(' | ')} | ${fmt(100 / r.playerCount, 2)}% |`);
    }
    lines.push('');

    // ==================== SECCION C: HITOS DE VIDA ====================
    lines.push('## C. Hitos de Vida (24 Hitos)');
    lines.push('');
    lines.push('| Modo | Media Hitos/jugador | % Llegan a tope 4 Hitos | % Mazo 24 Hitos agotado | % Escaparate vacio (24/24) |');
    lines.push('|------|--------------------:|------------------------:|------------------------:|---------------------------:|');
    let gHitosBought = 0;
    let gMaxHitos = 0;
    let gDeckEmpty = 0;
    let gMarketEmpty = 0;
    for (const r of reports) {
      gHitosBought += r.hitosTotalBought;
      gMaxHitos += r.seatsAtMaxHitos;
      gDeckEmpty += r.gamesHitosDeckEmpty;
      gMarketEmpty += r.gamesHitosMarketEmpty;
      lines.push(
        `| ${r.playerCount}J | ${fmt(r.hitosTotalBought / r.seats)} | ${pct(r.seatsAtMaxHitos, r.seats)} | ${pct(r.gamesHitosDeckEmpty, r.games)} | ${pct(r.gamesHitosMarketEmpty, r.games)} |`,
      );
    }
    lines.push(
      `| **Global** | **${fmt(gHitosBought / totalSeats)}** | **${pct(gMaxHitos, totalSeats)}** | **${pct(gDeckEmpty, totalGames)}** | **${pct(gMarketEmpty, totalGames)}** |`,
    );

    lines.push('');
    lines.push('### C.1 Tabla de los 24 Hitos (frecuencia de compra y victoria normalizada al poseerlo)');
    lines.push('');
    lines.push('| Hito | Nivel | Frec. compra (% partidas) | Victoria al poseerlo (x) | Nota |');
    lines.push('|------|------:|--------------------------:|-------------------------:|------|');
    const hitoRows = data.hitos.map((h) => {
      let bought = 0;
      let wins = 0;
      let expWins = 0;
      for (const r of reports) {
        const st = r.hitoStats[h.id];
        bought += st.boughtSeats;
        wins += st.winsWhenOwned;
        expWins += st.boughtSeats / r.playerCount;
      }
      return {
        id: h.id,
        name: h.name,
        level: h.level,
        buyPctGames: (bought / totalGames) * 100,
        winNorm: expWins > 0 ? wins / expWins : 0,
        modified: V132_MODIFIED_HITOS.has(h.id),
      };
    });
    hitoRows.sort((a, b) => b.buyPctGames - a.buyPctGames);
    for (const row of hitoRows) {
      lines.push(
        `| ${row.modified ? `**${row.name}**` : row.name} | N${row.level} | ${fmt(row.buyPctGames, 1)}% | ${fmt(row.winNorm)}x | ${row.modified ? 'Ajustado en v1.3.2' : ''} |`,
      );
    }
    lines.push('');

    // ==================== SECCION D: COMPONENTES, JUGABILIDAD Y CASOS LIMITE ====================
    lines.push('## D. Componentes fisicos, jugabilidad y casos limite');
    lines.push('');
    lines.push('### D.1 Pactos simultaneos (cubos fisicos), Punaladas y Rebotes');
    lines.push('');
    lines.push('| Modo | Pactos/partida | % Apunalados | Pacto solitario + nuevo compartido mismo tipo | Max Pactos/jugador (p95 / p99 / max) | Max Pactos mesa (p95 / p99 / max) | Max cadena Abogado | Max cadena Perreria |');
    lines.push('|------|---------------:|-------------:|----------------------------------------------:|-------------------------------------:|----------------------------------:|-------------------:|--------------------:|');
    for (const r of reports) {
      const pp = summarizeHistogram(r.pactsPerPlayerHist, r.seats);
      const pt = summarizeHistogram(r.pactsTableHist, r.games);
      const stabPct = r.totalPactsCreated > 0 ? (r.totalPunaladasBetrayal / r.totalPactsCreated) * 100 : 0;
      lines.push(
        `| ${r.playerCount}J | ${fmt(r.totalPactsCreated / r.games)} | ${fmt(stabPct, 1)}% | ${r.soloPactThenNewSharedSameType.toLocaleString('es-ES')} (${pct(r.soloPactThenNewSharedSameType, r.games)}) | ${pp.p95} / ${pp.p99} / **${pp.max}** | ${pt.p95} / ${pt.p99} / **${pt.max}** | ${r.maxReboundChainAbogado} | ${r.maxReboundChainPerreria} |`,
      );
    }

    lines.push('');
    lines.push('### D.2 Mazo Principal (92 cartas): rebarajados y Fase de Cartas');
    lines.push('');
    lines.push('| Modo | Rebarajados medios | Rebarajados max | Mazo+descarte vacio | 1 Carta | Combo 2 | Combo 3 | Descarte | Pasar |');
    lines.push('|------|-------------------:|----------------:|--------------------:|--------:|--------:|--------:|---------:|------:|');
    for (const r of reports) {
      const a = r.cardPhaseActions;
      const totA = a.single + a.combo2 + a.combo3 + a.discard + a.pass;
      lines.push(
        `| ${r.playerCount}J | ${fmt(r.deckReshufflesSum / r.games)} | ${r.deckReshufflesMax} | ${r.deckEmptyEvents} | ${pct(a.single, totA, 1)} | ${pct(a.combo2, totA, 1)} | ${pct(a.combo3, totA, 1)} | ${pct(a.discard, totA, 1)} | ${pct(a.pass, totA, 1)} |`,
      );
    }

    // Card dead/discard audit
    const globalCardStats: Record<string, { played: number; discarded: number }> = {};
    for (const c of data.main_deck) globalCardStats[c.id] = { played: 0, discarded: 0 };
    for (const r of reports) {
      for (const [cId, st] of Object.entries(r.cardStats)) {
        globalCardStats[cId].played += st.played;
        globalCardStats[cId].discarded += st.discarded2to1 + st.discardedHandLimit + st.discardedOther;
      }
    }
    const cardAudit = Object.entries(globalCardStats)
      .map(([id, st]) => {
        const tot = st.played + st.discarded;
        return {
          id,
          name: cardMap.get(id)?.name ?? id,
          type: cardMap.get(id)?.type ?? '',
          played: st.played,
          discarded: st.discarded,
          discardPct: tot > 0 ? (st.discarded / tot) * 100 : 0,
        };
      })
      .sort((a, b) => b.discardPct - a.discardPct);

    lines.push('');
    lines.push('**Top 10 cartas con mayor % de descarte frente a jugadas (deteccion de cartas muertas):**');
    lines.push('');
    lines.push('| Carta | Tipo | Jugadas | Descartadas | % Descarte |');
    lines.push('|-------|------|--------:|------------:|-----------:|');
    for (const c of cardAudit.slice(0, 10)) {
      lines.push(
        `| ${c.name} | ${c.type} | ${c.played.toLocaleString('es-ES')} | ${c.discarded.toLocaleString('es-ES')} | ${fmt(c.discardPct, 1)}% |`,
      );
    }

    lines.push('');
    lines.push('### D.3 Uso del nuevo Plan B en casillas de intercambio');
    lines.push('');
    lines.push('| Modo | Intercambio principal | Plan B (+1 recurso casilla) | Plan B (robar 1 carta) |');
    lines.push('|------|----------------------:|----------------------------:|-----------------------:|');
    let gEx = 0;
    let gPbRes = 0;
    let gPbDraw = 0;
    for (const r of reports) {
      const b = r.boardExchangeChoices;
      gEx += b.exchange;
      gPbRes += b.planBResource;
      gPbDraw += b.planBDraw;
      const totB = b.exchange + b.planBResource + b.planBDraw;
      lines.push(
        `| ${r.playerCount}J | ${pct(b.exchange, totB, 1)} | ${pct(b.planBResource, totB, 1)} | ${pct(b.planBDraw, totB, 1)} |`,
      );
    }
    const gTotB = gEx + gPbRes + gPbDraw;
    lines.push(
      `| **Global** | **${pct(gEx, gTotB, 1)}** | **${pct(gPbRes, gTotB, 1)}** | **${pct(gPbDraw, gTotB, 1)}** |`,
    );

    lines.push('');
    lines.push('### D.4 Puntuaciones y empates (validacion de los 3 criterios de desempate)');
    lines.push('');
    lines.push('| Modo | Media 1.o | Media Ultimo | Margen 1.o-2.o | % Empate puntos | 1.o Hitos | 2.o SF | 3.o Rec. normales (D+TL+SM) | Victoria compartida |');
    lines.push('|------|----------:|-------------:|---------------:|----------------:|----------:|-------:|----------------------------:|--------------------:|');
    let gTies = 0;
    let gTieH = 0;
    let gTieSF = 0;
    let gTieNorm = 0;
    let gTieUnres = 0;
    for (const r of reports) {
      gTies += r.tiesTotal;
      gTieH += r.tiesResolvedByHitos;
      gTieSF += r.tiesResolvedBySF;
      gTieNorm += r.tiesResolvedByNormalRes;
      gTieUnres += r.tiesUnresolved;
      lines.push(
        `| ${r.playerCount}J | ${fmt(r.winnerScoreSum / r.games, 1)} | ${fmt(r.lastScoreSum / r.games, 1)} | ${fmt(r.marginSum / r.games, 2)} | ${pct(r.tiesTotal, r.games)} | ${pct(r.tiesResolvedByHitos, r.games)} | ${pct(r.tiesResolvedBySF, r.games)} | ${pct(r.tiesResolvedByNormalRes, r.games)} | ${pct(r.tiesUnresolved, r.games, 3)} (${r.tiesUnresolved}) |`,
      );
    }
    lines.push(
      `| **Global** | - | - | - | **${pct(gTies, totalGames)}** | **${pct(gTieH, totalGames)}** | **${pct(gTieSF, totalGames)}** | **${pct(gTieNorm, totalGames)}** | **${pct(gTieUnres, totalGames, 3)} (${gTieUnres})** |`,
    );

    const outDir = path.join(projectRoot, 'reports');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `audit_v${data.meta.version}_100k.md`);
    fs.writeFileSync(outFile, lines.join('\n') + '\n', 'utf8');
    console.log(`\nInforme guardado en: ${outFile}`);
    console.log('\n' + lines.join('\n'));
  });
}
