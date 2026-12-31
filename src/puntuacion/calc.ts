import type {
  GameData,
  GameState,
  NormalResourceKey,
  PactInstance,
  PlayerScoreBreakdown,
  PlayerState,
  Resources,
} from '../engine/types';
import {
  compareScoreBreakdowns,
  evaluatePlayerScore,
  getNormalResourcesTotal,
} from '../engine/scoring';
import type {
  FinalAward,
  PensionMove,
  PlayerEntryInput,
  PlayerScoredResult,
} from './types';

export const MAX_HITOS = 4;
export const MAX_PENSION_MOVES = 2;

export function applyValidatedPensionMoves(
  base: Resources | undefined,
  moves: PensionMove[] | undefined,
  hasPlanPensiones: boolean,
): { finalResources: Resources; validMoves: PensionMove[] } {
  const safeBase = base ?? { D: 0, TL: 0, SM: 0, SF: 8 };
  const cur: Resources = {
    D: Math.max(0, Math.floor(Number(safeBase.D) || 0)),
    TL: Math.max(0, Math.floor(Number(safeBase.TL) || 0)),
    SM: Math.max(0, Math.floor(Number(safeBase.SM) || 0)),
    SF: Math.max(0, Math.min(10, Math.floor(Number(safeBase.SF) || 0))),
  };
  const safeMoves = Array.isArray(moves) ? moves : [];
  if (!hasPlanPensiones || !safeMoves.length) {
    return { finalResources: cur, validMoves: [] };
  }
  const validMoves: PensionMove[] = [];
  for (const m of safeMoves.slice(0, MAX_PENSION_MOVES)) {
    if (!m || m.from === m.to) continue;
    if (cur[m.from] > 0) {
      cur[m.from] -= 1;
      cur[m.to] += 1;
      validMoves.push({ from: m.from, to: m.to });
    }
  }
  return { finalResources: cur, validMoves };
}

export function buildSyntheticPacts(entry: PlayerEntryInput, numericPlayerId: number): PactInstance[] {
  if (!entry || entry.pactStatus === 'none') return [];
  const pacts: PactInstance[] = [];
  if (entry.pactStatus === 'lvl1' || entry.pactStatus === 'both') {
    pacts.push({
      uid: `pact-${entry.id}-1`,
      cardId: 'viaje_colegas',
      name: 'Pacto activo (Nivel 1)',
      incomeResource: 'TL',
      lvl1: 1,
      lvl2: 2,
      level: 1,
      members: [numericPlayerId],
      blockedNextRound: [],
    });
  }
  if (entry.pactStatus === 'lvl2' || entry.pactStatus === 'both') {
    pacts.push({
      uid: `pact-${entry.id}-2`,
      cardId: 'viaje_colegas',
      name: 'Pacto activo (Nivel 2)',
      incomeResource: 'TL',
      lvl1: 1,
      lvl2: 2,
      level: 2,
      members: [numericPlayerId, numericPlayerId + 1000],
      blockedNextRound: [],
    });
  }
  return pacts;
}

