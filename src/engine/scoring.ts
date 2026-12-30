import type {
  GameState,
  NormalResourceKey,
  PactInstance,
  PlayerScoreBreakdown,
  PlayerState,
  Resources,
} from './types';
import type { SeededRNG } from './prng';
import type { AuditLogger } from './logger';
import { cloneResources } from './logger';
import { getHitoPassiveValue, hasHitoPassive, loseResource, NORMAL_RESOURCES } from './resources';

export interface ScoreEvaluation {
  sfThreshold: number;
  sfPenaltyRaw: number;
  sfPenaltyFinal: number;
  sufferedSfPenalty: boolean;
  resourceRawWeightedSum: number;
  resourcePoints: number;
  lowestNormalKey?: NormalResourceKey;
  hitosCount: number;
  hitosBasePoints: number;
  hitosPointsFinal: number;
  hogarHitosCount: number;
  hogarBonusPoints: number;
  objectiveMet: boolean;
  objectiveBonusPoints: number;
  totalExact: number;
  totalScore: number;
  activePactsCount: number;
  sharedPactsCount: number;
  maxActivePactLevel: number;
  maxSharedPactLevel: number;
}

export function getPlayerSfThreshold(state: GameState, player: PlayerState): number {
  let threshold = state.data.config.sf_retirement_threshold;
  for (const h of player.hitos) {
    if (h.passive.code === 'sf_threshold' && typeof h.passive.value === 'number') {
      threshold = Math.min(threshold, h.passive.value);
    }
  }
  return threshold;
}

/**
 * Evalúa la puntuación exacta de un jugador dados unos recursos concretos.
 * - Mantiene valores decimales exactos en recursos e Hitos y aplica redondeo hacia arriba
 *   una única vez sobre la puntuación final total operando en medios puntos enteros.
 * - Los Pactos en solitario (tras Puñalada trapera) cuentan como Pactos activos de Nivel 1
 *   tanto para Alma Libre como para Compartir es vivir.
 */
