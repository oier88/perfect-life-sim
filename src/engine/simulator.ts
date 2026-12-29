import type {
  CardInstance,
  GameData,
  GameResult,
  GameState,
  PlayerState,
} from './types';
import { SeededRNG } from './prng';
import { AuditLogger, cloneResources, formatResources } from './logger';
import {
  discardCardFromHand,
  drawCards,
  gainResource,
  getHandLimit,
  hasHitoPassive,
  isSfHealingBlocked,
  loseResource,
  recordCardStat,
} from './resources';
import type { ReactionContext } from './reactions';
import {
  chooseBestDraftDream,
  chooseOverflowResources,
  choosePrimoLejano,
  chooseShieldForThreat,
  getResourceWeights,
  sortCardsByRetentionValue,
} from './bot';
import { resolveMovementAndBoard, roll1d6WithReroll } from './board';
import { resolveSystemPhase } from './events';
import { resolveCardPhase } from './cards';
import { computeFinalScoring } from './scoring';

export interface SimulateGameOptions {
  playerCount: number;
  seed: string;
  enableLogs?: boolean;
  trackCardStats?: boolean;
  deepTelemetry?: boolean;
  /** Opcional para tests deterministas: forzar IDs de personajes por asiento */
  fixedCharacterIds?: string[];
  /** Opcional para tests deterministas: forzar IDs de sueños por asiento */
  fixedDreamIds?: string[];
}

export function buildMainDeck(data: GameData, rng: SeededRNG): CardInstance[] {
  const deck: CardInstance[] = [];
  let uidCounter = 0;

  for (const def of data.main_deck) {
    for (let i = 0; i < def.copies; i++) {
      uidCounter += 1;
      const displayName = def.variants && def.variants[i] ? def.variants[i] : def.name;
      deck.push({
        uid: `${def.id}_${uidCounter}`,
        defId: def.id,
        displayName,
        def,
      });
    }
  }

  return rng.shuffle(deck);
}

/**
 * Filtra los Sueños Secretos elegibles para `playerCount` respetando `min_players` y `two_player_removed_dreams`.
 */
export function getEligibleSecretDreams(data: GameData, playerCount: number) {
  const removedIn2p = new Set(
    playerCount === 2 ? (data.config.two_player_removed_dreams ?? []) : [],
  );
  return data.secret_dreams.filter((d) => {
    if (d.min_players !== undefined && playerCount < d.min_players) return false;
    if (removedIn2p.has(d.id)) return false;
    return true;
  });
}