export function scoreSingleEntry(
  data: GameData,
  entry: PlayerEntryInput,
  numericPlayerId = 0,
): PlayerScoredResult {
  const dream = data.secret_dreams.find((d) => d.id === entry.dreamId) ?? data.secret_dreams[0];
  const character = entry.characterId
    ? data.characters.find((c) => c.id === entry.characterId)
    : undefined;
  const fallbackChar = character ?? data.characters[0];

  const rawHitos = Array.isArray(entry.hitoIds) ? entry.hitoIds : [];
  const uniqueHitoIds = Array.from(new Set(rawHitos)).slice(0, MAX_HITOS);
  const hitos = uniqueHitoIds
    .map((id) => data.hitos.find((h) => h.id === id))
    .filter((h): h is NonNullable<typeof h> => Boolean(h));

  const hasPension = hitos.some((h) => h.passive.code === 'endgame_reallocate_normal');
  const { finalResources } = applyValidatedPensionMoves(
    entry.resources,
    Array.isArray(entry.pensionMoves) ? entry.pensionMoves : [],
    hasPension,
  );

  const syntheticPlayer: PlayerState = {
    id: numericPlayerId,
    label: entry.name,
    character: fallbackChar,
    dream,
    position: 0,
    resources: { ...finalResources },
    hand: [],
    hitos,
    roundFlags: {
      criptobroUsedThisRound: false,
      amigoRataUsedThisRound: false,
      influencerBonusUsedThisRound: false,
      fiesteraBonusUsedThisRound: false,
      huertoUsedThisRound: false,
      vecinoPaquetesUsedThisRound: false,
      ignoresCurrentEvent: false,
    },
    turnFlags: {
      rerollUsedThisTurn: false,
      movementModUsedThisTurn: false,
      amigosSanosUsedThisTurn: false,
      robotAspiradorUsedThisTurn: false,
      certificadoDigitalUsedThisTurn: false,
      teletrabajoUsedThisTurn: false,
    },
  };

  const pacts = buildSyntheticPacts(entry, numericPlayerId);

  const syntheticState = {
    data,
    players: [syntheticPlayer],
    pacts,
  } as unknown as GameState;

  const evaluation = evaluatePlayerScore(syntheticState, syntheticPlayer, finalResources, pacts);

  const baseResourceSum =
    finalResources.D + finalResources.TL + finalResources.SM + finalResources.SF;
  const baseScore = baseResourceSum + evaluation.hitosBasePoints - evaluation.sfPenaltyFinal;

  const multiplierDeltaExact =
    Math.round(
      (evaluation.resourceRawWeightedSum -
        baseResourceSum +
        (evaluation.hitosPointsFinal - evaluation.hitosBasePoints) +
        evaluation.hogarBonusPoints) *
        2,
    ) / 2;

  const dreamDeltaTotal = evaluation.totalScore - baseScore;

  return {
    entry,
    characterName: character?.name,
    dreamName: dream.name,
    finalResources,
    baseScore,
    evaluation,
    multiplierDeltaExact,
    dreamDeltaTotal,
    rank: 1,
    isWinner: false,
  };
}

function toBreakdownForTieBreak(res: PlayerScoredResult, idx: number): PlayerScoreBreakdown {
  const ev = res.evaluation;
  const safeMoves = Array.isArray(res.entry.pensionMoves) ? res.entry.pensionMoves : [];
  const safeHitos = Array.isArray(res.entry.hitoIds) ? res.entry.hitoIds : [];
  return {
    playerId: idx,
    playerLabel: res.entry.name,
    characterId: res.entry.characterId ?? '',
    characterName: res.characterName ?? '',
    dreamId: res.entry.dreamId,
    dreamName: res.dreamName,
    resourcesBeforeEndAging: res.finalResources,
    endAgingSaved: false,
    pensionMoves: safeMoves.map((m) => `${m.from}->${m.to}`),
    finalResources: res.finalResources,
    sfThreshold: ev.sfThreshold,
    sfPenaltyRaw: ev.sfPenaltyRaw,
    sfPenaltyFinal: ev.sfPenaltyFinal,
    sufferedSfPenalty: ev.sufferedSfPenalty,
    resourceRawWeightedSum: ev.resourceRawWeightedSum,
    resourcePoints: ev.resourcePoints,
    lowestNormalKey: ev.lowestNormalKey,
    hitosCount: ev.hitosCount,
    hitosBasePoints: ev.hitosBasePoints,
    hitosPointsFinal: ev.hitosPointsFinal,
    hogarHitosCount: ev.hogarHitosCount,
    hogarBonusPoints: ev.hogarBonusPoints,
    objectiveMet: ev.objectiveMet,
    objectiveBonusPoints: ev.objectiveBonusPoints,
    totalScore: ev.totalScore,
    activePactsCount: ev.activePactsCount,
    sharedPactsCount: ev.sharedPactsCount,
    maxSharedPactLevel: ev.maxSharedPactLevel,
    hitoIds: safeHitos,
    rank: 0,
    isWinner: false,
  };
}

function describeTieBreak(a: PlayerScoredResult, b: PlayerScoredResult): string {
  if (a.evaluation.hitosCount !== b.evaluation.hitosCount) {
    return `Desempate por Hitos de Vida (${a.evaluation.hitosCount} frente a ${b.evaluation.hitosCount})`;
  }
  if (a.finalResources.SF !== b.finalResources.SF) {
    return `Desempate por Salud Física final (${a.finalResources.SF} frente a ${b.finalResources.SF})`;
  }
  const normA = getNormalResourcesTotal(a.finalResources);
  const normB = getNormalResourcesTotal(b.finalResources);
  if (normA !== normB) {
    return `Desempate por suma de recursos normales (${normA} frente a ${normB})`;
  }
  return 'Empate exacto: victoria compartida';
}

