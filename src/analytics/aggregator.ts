import type { GameData, GameResult } from '../engine/types';

export interface CharacterMetricRow {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  winRate: number;
  avgScore: number;
  minScore: number;
  maxScore: number;
  avgHitos: number;
  avgFinalSf: number;
  sfPenaltyRate: number;
}

export interface DreamMetricRow {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  winRate: number;
  objectivesMet: number;
  objectiveRate: number;
  avgScore: number;
  avgObjectiveBonus: number;
}

export interface HitoMetricRow {
  id: string;
  name: string;
  level: number;
  tags: string[];
  pts: number;
  totalPurchases: number;
  purchaseGameRate: number;
  purchasesPerPlayer: number;
}

export interface InteractionSummary {
  pactsCreatedTotal: number;
  pactsCreatedPerGame: number;
  pactsLvl2Total: number;
  pactsLvl2PerGame: number;
  punaladasBetrayalTotal: number;
  punaladasBetrayalPerGame: number;
  punaladasPlanBTotal: number;
  punaladasPlanBPerGame: number;
  punaladasTotal: number;
  punaladasPerGame: number;
  shieldsPlayedTotal: number;
  shieldsPlayedPerGame: number;
  reboundsTriggeredTotal: number;
  reboundsTriggeredPerGame: number;
  combos2Total: number;
  combos2PerGame: number;
  combos3Total: number;
  combos3PerGame: number;
  deckReshufflesPerGame: number;
}

export interface BatchSummary {
  meta: {
    gameVersion: string;
    playerCount: number;
    gamesCount: number;
    baseSeed: string;
    durationMs: number;
    expectedFairWinRate: number;
  };
  global: {
    totalPlayerSeats: number;
    avgPlayerScore: number;
    avgWinningScore: number;
    avgHitosPerPlayer: number;
    sfPenaltyRate: number;
    avgFinalSf: number;
    avgSfPenaltyPoints: number;
    overallObjectiveRate: number;
  };
  interaction: InteractionSummary;
  characters: CharacterMetricRow[];
  dreams: DreamMetricRow[];
  hitos: HitoMetricRow[];
  notableSeeds: {
    firstGameSeed: string;
    highestScoreSeed: string;
    highestScoreValue: number;
    lowestWinnerSeed: string;
    lowestWinnerValue: number;
  };
}

interface CharAcc {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  scoreSum: number;
  minScore: number;
  maxScore: number;
  hitosSum: number;
  sfSum: number;
  sfPenaltyCount: number;
}

interface DreamAcc {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  objectivesMet: number;
  scoreSum: number;
  bonusSum: number;
}

interface HitoAcc {
  id: string;
  name: string;
  level: number;
  tags: string[];
  pts: number;
  totalPurchases: number;
}

export class BatchAccumulator {
  private readonly data: GameData;
  private readonly playerCount: number;
  private readonly baseSeed: string;
  private gamesCount = 0;
  private totalSeats = 0;

  private playerScoreSum = 0;
  private winningScoreSum = 0;
  private totalHitosSum = 0;
  private sfPenaltySeats = 0;
  private finalSfSum = 0;
  private sfPenaltyPtsSum = 0;
  private objectivesMetSeats = 0;

  private pactsCreated = 0;
  private pactsLvl2 = 0;
  private punaladasBetrayal = 0;
  private punaladasPlanB = 0;
  private shieldsPlayed = 0;
  private reboundsTriggered = 0;
  private combos2 = 0;
  private combos3 = 0;
  private deckReshuffles = 0;

  private firstGameSeed = '';
  private highestScoreSeed = '';
  private highestScoreValue = -Infinity;
  private lowestWinnerSeed = '';
  private lowestWinnerValue = Infinity;

  private readonly chars = new Map<string, CharAcc>();
  private readonly dreams = new Map<string, DreamAcc>();
  private readonly hitos = new Map<string, HitoAcc>();