export function evaluatePlayerScore(
  state: GameState,
  player: PlayerState,
  resources: Resources,
  pacts: PactInstance[],
): ScoreEvaluation {
  const sfThreshold = getPlayerSfThreshold(state, player);
  const sfPenaltyRaw = Math.max(0, sfThreshold - resources.SF);
  const penaltyReduction = getHitoPassiveValue(player, 'sf_penalty_reduction', 'value');
  const sfPenaltyFinal = Math.max(0, sfPenaltyRaw - penaltyReduction);
  const sufferedSfPenalty = sfPenaltyFinal > 0;

  const mult = player.dream.multipliers;
  let mD = mult.D ?? 1;
  let mTL = mult.TL ?? 1;
  let mSM = mult.SM ?? 1;
  const mSF = mult.SF ?? 1;

  let lowestNormalKey: NormalResourceKey | undefined;
  if (typeof mult.lowest_normal === 'number') {
    // El recurso normal más bajo (uno solo en caso de empate) recibe el multiplicador
    let minVal = resources.D;
    lowestNormalKey = 'D';
    if (resources.TL < minVal) {
      minVal = resources.TL;
      lowestNormalKey = 'TL';
    }
    if (resources.SM < minVal) {
      minVal = resources.SM;
      lowestNormalKey = 'SM';
    }
    if (lowestNormalKey === 'D') mD = mult.lowest_normal;
    else if (lowestNormalKey === 'TL') mTL = mult.lowest_normal;
    else mSM = mult.lowest_normal;
  }

  // Mantener valores decimales exactos (en medios puntos) sin redondear por separado
  const resourceRawWeightedSum =
    Math.round(
      (resources.D * mD + resources.TL * mTL + resources.SM * mSM + resources.SF * mSF) * 2,
    ) / 2;
  const resourcePoints = resourceRawWeightedSum;

  // Hitos de Vida (mantener decimal exacto si aplica x1,5)
  const hitosCount = player.hitos.length;
  const hitosBasePoints = player.hitos.reduce((sum, h) => sum + h.pts, 0);
  const hitosMult = mult.hitos_pts ?? 1;
  const hitosPointsFinal = Math.round(hitosBasePoints * hitosMult * 2) / 2;

  const hogarHitosCount = player.hitos.filter((h) => h.tags.includes('hogar')).length;
  const hogarBonusPoints = hogarHitosCount * (mult.hogar_bonus_each ?? 0);

  // Pactos activos del jugador (incluidos Pactos en solitario de Nivel 1 tras Puñalada trapera)
  const activePacts = pacts.filter((p) => p.members.includes(player.id));
  const sharedPacts = activePacts.filter((p) => p.members.length >= 2);
  const maxActivePactLevel = activePacts.reduce((m, p) => Math.max(m, p.level), 0);
  const maxSharedPactLevel = sharedPacts.reduce((m, p) => Math.max(m, p.level), 0);

  // Objetivo secreto
  const obj = player.dream.objective;
  let objectiveMet = false;
  let objectiveBonusPoints = 0;

  switch (obj.code) {
    case 'min_hitos':
      objectiveMet = hitosCount >= (obj.count ?? obj.min_hitos ?? 2);
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'min_hitos_tiered': {
      const tiers = obj.tiers ?? [];
      let bestPts = 0;
      let metAny = false;
      for (const tier of tiers) {
        if (hitosCount >= tier.count) {
          metAny = true;
          if (tier.pts > bestPts) bestPts = tier.pts;
        }
      }
      objectiveMet = metAny;
      objectiveBonusPoints = bestPts;
      break;
    }
    case 'TL_minus_D_gte_2_and_min_1_hito':
      objectiveMet = resources.TL - resources.D >= 2 && hitosCount >= 1;
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'TL_minus_D_gte_2_and_min_hitos': {
      const reqHitos = obj.min_hitos ?? obj.count ?? 2;
      objectiveMet = resources.TL - resources.D >= 2 && hitosCount >= reqHitos;
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    }
    case 'min_SF_8_and_min_1_hito':
      objectiveMet = resources.SF >= 8 && hitosCount >= 1;
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'zero_active_pacts':
      objectiveMet = activePacts.length === 0;
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'zero_active_pacts_and_min_hitos': {
      const reqHitos = obj.min_hitos ?? obj.count ?? 2;
      objectiveMet = activePacts.length === 0 && hitosCount >= reqHitos;
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    }
    case 'min_resources': {
      const req = obj.req ?? {};
      objectiveMet = NORMAL_RESOURCES.every((k) => resources[k] >= (req[k] ?? 0));
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    }
    case 'exact_SF':
      objectiveMet = resources.SF === (obj.value ?? 10);
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'min_SF':
      objectiveMet = resources.SF >= (obj.value ?? 9);
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'min_hogar_hitos':
      objectiveMet = hogarHitosCount >= (obj.count ?? 2);
      objectiveBonusPoints = objectiveMet ? player.dream.bonus_pts : 0;
      break;
    case 'min_hogar_hitos_tiered': {
      const tiers = obj.tiers ?? [];
      let bestPts = 0;
      let metAny = false;
      for (const tier of tiers) {
        if (hogarHitosCount >= tier.count) {
          metAny = true;
          if (tier.pts > bestPts) bestPts = tier.pts;
        }
      }
      objectiveMet = metAny;
      objectiveBonusPoints = bestPts;
      break;
    }
    case 'active_pact_tiered': {
      // Un Pacto en solitario (Nivel 1) sí cuenta como Pacto activo de Nivel 1
      if (maxActivePactLevel >= 2) {
        objectiveMet = true;
        objectiveBonusPoints = obj.lvl2_pts ?? 7;
      } else if (maxActivePactLevel >= 1) {
        objectiveMet = true;
        objectiveBonusPoints = obj.lvl1_pts ?? 4;
      }
      break;
    }
    default:
      break;
  }

  // Redondeo único hacia arriba sobre el total exacto (operando en medios puntos enteros)
  const totalExact =
    Math.round(
      (resourceRawWeightedSum +
        hitosPointsFinal +
        hogarBonusPoints +
        objectiveBonusPoints -
        sfPenaltyFinal) *
        2,
    ) / 2;
  const totalScore = Math.ceil(Math.round(totalExact * 2) / 2);

  return {
    sfThreshold,
    sfPenaltyRaw,
    sfPenaltyFinal,
    sufferedSfPenalty,
    resourceRawWeightedSum,
    resourcePoints,
    lowestNormalKey,
    hitosCount,
    hitosBasePoints,
    hitosPointsFinal,
    hogarHitosCount,
    hogarBonusPoints,
    objectiveMet,
    objectiveBonusPoints,
    totalExact,
    totalScore,
    activePactsCount: activePacts.length,
    sharedPactsCount: sharedPacts.length,
    maxActivePactLevel,
    maxSharedPactLevel,
  };
}