function isExactTie(a: PlayerScoredResult, b: PlayerScoredResult): boolean {
  return (
    a.evaluation.totalScore === b.evaluation.totalScore &&
    a.evaluation.hitosCount === b.evaluation.hitosCount &&
    a.finalResources.SF === b.finalResources.SF &&
    getNormalResourcesTotal(a.finalResources) === getNormalResourcesTotal(b.finalResources)
  );
}

export function scoreAndRankPlayers(
  data: GameData,
  entries: PlayerEntryInput[],
): PlayerScoredResult[] {
  const scored = entries.map((e, i) => scoreSingleEntry(data, e, i));
  const paired = scored.map((s, i) => ({
    res: s,
    bd: toBreakdownForTieBreak(s, i),
  }));

  paired.sort((x, y) => compareScoreBreakdowns(x.bd, y.bd));

  const ranked = paired.map((p) => p.res);
  for (let i = 0; i < ranked.length; i++) {
    if (i === 0) {
      ranked[i].rank = 1;
    } else {
      ranked[i].rank = isExactTie(ranked[i - 1], ranked[i]) ? ranked[i - 1].rank : i + 1;
    }
  }

  for (let i = 0; i < ranked.length; i++) {
    ranked[i].isWinner = ranked[i].rank === 1;
  }

  // Anotar motivo explícito cuando hay empate a puntos totales entre posiciones adyacentes
  for (let i = 0; i < ranked.length; i++) {
    const cur = ranked[i];
    const sameScorePeers = ranked.filter(
      (r) => r.entry.id !== cur.entry.id && r.evaluation.totalScore === cur.evaluation.totalScore,
    );
    if (sameScorePeers.length > 0) {
      const nextPeer = ranked[i + 1];
      const prevPeer = ranked[i - 1];
      if (nextPeer && nextPeer.evaluation.totalScore === cur.evaluation.totalScore) {
        cur.tieBreakReason = describeTieBreak(cur, nextPeer);
      } else if (prevPeer && prevPeer.evaluation.totalScore === cur.evaluation.totalScore) {
        cur.tieBreakReason = isExactTie(prevPeer, cur)
          ? cur.isWinner
            ? 'Empate exacto: victoria compartida'
            : 'Empate exacto: posición compartida'
          : describeTieBreak(prevPeer, cur);
      }
    }
  }

  return ranked;
}

export interface OlympicRankGroup {
  rank: number;
  players: PlayerScoredResult[];
  isTie: boolean;
}

export interface OlympicCeremonyPlan {
  first: PlayerScoredResult[];
  second: PlayerScoredResult[];
  third: PlayerScoredResult[];
  /** Grupos con puesto olímpico >= 4 ordenados de menor puesto numérico a mayor (4.º, 5.º, 6.º) */
  outOfPodiumGroups: OlympicRankGroup[];
  showSecondPedestal: boolean;
  showThirdPedestal: boolean;
  hasSharedVictory: boolean;
}

/**
 * Construye el plan olímpico real (1-2-2-4 / 1-1-3) para la ceremonia:
 * - Empates absolutos (mismos puntos y mismos 3 criterios de desempate) comparten exactamente el mismo puesto.
 * - Si empatan 2+ en 1.º, el escalón de plata (2.º) queda oculto; si empatan 3+ en 1.º, también el de bronce (3.º).
 * - Si empatan 2+ en 2.º, comparten plata y el escalón de bronce (3.º) queda oculto.
 * - Solo entran en "Fuera del podio" los jugadores con puesto olímpico real >= 4.
 */
export function buildOlympicCeremonyPlan(ranked: PlayerScoredResult[]): OlympicCeremonyPlan {
  const first = ranked.filter((r) => r.rank === 1);
  const second = ranked.filter((r) => r.rank === 2);
  const third = ranked.filter((r) => r.rank === 3);

  const outMap = new Map<number, PlayerScoredResult[]>();
  for (const r of ranked) {
    if (r.rank >= 4) {
      const list = outMap.get(r.rank) ?? [];
      list.push(r);
      outMap.set(r.rank, list);
    }
  }
  const outOfPodiumGroups: OlympicRankGroup[] = Array.from(outMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rank, players]) => ({
      rank,
      players,
      isTie: players.length > 1,
    }));

  const hasSharedVictory = first.length > 1;
  const showSecondPedestal = second.length > 0;
  const showThirdPedestal = third.length > 0;

  return {
    first,
    second,
    third,
    outOfPodiumGroups,
    showSecondPedestal,
    showThirdPedestal,
    hasSharedVictory,
  };
}