export function createInitialGameState(
  data: GameData,
  options: SimulateGameOptions,
  rng: SeededRNG,
  logger: AuditLogger,
): GameState {
  const { playerCount, seed } = options;

  // Asignación de personajes
  const charPool = rng.shuffle([...data.characters]);
  const eligibleDreams = getEligibleSecretDreams(data, playerCount);
  const dreamPool = rng.shuffle([...eligibleDreams]);
  const draftDraw = Math.max(1, data.config.dream_draft_draw ?? 1);

  const players: PlayerState[] = [];
  const draftNotes: string[] = [];
  const draftOfferedByDream: Record<string, number> = {};
  const draftChosenByDream: Record<string, number> = {};

  for (let i = 0; i < playerCount; i++) {
    const character = options.fixedCharacterIds?.[i]
      ? data.characters.find((c) => c.id === options.fixedCharacterIds![i]) ?? charPool[i % charPool.length]
      : charPool[i % charPool.length];

    let dream = dreamPool[0] ?? data.secret_dreams[0];
    let draftDetail = '';

    if (options.fixedDreamIds?.[i]) {
      const forced = data.secret_dreams.find((d) => d.id === options.fixedDreamIds![i]);
      if (forced) {
        dream = forced;
        const idx = dreamPool.findIndex((d) => d.id === forced.id);
        if (idx !== -1) dreamPool.splice(idx, 1);
      } else {
        dream = dreamPool.pop() ?? data.secret_dreams[i % data.secret_dreams.length];
      }
    } else if (draftDraw > 1 && dreamPool.length >= 2) {
      const drawCount = Math.min(draftDraw, dreamPool.length);
      const offered = dreamPool.splice(0, drawCount);
      dream = chooseBestDraftDream(character, offered, playerCount, data);
      if (options.deepTelemetry) {
        for (const d of offered) {
          draftOfferedByDream[d.id] = (draftOfferedByDream[d.id] ?? 0) + 1;
        }
        draftChosenByDream[dream.id] = (draftChosenByDream[dream.id] ?? 0) + 1;
      }
      const discarded = offered.filter((d) => d.id !== dream.id).map((d) => d.name);
      draftDetail = ` (Draft: ofrecidos [${offered.map((d) => d.name).join(' / ')}], descarta [${discarded.join(', ')}])`;
    } else {
      dream = dreamPool.shift() ?? data.secret_dreams[i % data.secret_dreams.length];
    }

    draftNotes.push(draftDetail);

    const startRes = character.starting_override
      ? cloneResources(character.starting_override)
      : cloneResources(data.config.starting_resources);

    players.push({
      id: i,
      label: `J${i + 1}`,
      character,
      dream,
      position: 0, // Casilla 1 (sin efecto inicial)
      resources: startRes,
      hand: [],
      hitos: [],
      roundFlags: createEmptyRoundFlags(),
      turnFlags: createEmptyTurnFlags(),
    });
  }

  const mainDeck = buildMainDeck(data, rng);
  const hitosDeck = rng.shuffle([...data.hitos]);
  const hitosMarket = hitosDeck.splice(0, data.config.hitos_market_size);
  const eventDeck = rng.shuffle([...data.system_events]);

  const state: GameState = {
    data,
    seed,
    round: 1,
    currentAge: data.meta.ages[0] ?? 25,
    players,
    mainDeck,
    discardPile: [],
    hitosDeck,
    hitosMarket,
    eventDeck,
    activeEvent: null,
    pacts: [],
    metrics: {
      pactsCreated: 0,
      pactsUpgradedLvl2: 0,
      punaladasBetrayal: 0,
      punaladasPlanB: 0,
      shieldsPlayed: 0,
      reboundsTriggered: 0,
      combos2: 0,
      combos3: 0,
      hitosBoughtById: {},
      deckReshuffles: 0,
      deckCompletelyEmptyEvents: 0,
      hitosDeckEmptyRound: null,
      hitosAllBoughtRound: null,
      cardStats: options.trackCardStats ? {} : undefined,
      deepTelemetry: options.deepTelemetry
        ? {
            peakResources: players.map((p) => ({
              D: p.resources.D,
              TL: p.resources.TL,
              SM: p.resources.SM,
            })),
            sfOverflowCount: players.map(() => 0),
            draftOfferedByDream,
            draftChosenByDream,
            maxSimultaneousPactsPerPlayer: players.map(() => 0),
            maxSimultaneousPactsTable: 0,
            soloPactThenNewSharedSameType: 0,
            maxReboundChainAbogado: 0,
            maxReboundChainPerreria: 0,
            cardPhaseActions: { single: 0, combo2: 0, combo3: 0, discard: 0, pass: 0 },
            boardExchangeChoices: { exchange: 0, planBResource: 0, planBDraw: 0 },
          }
        : undefined,
    },
    nextPactSeq: 0,
    isEndgame: false,
  };

  // Reparto de mano inicial (permite override dinámico por personaje, p. ej. El Coach de LinkedIn en v1.3.1)
  for (let i = 0; i < state.players.length; i++) {
    const player = state.players[i];
    const startingHandSize =
      typeof player.character.advantage.starting_hand_size === 'number'
        ? player.character.advantage.starting_hand_size
        : data.config.starting_hand_size;
    drawCards(state, player, startingHandSize, rng, logger, 'setup');
    logger.log(
      0,
      data.meta.ages[0] ?? 25,
      'setup',
      player,
      'Preparación',
      `${player.label}: ${player.character.name} | Sueño: ${player.dream.name}${draftNotes[i]} | Recursos: ${formatResources(player.resources)} | Mano inicial: ${player.hand.map((c) => c.displayName).join(', ')}.`,
    );
  }

  logger.log(
    0,
    data.meta.ages[0] ?? 25,
    'setup',
    null,
    'Escaparate inicial',
    `Hitos visibles en Mercado: ${state.hitosMarket.map((h) => h.name).join(' | ')}.`,
  );

  return state;
}

function createEmptyRoundFlags() {
  return {
    criptobroUsedThisRound: false,
    amigoRataUsedThisRound: false,
    influencerBonusUsedThisRound: false,
    fiesteraBonusUsedThisRound: false,
    huertoUsedThisRound: false,
    vecinoPaquetesUsedThisRound: false,
    ignoresCurrentEvent: false,
  };
}