/**
 * Búsqueda exacta para Plan de pensiones privado: prueba mover 0..amount fichas
 * entre D, TL y SM para maximizar la puntuación final.
 */
export function optimizePensionReallocation(
  state: GameState,
  player: PlayerState,
  maxMoves: number,
): { bestResources: Resources; moves: string[] } {
  const start = cloneResources(player.resources);
  let bestRes = start;
  let bestMoves: string[] = [];
  let bestEval = evaluatePlayerScore(state, player, start, state.pacts);

  function search(cur: Resources, moves: string[], remaining: number): void {
    const ev = evaluatePlayerScore(state, player, cur, state.pacts);
    if (
      ev.totalScore > bestEval.totalScore ||
      (ev.totalScore === bestEval.totalScore && ev.objectiveBonusPoints > bestEval.objectiveBonusPoints) ||
      (ev.totalScore === bestEval.totalScore &&
        ev.objectiveBonusPoints === bestEval.objectiveBonusPoints &&
        ev.resourceRawWeightedSum > bestEval.resourceRawWeightedSum)
    ) {
      bestEval = ev;
      bestRes = cloneResources(cur);
      bestMoves = [...moves];
    }
    if (remaining <= 0) return;

    for (const from of NORMAL_RESOURCES) {
      if (cur[from] <= 0) continue;
      for (const to of NORMAL_RESOURCES) {
        if (from === to) continue;
        const next = cloneResources(cur);
        next[from] -= 1;
        next[to] += 1;
        search(next, [...moves, `${from}->${to}`], remaining - 1);
      }
    }
  }

  search(start, [], maxMoves);
  return { bestResources: bestRes, moves: bestMoves };
}

/**
 * Ejecuta la Puntuación Final en orden estricto (Sección 9):
 * 1. Último envejecimiento (-1 SF, con salvación de El Montañero)
 * 2. Reajuste de jubilación (Plan de pensiones privado)
 * 3. Penalización de Salud Física (umbral 7 o 6 con Perro adoptado; -1 penalización con Fisio)
 * 4. Cálculo total (multiplicadores con Math.ceil en subtotal + Hitos + bonus objetivo - penalización SF)
 * 5. Desempate (más Hitos -> mayor SF)
 */