/**
 * Devuelve los jugadores fuera del podio (puesto olímpico real >= 4).
 */
export function getOutOfPodiumEntries(
  ranked: PlayerScoredResult[],
): Array<{ result: PlayerScoredResult; displayRank: number }> {
  return ranked
    .filter((r) => r.rank >= 4)
    .map((result) => ({ result, displayRank: result.rank }));
}

export interface BreakdownMatrixRow {
  key: 'base' | 'dream' | 'hitos' | 'bonus' | 'sf' | 'total';
  label: string;
  values: Array<{ playerId: string; display: string; numeric: number; isLeader: boolean }>;
}

/**
 * Genera las 6 filas comparativas del modal matricial de desglose (Base, Sueño, Hitos, Bonus, Salud F., TOTAL)
 * resaltando en cada fila positiva al líder o líderes empatados.
 */
export function buildBreakdownMatrix(ranked: PlayerScoredResult[]): BreakdownMatrixRow[] {
  const makeRow = (
    key: BreakdownMatrixRow['key'],
    label: string,
    positiveHighlight: boolean,
    extract: (r: PlayerScoredResult) => { numeric: number; display: string },
  ): BreakdownMatrixRow => {
    const raw = ranked.map((r) => ({ playerId: r.entry.id, ...extract(r) }));
    const maxVal = raw.reduce((m, x) => Math.max(m, x.numeric), -Infinity);
    return {
      key,
      label,
      values: raw.map((x) => ({
        ...x,
        isLeader: positiveHighlight && maxVal > 0 && x.numeric === maxVal,
      })),
    };
  };

  return [
    makeRow('base', 'Base', true, (r) => {
      const baseRes =
        r.finalResources.D + r.finalResources.TL + r.finalResources.SM + r.finalResources.SF;
      return { numeric: baseRes, display: String(baseRes) };
    }),
    makeRow('dream', 'Sueño', true, (r) => {
      const baseRes =
        r.finalResources.D + r.finalResources.TL + r.finalResources.SM + r.finalResources.SF;
      const dreamExtra =
        Math.round((r.evaluation.resourceRawWeightedSum - baseRes + r.evaluation.hogarBonusPoints) * 2) / 2;
      return {
        numeric: dreamExtra,
        display: dreamExtra > 0 ? `+${formatNumberEs(dreamExtra)}` : '0',
      };
    }),
    makeRow('hitos', 'Hitos', true, (r) => ({
      numeric: r.evaluation.hitosPointsFinal,
      display: formatNumberEs(r.evaluation.hitosPointsFinal),
    })),
    makeRow('bonus', 'Bonus', true, (r) => {
      const pts = r.evaluation.objectiveMet ? r.evaluation.objectiveBonusPoints : 0;
      return { numeric: pts, display: pts > 0 ? `+${pts}` : '—' };
    }),
    makeRow('sf', 'Salud F.', false, (r) => {
      const pen = r.evaluation.sfPenaltyFinal;
      return { numeric: -pen, display: pen > 0 ? `-${pen}` : '0' };
    }),
    makeRow('total', 'TOTAL', true, (r) => ({
      numeric: r.evaluation.totalScore,
      display: String(r.evaluation.totalScore),
    })),
  ];
}

/**
 * Orden de revelación: del último al primero según la clasificación base (sin Sueños Secretos).
 */
export function computeBaseRevealOrder(
  data: GameData,
  entries: PlayerEntryInput[],
): string[] {
  const scored = entries.map((e, i) => scoreSingleEntry(data, e, i));
  scored.sort((a, b) => {
    if (a.baseScore !== b.baseScore) return a.baseScore - b.baseScore;
    if (a.evaluation.hitosCount !== b.evaluation.hitosCount) {
      return a.evaluation.hitosCount - b.evaluation.hitosCount;
    }
    return a.entry.name.localeCompare(b.entry.name, 'es');
  });
  return scored.map((s) => s.entry.id);
}