function createEmptyTurnFlags() {
  return {
    rerollUsedThisTurn: false,
    movementModUsedThisTurn: false,
    amigosSanosUsedThisTurn: false,
    robotAspiradorUsedThisTurn: false,
    certificadoDigitalUsedThisTurn: false,
    teletrabajoUsedThisTurn: false,
  };
}

/**
 * Habilidad activa de El Criptobro (1 vez por ronda): arriesgar 1 D y tirar 1d6.
 */
function maybeUseCriptobroGamble(
  state: GameState,
  player: PlayerState,
  rng: SeededRNG,
  logger: AuditLogger,
): void {
  if (
    player.character.advantage.code !== 'gamble_1d6_once_per_round' ||
    player.roundFlags.criptobroUsedThisRound ||
    player.resources.D < 1
  ) {
    return;
  }

  // EV = +1/3 D por tirada: lo usa si tiene al menos 1 D (salvo que en Ronda 8 necesite exactamente su D para un requisito)
  const obj = player.dream.objective;
  if (
    state.round === state.data.meta.rounds &&
    obj.code === 'min_resources' &&
    obj.req?.D &&
    player.resources.D === obj.req.D
  ) {
    return;
  }

  player.roundFlags.criptobroUsedThisRound = true;
  const before = cloneResources(player.resources);
  loseResource(player, 'D', 1);

  const roll = roll1d6WithReroll(
    state,
    player,
    rng,
    logger,
    'turn_cards',
    'El Criptobro',
    (r) => r <= 2,
  );

  const adv = player.character.advantage;
  let payout = 0;
  if (roll <= 2) payout = Number(adv['1-2'] ?? 0);
  else if (roll <= 4) payout = Number(adv['3-4'] ?? 1);
  else payout = Number(adv['5-6'] ?? 3);

  if (payout > 0) {
    gainResource(state, player, 'D', payout, { chooseOverflow: chooseOverflowResources });
  }

  logger.log(
    state.round,
    state.currentAge,
    'turn_cards',
    player,
    'Ventaja (El Criptobro)',
    `${player.label} arriesga 1 D, saca ${roll} en 1d6 y recibe ${payout} D (neto ${payout - 1 >= 0 ? '+' : ''}${payout - 1} D).`,
    logger.snapshotSingle(player, before),
  );
}

/**
 * Hito Huerto urbano (1 vez por ronda, solo si SF < 10, SIN desborde): descartar 1 carta por +1 SF.
 */
function maybeUseHuertoUrbano(
  state: GameState,
  player: PlayerState,
  logger: AuditLogger,
  phase: 'turn_cards' | 'turn_end',
): void {
  if (
    !hasHitoPassive(player, 'discard_1_for_1_SF_if_lt_10') ||
    player.roundFlags.huertoUsedThisRound ||
    player.resources.SF >= state.data.config.sf_cap ||
    isSfHealingBlocked(state, player) ||
    player.hand.length === 0
  ) {
    return;
  }

  const w = getResourceWeights(state, player);
  const handLimit = getHandLimit(state, player);
  const overLimit = player.hand.length > handLimit;
  const sfThresh = state.data.config.sf_retirement_threshold;
  const needsSf =
    player.resources.SF < sfThresh + 1 ||
    player.dream.objective.code === 'exact_SF' ||
    (player.dream.objective.code === 'min_SF' &&
      player.resources.SF < (player.dream.objective.value ?? 9)) ||
    (player.dream.multipliers.SF ?? 1) >= 2 ||
    (player.dream.objective.code === 'min_SF_8_and_min_1_hito' && player.resources.SF < 9);

  if (!overLimit && !needsSf && w.SF < 1.4) return;

  player.roundFlags.huertoUsedThisRound = true;
  const worst = sortCardsByRetentionValue(state, player, player.hand)[0];
  discardCardFromHand(state, player, worst.uid);
  recordCardStat(state, worst.defId, 'discardedOther');

  const before = cloneResources(player.resources);
  gainResource(state, player, 'SF', 1, {
    allowSfOverflow: false, // Excepción explícita de reglas_v1.md
  });

  logger.log(
    state.round,
    state.currentAge,
    phase,
    player,
    'Hito (Huerto urbano)',
    `${player.label} descarta "${worst.displayName}" para recuperar +1 SF (sin desborde).`,
    logger.snapshotSingle(player, before),
  );
}