export function computeFinalScoring(
  state: GameState,
  rng: SeededRNG,
  logger: AuditLogger,
): PlayerScoreBreakdown[] {
  state.isEndgame = true;
  state.currentAge = state.data.meta.retirement_age;
  const endRound = state.data.meta.rounds;
  const hasEndAging = state.data.config.aging_rounds.includes('end_8');

  const preAgingByPlayer = new Map<number, Resources>();
  const savedByPlayer = new Map<number, boolean>();
  const pensionMovesByPlayer = new Map<number, string[]>();

  // Paso 1: Último envejecimiento (65 años)
  for (const player of state.players) {
    const before = cloneResources(player.resources);
    preAgingByPlayer.set(player.id, before);
    let saved = false;

    if (hasEndAging) {
      if (player.character.advantage.code === 'aging_save_1d6') {
        const successOn = (player.character.advantage.success_on as number[]) ?? [5, 6];
        const roll = rng.rollDie(6);
        if (successOn.includes(roll)) {
          saved = true;
          logger.log(
            endRound,
            state.currentAge,
            'scoring',
            player,
            'Paso 1: Envejecimiento 65 años',
            `${player.label} (El Montañero) saca ${roll} en 1d6 e ignora la pérdida de -1 SF.`,
          );
        } else {
          loseResource(player, 'SF', 1);
          logger.log(
            endRound,
            state.currentAge,
            'scoring',
            player,
            'Paso 1: Envejecimiento 65 años',
            `${player.label} (El Montañero) saca ${roll} en 1d6 y pierde 1 SF.`,
            logger.snapshotSingle(player, before),
          );
        }
      } else {
        loseResource(player, 'SF', 1);
        logger.log(
          endRound,
          state.currentAge,
          'scoring',
          player,
          'Paso 1: Envejecimiento 65 años',
          `${player.label} pierde 1 SF al jubilarse (65 años).`,
          logger.snapshotSingle(player, before),
        );
      }
    }
    savedByPlayer.set(player.id, saved);
  }

  // Paso 2: Reajuste de jubilación (Plan de pensiones privado)
  for (const player of state.players) {
    if (hasHitoPassive(player, 'endgame_reallocate_normal')) {
      const amount = getHitoPassiveValue(player, 'endgame_reallocate_normal', 'amount') || 2;
      const before = cloneResources(player.resources);
      const { bestResources, moves } = optimizePensionReallocation(state, player, amount);
      player.resources = bestResources;
      pensionMovesByPlayer.set(player.id, moves);
      logger.log(
        endRound,
        state.currentAge,
        'scoring',
        player,
        'Paso 2: Plan de pensiones privado',
        moves.length > 0
          ? `${player.label} reasigna fichas: ${moves.join(', ')}.`
          : `${player.label} mantiene sus fichas sin cambios.`,
        logger.snapshotSingle(player, before),
      );
    } else {
      pensionMovesByPlayer.set(player.id, []);
    }
  }

  // Pasos 3 y 4: Penalización SF y Cálculo total
  const breakdowns: PlayerScoreBreakdown[] = state.players.map((player) => {
    const ev = evaluatePlayerScore(state, player, player.resources, state.pacts);

    logger.log(
      endRound,
      state.currentAge,
      'scoring',
      player,
      'Pasos 3-4: Puntuación final',
      `${player.label} (${player.character.name} | Sueño: ${player.dream.name}): Recursos=${ev.resourcePoints} pts (raw ${ev.resourceRawWeightedSum.toFixed(1)}), Hitos=${ev.hitosPointsFinal} pts (+${ev.hogarBonusPoints} Hogar), Objetivo=${ev.objectiveMet ? `+${ev.objectiveBonusPoints}` : '0'}, Penalización SF=-${ev.sfPenaltyFinal} (SF ${player.resources.SF}/${ev.sfThreshold}) -> TOTAL ${ev.totalScore} pts.`,
    );

    return {
      playerId: player.id,
      playerLabel: player.label,
      characterId: player.character.id,
      characterName: player.character.name,
      dreamId: player.dream.id,
      dreamName: player.dream.name,
      resourcesBeforeEndAging: preAgingByPlayer.get(player.id)!,
      endAgingSaved: savedByPlayer.get(player.id) ?? false,
      pensionMoves: pensionMovesByPlayer.get(player.id) ?? [],
      finalResources: cloneResources(player.resources),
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
      hitoIds: player.hitos.map((h) => h.id),
      rank: 0,
      isWinner: false,
    };
  });

  // Paso 5: Desempate (Total -> Hitos -> SF -> suma de recursos normales D+TL+SM -> asiento determinista)
  breakdowns.sort(compareScoreBreakdowns);

  breakdowns.forEach((b, idx) => {
    b.rank = idx + 1;
    b.isWinner = idx === 0;
  });

  const winner = breakdowns[0];
  const winnerNormalSum = getNormalResourcesTotal(winner.finalResources);
  logger.log(
    endRound,
    state.currentAge,
    'scoring',
    null,
    'Paso 5: Resultado final',
    `Ganador: ${winner.playerLabel} (${winner.characterName} | ${winner.dreamName}) con ${winner.totalScore} pts (${winner.hitosCount} Hitos, ${winner.finalResources.SF} SF, ${winnerNormalSum} rec. normales).`,
  );

  return breakdowns;
}

export function getNormalResourcesTotal(res: Resources): number {
  return res.D + res.TL + res.SM;
}

export function compareScoreBreakdowns(
  a: PlayerScoreBreakdown,
  b: PlayerScoreBreakdown,
): number {
  if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
  if (b.hitosCount !== a.hitosCount) return b.hitosCount - a.hitosCount;
  if (b.finalResources.SF !== a.finalResources.SF) return b.finalResources.SF - a.finalResources.SF;
  const normalDiff =
    getNormalResourcesTotal(b.finalResources) - getNormalResourcesTotal(a.finalResources);
  if (normalDiff !== 0) return normalDiff;
  return a.playerId - b.playerId;
}