  constructor(data: GameData, playerCount: number, baseSeed: string) {
    this.data = data;
    this.playerCount = playerCount;
    this.baseSeed = baseSeed;

    for (const c of data.characters) {
      this.chars.set(c.id, {
        id: c.id,
        name: c.name,
        appearances: 0,
        wins: 0,
        scoreSum: 0,
        minScore: Infinity,
        maxScore: -Infinity,
        hitosSum: 0,
        sfSum: 0,
        sfPenaltyCount: 0,
      });
    }

    for (const d of data.secret_dreams) {
      this.dreams.set(d.id, {
        id: d.id,
        name: d.name,
        appearances: 0,
        wins: 0,
        objectivesMet: 0,
        scoreSum: 0,
        bonusSum: 0,
      });
    }

    for (const h of data.hitos) {
      this.hitos.set(h.id, {
        id: h.id,
        name: h.name,
        level: h.level,
        tags: [...h.tags],
        pts: h.pts,
        totalPurchases: 0,
      });
    }
  }

  addGame(res: GameResult): void {
    if (this.gamesCount === 0) {
      this.firstGameSeed = res.seed;
    }
    this.gamesCount += 1;

    const winner = res.scores[0];
    this.winningScoreSum += winner.totalScore;
    if (winner.totalScore > this.highestScoreValue) {
      this.highestScoreValue = winner.totalScore;
      this.highestScoreSeed = res.seed;
    }
    if (winner.totalScore < this.lowestWinnerValue) {
      this.lowestWinnerValue = winner.totalScore;
      this.lowestWinnerSeed = res.seed;
    }

    for (const s of res.scores) {
      this.totalSeats += 1;
      this.playerScoreSum += s.totalScore;
      this.totalHitosSum += s.hitosCount;
      this.finalSfSum += s.finalResources.SF;
      this.sfPenaltyPtsSum += s.sfPenaltyFinal;
      if (s.sufferedSfPenalty) this.sfPenaltySeats += 1;
      if (s.objectiveMet) this.objectivesMetSeats += 1;

      const cAcc = this.chars.get(s.characterId);
      if (cAcc) {
        cAcc.appearances += 1;
        if (s.isWinner) cAcc.wins += 1;
        cAcc.scoreSum += s.totalScore;
        if (s.totalScore < cAcc.minScore) cAcc.minScore = s.totalScore;
        if (s.totalScore > cAcc.maxScore) cAcc.maxScore = s.totalScore;
        cAcc.hitosSum += s.hitosCount;
        cAcc.sfSum += s.finalResources.SF;
        if (s.sufferedSfPenalty) cAcc.sfPenaltyCount += 1;
      }

      const dAcc = this.dreams.get(s.dreamId);
      if (dAcc) {
        dAcc.appearances += 1;
        if (s.isWinner) dAcc.wins += 1;
        if (s.objectiveMet) dAcc.objectivesMet += 1;
        dAcc.scoreSum += s.totalScore;
        dAcc.bonusSum += s.objectiveBonusPoints;
      }
    }

    const m = res.metrics;
    this.pactsCreated += m.pactsCreated;
    this.pactsLvl2 += m.pactsUpgradedLvl2;
    this.punaladasBetrayal += m.punaladasBetrayal;
    this.punaladasPlanB += m.punaladasPlanB;
    this.shieldsPlayed += m.shieldsPlayed;
    this.reboundsTriggered += m.reboundsTriggered;
    this.combos2 += m.combos2;
    this.combos3 += m.combos3;
    this.deckReshuffles += m.deckReshuffles;

    for (const [hitoId, count] of Object.entries(m.hitosBoughtById)) {
      const hAcc = this.hitos.get(hitoId);
      if (hAcc) hAcc.totalPurchases += count;
    }
  }