export function computeFinalAwards(ranked: PlayerScoredResult[]): FinalAward[] {
  if (ranked.length < 2) return [];
  const awards: FinalAward[] = [];

  // 1. Mayor remontada (mayor diferencia entre clasificación base y final, o mayor salto de puntos del Sueño)
  const byBaseDesc = [...ranked].sort((a, b) => b.baseScore - a.baseScore);
  let bestClimb = 0;
  let climbWinner: PlayerScoredResult | null = null;
  for (const r of ranked) {
    const basePos = byBaseDesc.findIndex((x) => x.entry.id === r.entry.id) + 1;
    const climb = basePos - r.rank;
    if (climb > bestClimb) {
      bestClimb = climb;
      climbWinner = r;
    }
  }
  if (climbWinner && bestClimb > 0) {
    awards.push({
      title: 'Mayor remontada',
      playerName: climbWinner.entry.name,
      detail: `Subió ${bestClimb} ${bestClimb === 1 ? 'puesto' : 'puestos'} (+${climbWinner.dreamDeltaTotal} puntos con su Sueño)`,
    });
  } else {
    const bestDreamBoost = [...ranked].sort((a, b) => b.dreamDeltaTotal - a.dreamDeltaTotal)[0];
    if (bestDreamBoost && bestDreamBoost.dreamDeltaTotal > 0) {
      awards.push({
        title: 'Sueño más rentable',
        playerName: bestDreamBoost.entry.name,
        detail: `+${bestDreamBoost.dreamDeltaTotal} puntos con ${bestDreamBoost.dreamName}`,
      });
    }
  }

  // 2. Rey de los Hitos
  const byHitos = [...ranked].sort(
    (a, b) =>
      b.evaluation.hitosCount - a.evaluation.hitosCount ||
      b.evaluation.hitosBasePoints - a.evaluation.hitosBasePoints,
  );
  if (byHitos[0] && byHitos[0].evaluation.hitosCount > 0) {
    awards.push({
      title: 'Rey de los Hitos',
      playerName: byHitos[0].entry.name,
      detail: `${byHitos[0].evaluation.hitosCount} Hitos (${byHitos[0].evaluation.hitosBasePoints} puntos base)`,
    });
  }

  // 3. El más sano
  const bySf = [...ranked].sort((a, b) => b.finalResources.SF - a.finalResources.SF);
  if (bySf[0]) {
    awards.push({
      title: 'El más sano',
      playerName: bySf[0].entry.name,
      detail: `${bySf[0].finalResources.SF} de Salud Física a los 65 años`,
    });
  }

  // 4. El más arruinado (menor Dinero final)
  const byPoor = [...ranked].sort((a, b) => a.finalResources.D - b.finalResources.D);
  if (byPoor[0]) {
    awards.push({
      title: 'El más arruinado',
      playerName: byPoor[0].entry.name,
      detail: `${byPoor[0].finalResources.D} de Dinero al jubilarse`,
    });
  }

  return awards;
}

export function formatNumberEs(val: number): string {
  const rounded = Math.round(val * 2) / 2;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(1).replace('.', ',');
}

export function resourceFullName(key: NormalResourceKey | 'SF'): string {
  switch (key) {
    case 'D':
      return 'Dinero';
    case 'TL':
      return 'Tiempo Libre';
    case 'SM':
      return 'Salud Mental';
    case 'SF':
      return 'Salud Física';
  }
}

export function formatSummaryText(
  ranked: PlayerScoredResult[],
  awards: FinalAward[],
): string {
  const lines: string[] = ['Perfect Life — Clasificación final', ''];
  for (const r of ranked) {
    const objLabel = r.evaluation.objectiveMet
      ? `objetivo +${r.evaluation.objectiveBonusPoints}`
      : 'sin objetivo';
    const tie = r.tieBreakReason ? ` [${r.tieBreakReason}]` : '';
    lines.push(
      `${r.rank}. ${r.entry.name} — ${r.evaluation.totalScore} puntos (${r.dreamName}, ${objLabel}, ${r.evaluation.hitosCount} Hitos, Salud Física ${r.finalResources.SF})${tie}`,
    );
  }
  if (awards.length > 0) {
    lines.push('', 'Menciones de la partida:');
    for (const a of awards) {
      lines.push(`- ${a.title}: ${a.playerName} (${a.detail})`);
    }
  }
  return lines.join('\n');
}