/**
 * Ejecuta una partida completa determinista de Perfect Life.
 */
export function simulateGame(data: GameData, options: SimulateGameOptions): GameResult {
  const rng = new SeededRNG(options.seed);
  const logger = new AuditLogger(Boolean(options.enableLogs));
  const state = createInitialGameState(data, options, rng, logger);

  const reactionCtx: ReactionContext = {
    state,
    logger,
    chooseOverflow: chooseOverflowResources,
    chooseShieldForThreat,
    choosePrimoLejano,
  };

  const totalRounds = data.meta.rounds;
  const rotateMin = data.config.rotate_starting_player_min_players;
  const shouldRotateStart =
    typeof rotateMin === 'number' && options.playerCount >= rotateMin;

  for (let round = 1; round <= totalRounds; round++) {
    state.round = round;
    state.currentAge = data.meta.ages[round - 1] ?? 25 + (round - 1) * 5;
    const startSeatOffset = shouldRotateStart ? (round - 1) % state.players.length : 0;

    for (const p of state.players) {
      p.roundFlags = createEmptyRoundFlags();
    }

    if (shouldRotateStart) {
      const starter = state.players[startSeatOffset];
      logger.log(
        state.round,
        state.currentAge,
        'system',
        starter,
        'Rotación de jugador inicial',
        `Ronda ${round}: inicia ${starter.label} (${starter.character.name}).`,
      );
    }

    // FASE 1: Fase del Sistema
    resolveSystemPhase(state, rng, logger, reactionCtx, startSeatOffset);

    // FASE 2: Turno Individual (en sentido horario desde el jugador inicial de esta ronda)
    const nPlayers = state.players.length;
    for (let step = 0; step < nPlayers; step++) {
      const player = state.players[(startSeatOffset + step) % nPlayers];
      player.turnFlags = createEmptyTurnFlags();

      // Habilidad activa previa al movimiento si conviene (El Criptobro)
      maybeUseCriptobroGamble(state, player, rng, logger);

      // 2.1 Movimiento, Mercado de Hitos y Casilla
      resolveMovementAndBoard(state, player, rng, logger);

      // 2.2 Fase de Cartas
      resolveCardPhase(state, player, rng, logger, reactionCtx);

      // 2.3 Robo de fin de turno y comprobación de Límite de Mano (SOLO al final del turno propio)
      const isPerroflautaLowD =
        player.character.advantage.code === 'draw_2_if_low_D' &&
        player.resources.D <= Number(player.character.advantage.max_D ?? 1);
      const drawAmt = isPerroflautaLowD ? 2 : 1;
      const drawn = drawCards(state, player, drawAmt, rng, logger, 'turn_end');

      // Oportunidad de usar Huerto urbano antes de descartar exceso de mano
      maybeUseHuertoUrbano(state, player, logger, 'turn_end');

      const handLimit = getHandLimit(state, player);
      const discardedNames: string[] = [];
      while (player.hand.length > handLimit) {
        const worst = sortCardsByRetentionValue(state, player, player.hand)[0];
        discardCardFromHand(state, player, worst.uid);
        recordCardStat(state, worst.defId, 'discardedHandLimit');
        discardedNames.push(worst.displayName);
      }

      logger.log(
        state.round,
        state.currentAge,
        'turn_end',
        player,
        'Fin de turno',
        `${player.label} roba ${drawn} carta(s)${isPerroflautaLowD ? ' (La Perroflauta D<=1)' : ''}. Mano: ${player.hand.length}/${handLimit}.${discardedNames.length > 0 ? ` Descarta por límite: ${discardedNames.join(', ')}.` : ''} Estado: ${formatResources(player.resources)}.`,
      );
    }
  }

  // Puntuación Final (Sección 9 en orden estricto)
  const scores = computeFinalScoring(state, rng, logger);
  const winner = scores[0];
  if (state.metrics.deepTelemetry) {
    state.metrics.deepTelemetry.hitosOwnedByPlayer = state.players.map((p) =>
      p.hitos.map((h) => h.id),
    );
  }

  return {
    seed: options.seed,
    playerCount: options.playerCount,
    winnerId: winner.playerId,
    winnerLabel: winner.playerLabel,
    scores,
    metrics: state.metrics,
    logs: logger.entries,
  };
}