  finalize(durationMs: number): BatchSummary {
    const g = Math.max(1, this.gamesCount);
    const seats = Math.max(1, this.totalSeats);
    const punaladasTotal = this.punaladasBetrayal + this.punaladasPlanB;

    const characters: CharacterMetricRow[] = Array.from(this.chars.values()).map((c) => {
      const app = Math.max(1, c.appearances);
      return {
        id: c.id,
        name: c.name,
        appearances: c.appearances,
        wins: c.wins,
        winRate: c.appearances > 0 ? (c.wins / app) * 100 : 0,
        avgScore: c.appearances > 0 ? c.scoreSum / app : 0,
        minScore: c.appearances > 0 ? c.minScore : 0,
        maxScore: c.appearances > 0 ? c.maxScore : 0,
        avgHitos: c.appearances > 0 ? c.hitosSum / app : 0,
        avgFinalSf: c.appearances > 0 ? c.sfSum / app : 0,
        sfPenaltyRate: c.appearances > 0 ? (c.sfPenaltyCount / app) * 100 : 0,
      };
    });

    const dreams: DreamMetricRow[] = Array.from(this.dreams.values()).map((d) => {
      const app = Math.max(1, d.appearances);
      return {
        id: d.id,
        name: d.name,
        appearances: d.appearances,
        wins: d.wins,
        winRate: d.appearances > 0 ? (d.wins / app) * 100 : 0,
        objectivesMet: d.objectivesMet,
        objectiveRate: d.appearances > 0 ? (d.objectivesMet / app) * 100 : 0,
        avgScore: d.appearances > 0 ? d.scoreSum / app : 0,
        avgObjectiveBonus: d.appearances > 0 ? d.bonusSum / app : 0,
      };
    });

    const hitos: HitoMetricRow[] = Array.from(this.hitos.values()).map((h) => ({
      id: h.id,
      name: h.name,
      level: h.level,
      tags: h.tags,
      pts: h.pts,
      totalPurchases: h.totalPurchases,
      purchaseGameRate: (h.totalPurchases / g) * 100,
      purchasesPerPlayer: h.totalPurchases / seats,
    }));

    return {
      meta: {
        gameVersion: this.data.meta.version,
        playerCount: this.playerCount,
        gamesCount: this.gamesCount,
        baseSeed: this.baseSeed,
        durationMs,
        expectedFairWinRate: 100 / this.playerCount,
      },
      global: {
        totalPlayerSeats: this.totalSeats,
        avgPlayerScore: this.playerScoreSum / seats,
        avgWinningScore: this.winningScoreSum / g,
        avgHitosPerPlayer: this.totalHitosSum / seats,
        sfPenaltyRate: (this.sfPenaltySeats / seats) * 100,
        avgFinalSf: this.finalSfSum / seats,
        avgSfPenaltyPoints: this.sfPenaltyPtsSum / seats,
        overallObjectiveRate: (this.objectivesMetSeats / seats) * 100,
      },
      interaction: {
        pactsCreatedTotal: this.pactsCreated,
        pactsCreatedPerGame: this.pactsCreated / g,
        pactsLvl2Total: this.pactsLvl2,
        pactsLvl2PerGame: this.pactsLvl2 / g,
        punaladasBetrayalTotal: this.punaladasBetrayal,
        punaladasBetrayalPerGame: this.punaladasBetrayal / g,
        punaladasPlanBTotal: this.punaladasPlanB,
        punaladasPlanBPerGame: this.punaladasPlanB / g,
        punaladasTotal,
        punaladasPerGame: punaladasTotal / g,
        shieldsPlayedTotal: this.shieldsPlayed,
        shieldsPlayedPerGame: this.shieldsPlayed / g,
        reboundsTriggeredTotal: this.reboundsTriggered,
        reboundsTriggeredPerGame: this.reboundsTriggered / g,
        combos2Total: this.combos2,
        combos2PerGame: this.combos2 / g,
        combos3Total: this.combos3,
        combos3PerGame: this.combos3 / g,
        deckReshufflesPerGame: this.deckReshuffles / g,
      },
      characters,
      dreams,
      hitos,
      notableSeeds: {
        firstGameSeed: this.firstGameSeed,
        highestScoreSeed: this.highestScoreSeed,
        highestScoreValue: Number.isFinite(this.highestScoreValue) ? this.highestScoreValue : 0,
        lowestWinnerSeed: this.lowestWinnerSeed,
        lowestWinnerValue: Number.isFinite(this.lowestWinnerValue) ? this.lowestWinnerValue : 0,
      },
    };
  }
}
