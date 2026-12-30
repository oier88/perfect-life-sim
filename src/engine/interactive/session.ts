import type {
  BoardSpaceDef,
  CardInstance,
  GameData,
  GameState,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerScoreBreakdown,
  PlayerState,
  ResourceChangeSnapshot,
  ResourceKey,
  SystemEventDef,
} from '../types';
import { SeededRNG } from '../prng';
import { AuditLogger, cloneResources, formatResources } from '../logger';
import {
  applyResourceDelta,
  canAfford,
  canBuyMoreHitos,
  canUseAmigoRata,
  discardCardFromHand,
  drawCards,
  filterValidPaymentOptions,
  gainResource,
  getEventImmunitySources,
  getHandLimit,
  getHitoPassiveValue,
  getMaxHitosPerPlayer,
  hasHitoPassive,
  isImmuneToEventResourceLoss,
  isInflationActiveForPlayer,
  isSfHealingBlocked,
  loseResource,
  NORMAL_RESOURCES,
  payCost,
  recordCardStat,
} from '../resources';
import {
  chooseBestAttackTarget,
  chooseBestDraftDream,
  chooseBoardExchangeOrPlanB,
  chooseCardPhaseAction,
  chooseOverflowResources,
  choosePactAssignment,
  choosePaymentOption,
  choosePrimoLejano,
  chooseShieldForThreat,
  computeEffectiveHitoCost,
  doesPartnerAcceptPact,
  estimateBoardSpaceValue,
  evaluateHitoValue,
  getResourceWeights,
  getTileGainResource,
  isHitoBannedForPlayer,
  lookupDiceRange,
  sortCardsByRetentionValue,
} from '../bot';
import type { PactProposalPlan } from '../bot';
import {
  getLegalShieldsForEvent,
  getLegalShieldsForPerreria,
} from '../reactions';
import { buildMainDeck, getEligibleSecretDreams } from '../simulator';
import { compareScoreBreakdowns, evaluatePlayerScore, optimizePensionReallocation } from '../scoring';
import {
  canUseCriptobroNow,
  canUseHuertoNow,
  formatDiceTableFromOutcomes,
  getLegalHitoPaymentOptions,
  getLegalPunaladaOptions,
  getPactProposalDiagnostics,
  RESOURCE_LABELS,
} from './helpers';
import type {
  BoardModOption,
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
  GameSpeed,
  InteractiveGameConfig,
  InteractiveSessionSnapshot,
  LastDiceRollDisplay,
  MarketBuyOption,
  ReboundChainStep,
  SpotlightAction,
  SpotlightDelta,
} from './types';
import { SPEED_DELAY_MS } from './types';

export class SessionAbortedError extends Error {
  constructor() {
    super('Interactive game session aborted');
    this.name = 'SessionAbortedError';
  }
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

function comboPlayPriority(card: CardInstance): number {
  if (card.def.effect_code === 'gain') return 1;
  if (card.def.effect_code === 'parasite_pact' || card.def.effect_code === 'parasite_matrimonio') return 2;
  if (card.def.effect_code === 'dice_1d6') return 3;
  if (card.def.effect_code === 'remote_market_buy_or_1_D') return 5;
  if (card.def.effect_code === 'discard_1_for_2_D_else_1_D') return 6;
  return 4;
}

/**
 * Controlador de sesión interactiva (1 humano + 1..5 bots) que reutiliza exactamente
 * las reglas y primitivas del motor de Perfect Life, pausando la ejecución únicamente
 * cuando el jugador humano debe tomar una decisión (incluyendo reacciones fuera de turno).
 */
export class InteractiveGameSession {
  readonly data: GameData;
  readonly config: InteractiveGameConfig;
  readonly rng: SeededRNG;
  readonly logger: AuditLogger;
  readonly humanPlayerId: number;
  readonly humanPlayerIds: Set<number>;
  private controller: DecisionController;
  private onUpdate: (snapshot: InteractiveSessionSnapshot) => void;

  state!: GameState;
  phase: 'draft' | 'playing' | 'finished' = 'draft';
  activePlayerId: number | null = null;
  statusBanner = 'Preparando partida...';
  waitingForPlayerLabel: string | null = null;
  pendingDecision: DecisionRequest | null = null;
  lastRoll: LastDiceRollDisplay | null = null;
  spotlight: SpotlightAction | null = null;
  waitingForStep = false;
  finalScores: PlayerScoreBreakdown[] | null = null;
  speed: GameSpeed;
  private aborted = false;
  private stepResolver: (() => void) | null = null;
  private pendingDecisionOverride: ((value: unknown) => void) | null = null;

  constructor(
    data: GameData,
    config: InteractiveGameConfig,
    controller: DecisionController,
    onUpdate: (snapshot: InteractiveSessionSnapshot) => void,
  ) {
    this.data = data;
    this.config = config;
    if (config.humanConfigs && config.humanConfigs.length > 0) {
      this.humanPlayerIds = new Set(config.humanConfigs.map((h) => h.seatId));
      this.humanPlayerId = config.humanPlayerId ?? config.humanConfigs[0].seatId;
    } else {
      this.humanPlayerId = config.humanPlayerId ?? 0;
      this.humanPlayerIds = new Set([this.humanPlayerId]);
    }
    this.speed = config.speed;
    this.rng = new SeededRNG(config.seed);
    this.logger = new AuditLogger(true);
    this.controller = controller;
    this.onUpdate = onUpdate;
  }

  setSpeed(speed: GameSpeed): void {
    this.speed = speed;
    if (speed !== 'step' && this.stepResolver) {
      const fn = this.stepResolver;
      this.stepResolver = null;
      this.waitingForStep = false;
      fn();
    }
    this.emit();
  }

  advanceStep(): void {
    if (!this.stepResolver) return;
    const fn = this.stepResolver;
    this.stepResolver = null;
    this.waitingForStep = false;
    fn();
  }

  abort(): void {
    this.aborted = true;
    if (this.stepResolver) {
      const fn = this.stepResolver;
      this.stepResolver = null;
      this.waitingForStep = false;
      fn();
    }
    if (this.pendingDecisionOverride) {
      const fn = this.pendingDecisionOverride;
      this.pendingDecisionOverride = null;
      fn(undefined);
    }
  }

  /**
   * Emergency handover: converts a human seat to Bot AI.
   * If that seat currently has an open pendingDecision, resolves it immediately via bot fallback.
   */
  convertHumanToBot(playerId: number): void {
    if (!this.humanPlayerIds.has(playerId)) return;
    this.humanPlayerIds.delete(playerId);
    const p = this.state?.players.find((pl) => pl.id === playerId);
    if (p) {
      if (!p.label.includes('(Bot)')) {
        p.label = `${p.label} (Bot)`;
      }
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        p,
        'Control cedido a Bot',
        `${p.label} pasa a ser controlado por la IA.`,
      );
    }
    if (this.pendingDecision && this.pendingDecision.player.id === playerId && this.pendingDecisionOverride) {
      const fallback = this.resolveDecisionAsBot(this.pendingDecision);
      const resolver = this.pendingDecisionOverride;
      this.pendingDecisionOverride = null;
      resolver(fallback);
    }
    this.emit();
  }

  getSnapshot(): InteractiveSessionSnapshot {
    return {
      phase: this.phase,
      state: this.state,
      humanPlayerId: this.humanPlayerId,
      humanPlayerIds: Array.from(this.humanPlayerIds),
      activePlayerId: this.activePlayerId,
      statusBanner: this.statusBanner,
      waitingForPlayerLabel: this.waitingForPlayerLabel,
      pendingDecision: this.pendingDecision,
      lastRoll: this.lastRoll,
      spotlight: this.spotlight,
      waitingForStep: this.waitingForStep,
      finalScores: this.finalScores,
      logs: this.logger.entries,
    };
  }

  private emit(): void {
    if (this.aborted) return;
    this.onUpdate(this.getSnapshot());
  }

  private checkAborted(): void {
    if (this.aborted) throw new SessionAbortedError();
  }

  private extractDeltas(snapshots?: ResourceChangeSnapshot[]): SpotlightDelta[] {
    if (!snapshots || snapshots.length === 0) return [];
    const out: SpotlightDelta[] = [];
    for (const s of snapshots) {
      for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
        const diff = s.after[k] - s.before[k];
        if (diff !== 0) {
          out.push({ playerLabel: s.playerLabel, key: k, diff });
        }
      }
    }
    return out;
  }

  private setSpotlight(params: {
    actor: PlayerState | null;
    headline: string;
    detail: string;
    cards?: CardInstance[];
    targetLabel?: string;
    snapshots?: ResourceChangeSnapshot[];
    phase: string;
  }): void {
    this.spotlight = {
      actorId: params.actor ? params.actor.id : null,
      actorLabel: params.actor ? `${params.actor.label} (${params.actor.character.name})` : 'Sistema',
      headline: params.headline,
      detail: params.detail,
      cards: params.cards,
      targetLabel: params.targetLabel,
      deltas: this.extractDeltas(params.snapshots),
      phase: params.phase,
      timestamp: Date.now(),
    };
    this.emit();
  }

  private async pauseBot(multiplier = 1): Promise<void> {
    this.checkAborted();
    if (this.speed === 'instant') return;
    if (this.speed === 'step') {
      this.waitingForStep = true;
      this.emit();
      await new Promise<void>((resolve) => {
        this.stepResolver = resolve;
      });
      this.waitingForStep = false;
      this.checkAborted();
      this.emit();
      return;
    }
    const ms = Math.round(SPEED_DELAY_MS[this.speed] * multiplier);
    if (ms <= 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
    this.checkAborted();
  }

  private isHuman(player: PlayerState): boolean {
    return this.humanPlayerIds.has(player.id);
  }

  private async askHuman<K extends DecisionRequest['kind']>(
    req: Extract<DecisionRequest, { kind: K }>,
  ): Promise<DecisionResponseMap[K]> {
    this.checkAborted();
    if (!this.humanPlayerIds.has(req.player.id)) {
      return this.resolveDecisionAsBot(req) as DecisionResponseMap[K];
    }
    this.pendingDecision = req;
    this.waitingForPlayerLabel = req.player.label;
    this.emit();

    const answer = await new Promise<DecisionResponseMap[K]>((resolve, reject) => {
      let settled = false;
      this.pendingDecisionOverride = (val: unknown) => {
        if (settled) return;
        settled = true;
        this.pendingDecisionOverride = null;
        if (this.aborted) {
          reject(new SessionAbortedError());
        } else {
          resolve(val as DecisionResponseMap[K]);
        }
      };
      this.controller
        .request(req)
        .then((res) => {
          if (settled) return;
          settled = true;
          this.pendingDecisionOverride = null;
          resolve(res);
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          this.pendingDecisionOverride = null;
          reject(err);
        });
    });

    this.checkAborted();
    this.pendingDecision = null;
    this.waitingForPlayerLabel = null;
    this.emit();
    return answer;
  }

  private resolveDecisionAsBot(req: DecisionRequest): unknown {
    switch (req.kind) {
      case 'draft_dream':
        return chooseBestDraftDream(req.player.character, req.candidates, this.state.players.length, this.data).id;
      case 'event_shield':
        return null;
      case 'event_payment':
        return { optionIndex: 0, useRata: false };
      case 'event_crisis_card':
        return req.cards[0]?.uid ?? '';
      case 'optional_criptobro':
        return false;
      case 'strike_movement':
        return '1d6';
      case 'roll_dice':
        return true;
      case 'reroll_die':
        return null;
      case 'movement_mod':
        return 0;
      case 'market_buy':
        return null;
      case 'board_exchange':
        if (req.planBMode === 'tile_resource') {
          return req.tileResource === 'SF' && req.sfHealingBlocked
            ? { mode: 'plan_b_draw' }
            : { mode: 'plan_b_resource', resource: req.tileResource };
        }
        return { mode: 'plan_b_draw' };
      case 'board_hacienda':
        return req.hasMoney ? 'pay_D' : 'pay_SM';
      case 'board_crisis40':
        return { mode: 'draw' };
      case 'board_loteria':
        return 'skip';
      case 'card_phase':
        return { kind: 'pass' };
      case 'choose_target':
        return req.candidates[0]?.id ?? 0;
      case 'propose_pact':
        return null;
      case 'respond_pact':
        return false;
      case 'punalada_choice':
        return { mode: 'cancel' };
      case 'vinted_choice':
        return null;
      case 'gimbros_choice':
        return { partnerId: req.rivals[0]?.id ?? 0, bonus: 'SF' };
      case 'perreria_shield':
        return null;
      case 'primo_lejano':
        return false;
      case 'overflow_resource':
        return chooseOverflowResources(this.state, req.player, req.amount);
      case 'turn_end_discard': {
        const sorted = sortCardsByRetentionValue(this.state, req.player, req.player.hand);
        return { kind: 'discard', cardUids: sorted.slice(0, req.mustDiscard).map((c) => c.uid) };
      }
      case 'pension_reallocate':
        return optimizePensionReallocation(this.state, req.player, req.maxMoves).bestResources;
      case 'round_summary':
      case 'dice_outcome':
      case 'attack_impact':
      case 'notice':
        return true;
    }
  }

  /**
   * Inicia y ejecuta la partida completa de principio a fin (Draft -> 8 Rondas -> Puntuación Final).
   */
  async run(): Promise<PlayerScoreBreakdown[]> {
    await this.setupAndDraft();
    this.phase = 'playing';
    this.emit();

    const totalRounds = this.data.meta.rounds;
    const rotateMin = this.data.config.rotate_starting_player_min_players;
    const shouldRotateStart =
      typeof rotateMin === 'number' && this.config.playerCount >= rotateMin;

    for (let round = 1; round <= totalRounds; round++) {
      this.checkAborted();
      this.state.round = round;
      this.state.currentAge = this.data.meta.ages[round - 1] ?? 25 + (round - 1) * 5;
      const startSeatOffset = shouldRotateStart ? (round - 1) % this.state.players.length : 0;

      for (const p of this.state.players) {
        p.roundFlags = createEmptyRoundFlags();
      }

      if (shouldRotateStart) {
        const starter = this.state.players[startSeatOffset];
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'system',
          starter,
          'Rotación de jugador inicial',
          `Ronda ${round}: inicia ${starter.label} (${starter.character.name}).`,
        );
      }

      this.activePlayerId = null;
      this.statusBanner = `Ronda ${round} (${this.state.currentAge} años) — Fase del Sistema`;
      this.emit();
      await this.resolveSystemPhaseInteractive(startSeatOffset);

      const nPlayers = this.state.players.length;
      for (let step = 0; step < nPlayers; step++) {
        this.checkAborted();
        const player = this.state.players[(startSeatOffset + step) % nPlayers];
        player.turnFlags = createEmptyTurnFlags();
        this.activePlayerId = player.id;
        this.statusBanner = this.isHuman(player)
          ? `Ronda ${round} (${this.state.currentAge} años) — Tu turno (${player.character.name})`
          : `Ronda ${round} (${this.state.currentAge} años) — Turno de ${player.label} (${player.character.name})`;
        this.emit();

        // Habilidad opcional previa al movimiento (El Criptobro)
        await this.maybeUseCriptobroInteractive(player);

        // 2.1 Movimiento, Mercado y Casilla
        await this.resolveMovementAndBoardInteractive(player);

        // 2.2 Fase de Cartas
        await this.resolveCardPhaseInteractive(player);

        // 2.3 Fin de turno: robo y límite de mano
        await this.resolveTurnEndInteractive(player);

        if (!this.isHuman(player)) {
          await this.pauseBot(0.7);
        }
      }
    }

    // Puntuación Final (65 años)
    this.activePlayerId = null;
    this.statusBanner = 'Jubilación (65 años) — Puntuación Final';
    this.emit();

    const scores = await this.computeFinalScoringInteractive();
    this.finalScores = scores;
    this.phase = 'finished';
    this.statusBanner = `Partida finalizada — Ganador: ${scores[0].playerLabel} (${scores[0].totalScore} pts)`;
    this.emit();
    return scores;
  }

  private async setupAndDraft(): Promise<void> {
    const { playerCount, seed, humanCharacterId, humanConfigs } = this.config;
    const allChars = [...this.data.characters];
    const assignedChars = new Array<GameData['characters'][number]>(playerCount);
    const humanConfigMap = new Map<number, { name: string; characterId?: string }>();

    if (humanConfigs && humanConfigs.length > 0) {
      for (const hc of humanConfigs) {
        if (hc.seatId >= 0 && hc.seatId < playerCount) {
          humanConfigMap.set(hc.seatId, { name: hc.name, characterId: hc.characterId });
          if (hc.characterId) {
            const chosen = allChars.find((c) => c.id === hc.characterId);
            if (chosen) {
              assignedChars[hc.seatId] = chosen;
              const idx = allChars.findIndex((c) => c.id === chosen.id);
              allChars.splice(idx, 1);
            }
          }
        }
      }
    } else if (humanCharacterId) {
      const chosen = allChars.find((c) => c.id === humanCharacterId);
      if (chosen) {
        assignedChars[this.humanPlayerId] = chosen;
        const idx = allChars.findIndex((c) => c.id === chosen.id);
        allChars.splice(idx, 1);
      }
    }

    const shuffledChars = this.rng.shuffle(allChars);
    let poolIdx = 0;
    for (let i = 0; i < playerCount; i++) {
      if (!assignedChars[i]) {
        assignedChars[i] = shuffledChars[poolIdx++];
      }
    }

    const eligibleDreams = getEligibleSecretDreams(this.data, playerCount);
    const dreamPool = this.rng.shuffle([...eligibleDreams]);
    const draftDraw = Math.max(1, this.data.config.dream_draft_draw ?? 2);

    const players: PlayerState[] = [];
    for (let i = 0; i < playerCount; i++) {
      const character = assignedChars[i];
      const startRes = character.starting_override
        ? cloneResources(character.starting_override)
        : cloneResources(this.data.config.starting_resources);
      const hc = humanConfigMap.get(i);
      const label = hc
        ? hc.name
        : i === this.humanPlayerId
          ? 'Tú (J1)'
          : `Bot ${i + 1}`;
      players.push({
        id: i,
        label,
        character,
        dream: eligibleDreams[0], // Se asigna en el draft inmediatamente debajo
        position: 0,
        resources: startRes,
        hand: [],
        hitos: [],
        roundFlags: createEmptyRoundFlags(),
        turnFlags: createEmptyTurnFlags(),
      });
    }

    const mainDeck = buildMainDeck(this.data, this.rng);
    const hitosDeck = this.rng.shuffle([...this.data.hitos]);
    const hitosMarket = hitosDeck.splice(0, this.data.config.hitos_market_size);
    const eventDeck = this.rng.shuffle([...this.data.system_events]);

    this.state = {
      data: this.data,
      seed,
      round: 1,
      currentAge: this.data.meta.ages[0] ?? 25,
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
      },
      nextPactSeq: 0,
      isEndgame: false,
    };

    // Draft inicial de Sueño Secreto (humanos eligen 1 de 2; bots eligen con heurística)
    this.phase = 'draft';
    this.statusBanner = 'Draft inicial — Selección de Sueño Secreto';
    this.emit();

    for (let i = 0; i < playerCount; i++) {
      const player = this.state.players[i];
      if (draftDraw > 1 && dreamPool.length >= 2) {
        const offered = dreamPool.splice(0, Math.min(draftDraw, dreamPool.length));
        if (this.isHuman(player)) {
          this.statusBanner = `Draft inicial — ${player.label} elige su Sueño Secreto`;
          const chosenId = await this.askHuman({
            kind: 'draft_dream',
            player,
            candidates: offered,
          });
          player.dream = offered.find((d) => d.id === chosenId) ?? offered[0];
        } else {
          player.dream = chooseBestDraftDream(player.character, offered, playerCount, this.data);
        }
      } else {
        player.dream = dreamPool.shift() ?? eligibleDreams[i % eligibleDreams.length];
      }
    }

    // Reparto de mano inicial (respetando starting_hand_size por personaje, p. ej. Coach = 5)
    const isMultiHuman = this.humanPlayerIds.size > 1;
    for (const player of this.state.players) {
      const startingHandSize =
        typeof player.character.advantage.starting_hand_size === 'number'
          ? player.character.advantage.starting_hand_size
          : this.data.config.starting_hand_size;
      drawCards(this.state, player, startingHandSize, this.rng, this.logger, 'setup');
      const dreamLog = !isMultiHuman && this.isHuman(player) ? player.dream.name : '[Secreto]';
      this.logger.log(
        0,
        this.data.meta.ages[0] ?? 25,
        'setup',
        player,
        'Preparación',
        `${player.label}: ${player.character.name} | Sueño: ${dreamLog} | Recursos: ${formatResources(player.resources)} | Mano inicial: ${player.hand.length} cartas.`,
      );
    }

    this.logger.log(
      0,
      this.data.meta.ages[0] ?? 25,
      'setup',
      null,
      'Escaparate inicial',
      `Hitos visibles en Mercado: ${this.state.hitosMarket.map((h) => h.name).join(' | ')}.`,
    );
    this.emit();
  }

  /**
   * Aplica ganancia/delta respetando desborde SF interactivo para el humano.
   */
  private async applyDeltaInteractive(
    player: PlayerState,
    delta: PartialResources,
    options: {
      allowSfOverflow?: boolean;
      ignoreHealingBlock?: boolean;
      source?: 'perreria' | 'event' | 'card' | 'board' | 'other';
      contextLabel?: string;
    } = {},
  ): Promise<{ gained: PartialResources; lost: PartialResources; overflowed: PartialResources }> {
    const sfDelta = delta.SF ?? 0;
    let preChosenOverflow: NormalResourceKey[] | null = null;

    if (
      this.isHuman(player) &&
      sfDelta > 0 &&
      options.allowSfOverflow !== false &&
      (options.ignoreHealingBlock ||
        !isSfHealingBlocked(this.state, player) ||
        player.resources.SF >= this.state.data.config.sf_cap)
    ) {
      const room = Math.max(0, this.state.data.config.sf_cap - player.resources.SF);
      const excess = sfDelta - Math.min(room, sfDelta);
      if (excess > 0) {
        const overflowCount = excess * this.state.data.config.sf_overflow_ratio;
        preChosenOverflow = await this.askHuman({
          kind: 'overflow_resource',
          player,
          amount: overflowCount,
          contextLabel: options.contextLabel ?? 'Desborde de Salud Física (tope 10)',
        });
      }
    }

    return applyResourceDelta(this.state, player, delta, {
      allowSfOverflow: options.allowSfOverflow,
      ignoreHealingBlock: options.ignoreHealingBlock,
      source: options.source,
      chooseOverflow: preChosenOverflow
        ? () => preChosenOverflow!
        : chooseOverflowResources,
    });
  }

  private async gainResourceInteractive(
    player: PlayerState,
    key: ResourceKey,
    amount: number,
    contextLabel?: string,
    allowSfOverflow = true,
  ): Promise<{ actualGained: PartialResources; overflowed: PartialResources }> {
    let preChosenOverflow: NormalResourceKey[] | null = null;
    if (
      this.isHuman(player) &&
      key === 'SF' &&
      amount > 0 &&
      allowSfOverflow &&
      (!isSfHealingBlocked(this.state, player) ||
        player.resources.SF >= this.state.data.config.sf_cap)
    ) {
      const room = Math.max(0, this.state.data.config.sf_cap - player.resources.SF);
      const excess = amount - Math.min(room, amount);
      if (excess > 0) {
        const overflowCount = excess * this.state.data.config.sf_overflow_ratio;
        preChosenOverflow = await this.askHuman({
          kind: 'overflow_resource',
          player,
          amount: overflowCount,
          contextLabel: contextLabel ?? 'Desborde de Salud Física (tope 10)',
        });
      }
    }
    return gainResource(this.state, player, key, amount, {
      allowSfOverflow,
      chooseOverflow: preChosenOverflow ? () => preChosenOverflow! : chooseOverflowResources,
    });
  }

  private async roll1d6Interactive(
    player: PlayerState,
    phase: 'turn_board' | 'turn_cards',
    contextLabel: string,
    isBadRollBot: (r: number) => boolean,
    diceTable?: string[],
    sourceTitle?: string,
  ): Promise<number> {
    if (this.isHuman(player)) {
      await this.askHuman({
        kind: 'roll_dice',
        player,
        diceCount: 1,
        contextLabel,
        sourceTitle: sourceTitle ?? contextLabel,
        diceTable,
      });
    }
    let roll = this.rng.rollDie(6);
    this.lastRoll = {
      playerId: player.id,
      dice: [roll],
      total: roll,
      label: contextLabel,
      timestamp: Date.now(),
    };
    this.emit();

    if (hasHitoPassive(player, 'reroll_1_die_per_turn') && !player.turnFlags.rerollUsedThisTurn) {
      let wantReroll = false;
      if (this.isHuman(player)) {
        const chosenIdx = await this.askHuman({
          kind: 'reroll_die',
          player,
          dice: [roll],
          contextLabel,
          isMovement: false,
        });
        wantReroll = chosenIdx !== null;
      } else {
        wantReroll = isBadRollBot(roll);
      }
      if (wantReroll) {
        player.turnFlags.rerollUsedThisTurn = true;
        const second = this.rng.rollDie(6);
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          phase,
          player,
          'Hacer la 13-14 (Repetición)',
          `${player.label} repite el dado de ${contextLabel}: ${roll} -> ${second}.`,
        );
        roll = second;
        this.lastRoll = {
          playerId: player.id,
          dice: [roll],
          total: roll,
          label: `${contextLabel} (Repetido)`,
          timestamp: Date.now(),
        };
        this.emit();
      }
    }

    return roll;
  }

  // ==================== FASE 1: SISTEMA ====================

  private async resolveSystemPhaseInteractive(startSeatOffset: number): Promise<void> {
    const n = this.state.players.length;
    const orderedPlayers: PlayerState[] = [];
    for (let i = 0; i < n; i++) {
      orderedPlayers.push(this.state.players[(startSeatOffset + i) % n]);
    }

    // 1. Envejecimiento
    if (this.state.data.config.aging_rounds.includes(this.state.round)) {
      for (const player of orderedPlayers) {
        const before = cloneResources(player.resources);
        if (player.character.advantage.code === 'aging_save_1d6') {
          const successOn = (player.character.advantage.success_on as number[]) ?? [5, 6];
          const roll = this.rng.rollDie(6);
          if (successOn.includes(roll)) {
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              'Envejecimiento (El Montañero)',
              `${player.label} cumple ${this.state.currentAge} años, saca ${roll} en 1d6 e ignora -1 SF.`,
            );
          } else {
            loseResource(player, 'SF', 1);
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              'Envejecimiento (El Montañero)',
              `${player.label} cumple ${this.state.currentAge} años, saca ${roll} en 1d6 y pierde 1 SF.`,
              this.logger.snapshotSingle(player, before),
            );
          }
        } else {
          loseResource(player, 'SF', 1);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            'Envejecimiento',
            `${player.label} cumple ${this.state.currentAge} años y pierde 1 SF.`,
            this.logger.snapshotSingle(player, before),
          );
        }

        if (hasHitoPassive(player, 'on_aging_round_gain_D')) {
          const opoBefore = cloneResources(player.resources);
          const bonusD = getHitoPassiveValue(player, 'on_aging_round_gain_D', 'value') || 1;
          gainResource(this.state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            'Hito (Aprobar las oposiciones)',
            `${player.label} gana +${bonusD} D al inicio de la ronda de envejecimiento (${this.state.currentAge} años).`,
            this.logger.snapshotSingle(player, opoBefore),
          );
        }
      }
      this.emit();
    }

    // Debilidad de El Tradicional en Ronda 5 (45 años)
    if (this.state.round === 5) {
      for (const player of this.state.players) {
        if (player.character.weakness.code === 'no_hogar_at_round_5') {
          const hasHogar = player.hitos.some((h) => h.tags.includes('hogar'));
          if (!hasHogar) {
            const before = cloneResources(player.resources);
            const lossMap = (player.character.weakness.loss as PartialResources) ?? { SM: 2 };
            for (const [k, v] of Object.entries(lossMap)) {
              if (v) loseResource(player, k as ResourceKey, v);
            }
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              'Debilidad (El Tradicional)',
              `${player.label} llega a los 45 años sin ningún Hito Hogar y pierde 2 SM.`,
              this.logger.snapshotSingle(player, before),
            );
          }
        }
      }
    }

    // 2. Evento del Sistema (Rondas 2..8)
    this.state.activeEvent = null;
    if (
      this.state.round >= this.state.data.config.event_start_round &&
      this.state.eventDeck.length > 0
    ) {
      const event = this.state.eventDeck.pop()!;
      this.state.activeEvent = event;
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        'Evento del Sistema',
        `Se revela "${event.name}" [${event.icon}] (${event.negative ? 'Negativo' : 'Positivo/Mixto'}).`,
      );
      this.emit();
      await this.pauseBot(0.7);

      // Debilidad de El Criptobro en Evento de Economía negativo
      if (event.icon === 'economia' && event.negative) {
        for (const player of this.state.players) {
          if (player.character.weakness.code === 'extra_loss_economy_negative_event') {
            const before = cloneResources(player.resources);
            const lossD = Number(
              (player.character.weakness.loss as PartialResources | undefined)?.D ?? 1,
            );
            loseResource(player, 'D', lossD);
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              'Debilidad (El Criptobro)',
              `${player.label} pierde ${lossD} D adicional por Evento de Economía negativo.`,
              this.logger.snapshotSingle(player, before),
            );
          }
        }
      }

      // Reacciones Fase 1 (Escudos y Abogado Plan B)
      if (event.negative) {
        for (const player of orderedPlayers) {
          if (
            event.effect_code === 'money_costs_plus_1_round' &&
            hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
          ) {
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              `Inmunidad (${event.name})`,
              `${player.label} inmune a Inflación galopante por [Hipoteca a tipo fijo].`,
            );
            continue;
          }
          if (this.isPassivelyImmuneToEntireEvent(player, event)) continue;
          await this.offerEventShieldInteractive(player, event);
        }
      }

      await this.resolveSystemEventEffectInteractive(event);
      this.emit();
    }

    // 3. Cobro de Pactos activos
    const reformaExtra =
      this.state.activeEvent?.effect_code === 'block_new_pacts_and_pact_income_plus_1' ? 1 : 0;

    for (const pact of this.state.pacts) {
      const baseIncome = pact.level === 2 ? pact.lvl2 : pact.lvl1;
      const totalIncome = baseIncome + reformaExtra;

      for (const memberId of pact.members) {
        const player = this.state.players.find((p) => p.id === memberId);
        if (!player) continue;

        if (pact.blockedNextRound.includes(memberId)) {
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            'Cobro de Pacto bloqueado (Metemierda)',
            `${player.label} no cobra la renta de "${pact.name}" esta ronda por efecto de Metemierda.`,
          );
          continue;
        }

        const before = cloneResources(player.resources);
        gainResource(this.state, player, pact.incomeResource, totalIncome, {
          chooseOverflow: chooseOverflowResources,
        });
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'system',
          player,
          'Cobro de Pacto',
          `${player.label} cobra +${totalIncome} ${pact.incomeResource} de "${pact.name}" (Nivel ${pact.level}${pact.members.length === 1 ? ', en solitario' : ''}${reformaExtra ? ', +1 Reforma legal' : ''}).`,
          this.logger.snapshotSingle(player, before),
        );
      }

      pact.blockedNextRound = [];
    }
    this.emit();

    // 4. Resumen visual de Inicio de Ronda y Evento del Sistema (Rondas 2..8) para jugadores humanos
    if (this.state.round >= 2) {
      const roundSystemLogs = this.logger.entries.filter(
        (e) => e.round === this.state.round && e.phase === 'system',
      );
      const isAgingRound = this.state.data.config.aging_rounds.includes(this.state.round);
      const agingLines = roundSystemLogs
        .filter(
          (e) =>
            e.action.startsWith('Envejecimiento') ||
            e.action.startsWith('Hito (Aprobar') ||
            e.action.startsWith('Debilidad (El Tradicional)'),
        )
        .map((e) => e.detail);
      const pactIncomeLines = roundSystemLogs
        .filter((e) => e.action.startsWith('Cobro de Pacto'))
        .map((e) => e.detail);

      for (const p of orderedPlayers) {
        if (!this.isHuman(p)) continue;
        const immunitySources = this.state.activeEvent
          ? this.getDetailedEventImmunitySources(p, this.state.activeEvent)
          : [];
        await this.askHuman({
          kind: 'round_summary',
          player: p,
          round: this.state.round,
          age: this.state.currentAge,
          isAgingRound,
          agingLines,
          event: this.state.activeEvent,
          immunitySources,
          pactIncomeLines,
        });
      }
    }
  }

  private getDetailedEventImmunitySources(player: PlayerState, event: SystemEventDef): string[] {
    const sources = new Set<string>();
    if (player.roundFlags.ignoresCurrentEvent) {
      sources.add('Escudo / Abogado picapleitos jugado esta ronda');
    }
    if (event.icon === 'vivienda' && hasHitoPassive(player, 'immune_vivienda_all')) {
      sources.add('Piso en propiedad');
    }
    if (
      event.effect_code === 'money_costs_plus_1_round' &&
      hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
    ) {
      sources.add('Hipoteca a tipo fijo');
    }
    if (
      (event.effect_code === 'block_economy_exchanges_round' ||
        event.effect_code === 'all_lose_TL_unless_immune' ||
        event.effect_code === 'strike_1d6_unless_pay_1_D_or_TL') &&
      player.character.advantage.code === 'immune_event_block_or_TL_loss'
    ) {
      sources.add(player.character.name);
    }
    for (const k of ['D', 'TL', 'SM', 'SF'] as ResourceKey[]) {
      for (const s of getEventImmunitySources(this.state, player, k)) {
        sources.add(s);
      }
    }
    // Filter out irrelevant generic resource immunities if the event is positive or does not touch that resource
    if (!event.negative) {
      return [];
    }
    return Array.from(sources);
  }

  private isPassivelyImmuneToEntireEvent(player: PlayerState, event: SystemEventDef): boolean {
    if (event.icon === 'vivienda' && hasHitoPassive(player, 'immune_vivienda_all')) return true;
    if (
      event.effect_code === 'money_costs_plus_1_round' &&
      hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
    ) {
      return true;
    }
    if (event.effect_code === 'richest_pay_D' && hasHitoPassive(player, 'immune_event_D_loss')) {
      return true;
    }
    if (
      event.effect_code === 'block_economy_exchanges_round' &&
      player.character.advantage.code === 'immune_event_block_or_TL_loss'
    ) {
      return true;
    }
    if (
      event.effect_code === 'all_choose_loss' &&
      event.id === 'burocracia_infernal' &&
      (player.character.advantage.code === 'immune_event_block_or_TL_loss' ||
        hasHitoPassive(player, 'immune_event_TL_loss'))
    ) {
      return true;
    }
    return false;
  }

  private async offerEventShieldInteractive(
    player: PlayerState,
    event: SystemEventDef,
  ): Promise<boolean> {
    if (player.roundFlags.ignoresCurrentEvent) return true;
    const candidates = getLegalShieldsForEvent(player, event);
    if (candidates.length === 0) return false;

    let chosen: CardInstance | null = null;
    if (this.isHuman(player)) {
      const uid = await this.askHuman({
        kind: 'event_shield',
        player,
        event,
        candidates,
      });
      chosen = uid ? candidates.find((c) => c.uid === uid) ?? null : null;
    } else {
      chosen = chooseShieldForThreat(this.state, player, candidates, `Evento: ${event.name}`, false);
    }

    if (!chosen) return false;

    discardCardFromHand(this.state, player, chosen.uid);
    recordCardStat(this.state, chosen.defId, 'played');
    this.state.metrics.shieldsPlayed += 1;
    player.roundFlags.ignoresCurrentEvent = true;

    const before = cloneResources(player.resources);
    const code = chosen.def.effect_code;

    if (code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
      gainResource(this.state, player, 'D', 1, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'reaction',
        player,
        'Abogado Plan B (Fase 1)',
        `${player.label} juega "${chosen.displayName}" al revelarse "${event.name}": ignora el evento toda la ronda y gana +1 D.`,
        this.logger.snapshotSingle(player, before),
      );
      this.emit();
      return true;
    }

    if (code === 'react_cancel_icon_and_gain' && chosen.def.params?.gain) {
      const gainMap = chosen.def.params.gain as PartialResources;
      await this.applyDeltaInteractive(player, gainMap, {
        source: 'card',
        contextLabel: chosen.displayName,
      });
    }

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'reaction',
      player,
      'Escudo contra Evento',
      `${player.label} juega "${chosen.displayName}" y anula el efecto de "${event.name}" sobre sí mismo.`,
      this.logger.snapshotSingle(player, before),
    );
    this.emit();
    return true;
  }

  private async resolveSystemEventEffectInteractive(event: SystemEventDef): Promise<void> {
    const code = event.effect_code;
    if (
      code === 'money_costs_plus_1_round' ||
      code === 'block_economy_exchanges_round' ||
      code === 'block_SF_healing_round' ||
      code === 'move_1d6_unless_pay_1_D_or_TL' ||
      code === 'block_new_pacts_and_pact_income_plus_1'
    ) {
      return;
    }

    if (code === 'all_gain' || code === 'all_gain_SM_and_block_perrerias') {
      const gain = event.gain ?? {};
      const changes: ResourceChangeSnapshot[] = [];
      for (const player of this.state.players) {
        const before = cloneResources(player.resources);
        await this.applyDeltaInteractive(player, gain, {
          source: 'event',
          contextLabel: event.name,
        });
        changes.push(...this.logger.snapshotSingle(player, before));
      }
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Todos los jugadores reciben la ganancia del evento.`,
        changes,
      );
      return;
    }

    if (code === 'all_gain_D_poorest_2') {
      const minD = Math.min(...this.state.players.map((p) => p.resources.D));
      const changes: ResourceChangeSnapshot[] = [];
      for (const player of this.state.players) {
        const before = cloneResources(player.resources);
        const amt = player.resources.D === minD ? 2 : 1;
        gainResource(this.state, player, 'D', amt, { chooseOverflow: chooseOverflowResources });
        changes.push(...this.logger.snapshotSingle(player, before));
      }
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Todos ganan +1 D (empatados con menos D [${minD}] ganan +2 D).`,
        changes,
      );
      return;
    }

    if (code === 'richest_pay_D') {
      const maxD = Math.max(...this.state.players.map((p) => p.resources.D));
      const amt = event.amount ?? 2;
      const changes: ResourceChangeSnapshot[] = [];
      for (const player of this.state.players) {
        if (player.resources.D !== maxD) continue;
        if (player.roundFlags.ignoresCurrentEvent) continue;
        const imm = getEventImmunitySources(this.state, player, 'D');
        if (imm.length > 0) {
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune por [${imm.join(', ')}].`,
          );
          continue;
        }
        const before = cloneResources(player.resources);
        let toPay = amt;
        if (toPay > 0 && canUseAmigoRata(player)) {
          player.roundFlags.amigoRataUsedThisRound = true;
          toPay = Math.max(0, toPay - 1);
        }
        loseResource(player, 'D', toPay);
        changes.push(...this.logger.snapshotSingle(player, before));
      }
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Quien tiene más Dinero (${maxD} D) paga hasta ${amt} D.`,
        changes,
      );
      return;
    }

    if (code === 'all_lose') {
      const loss = event.loss ?? {};
      const changes: ResourceChangeSnapshot[] = [];
      for (const player of this.state.players) {
        if (player.roundFlags.ignoresCurrentEvent) continue;
        const before = cloneResources(player.resources);
        for (const [k, v] of Object.entries(loss)) {
          if (!v) continue;
          const key = k as ResourceKey;
          const imm = getEventImmunitySources(this.state, player, key);
          if (imm.length > 0) {
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              `Inmunidad (${event.name})`,
              `${player.label} inmune a pérdida de ${key} por [${imm.join(', ')}].`,
            );
            continue;
          }
          let toPay = v;
          if (key === 'D' && toPay > 0 && canUseAmigoRata(player)) {
            player.roundFlags.amigoRataUsedThisRound = true;
            toPay = Math.max(0, toPay - 1);
          }
          loseResource(player, key, toPay);
        }
        changes.push(...this.logger.snapshotSingle(player, before));
      }
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Se aplican pérdidas globales del evento.`,
        changes,
      );
      return;
    }

    if (code === 'all_choose_loss' || code === 'all_pay_or_lose_SF') {
      const rawOptions: PartialResources[] =
        code === 'all_choose_loss'
          ? event.options ?? []
          : [...(event.pay_options ?? [{ D: 1 }, { TL: 1 }]), { SF: event.loss?.SF ?? 1 }];
      const changes: ResourceChangeSnapshot[] = [];

      for (const player of this.state.players) {
        if (player.roundFlags.ignoresCurrentEvent) continue;
        if (event.icon === 'vivienda' && hasHitoPassive(player, 'immune_vivienda_all')) {
          const imm = getEventImmunitySources(this.state, player);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune por [${imm.join(', ')}].`,
          );
          continue;
        }

        if (code === 'all_choose_loss') {
          const freeOption = rawOptions.find((opt) =>
            Object.keys(opt).every((k) =>
              isImmuneToEventResourceLoss(this.state, player, k as ResourceKey),
            ),
          );
          if (freeOption) {
            const resKey = Object.keys(freeOption)[0] as ResourceKey;
            const imm = getEventImmunitySources(this.state, player, resKey);
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              `Inmunidad (${event.name})`,
              `${player.label} inmune por [${imm.join(', ')}].`,
            );
            continue;
          }
        }

        const has1DOption = rawOptions.some((opt) => opt.D === 1 && Object.keys(opt).length === 1);
        const canRata = has1DOption && canUseAmigoRata(player);

        if (!this.isHuman(player) && canRata) {
          player.roundFlags.amigoRataUsedThisRound = true;
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            `El Amigo Rata (${event.name})`,
            `${player.label} ignora el pago de 1 D con El Amigo Rata.`,
          );
          continue;
        }

        const validOptions = filterValidPaymentOptions(player, rawOptions);
        const before = cloneResources(player.resources);

        if (this.isHuman(player)) {
          const resp = await this.askHuman({
            kind: 'event_payment',
            player,
            event,
            options: validOptions,
            canUseRata: canRata,
          });
          if (resp.useRata && canRata) {
            player.roundFlags.amigoRataUsedThisRound = true;
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              `El Amigo Rata (${event.name})`,
              `${player.label} elige pagar 1 D y lo ignora con El Amigo Rata.`,
            );
            continue;
          }
          const chosen = validOptions[resp.optionIndex] ?? validOptions[0];
          for (const [k, v] of Object.entries(chosen)) {
            if (v) loseResource(player, k as ResourceKey, v);
          }
        } else {
          const chosen = choosePaymentOption(this.state, player, rawOptions);
          for (const [k, v] of Object.entries(chosen)) {
            if (v) loseResource(player, k as ResourceKey, v);
          }
        }
        changes.push(...this.logger.snapshotSingle(player, before));
      }

      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Pagos de "${event.name}" resueltos.`,
        changes,
      );
      return;
    }

    if (code === 'all_pay_2_D_then_SM_or_discard_1') {
      const changes: ResourceChangeSnapshot[] = [];
      for (const player of this.state.players) {
        if (player.roundFlags.ignoresCurrentEvent) continue;
        if (hasHitoPassive(player, 'immune_vivienda_all')) {
          const imm = getEventImmunitySources(this.state, player);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune por [${imm.join(', ')}].`,
          );
          continue;
        }
        const before = cloneResources(player.resources);
        const immD = getEventImmunitySources(this.state, player, 'D');
        const immSM = getEventImmunitySources(this.state, player, 'SM');

        let required = 2;
        if (canUseAmigoRata(player) && player.resources.D > 0) {
          player.roundFlags.amigoRataUsedThisRound = true;
          required = 1;
        }

        const available = player.resources.D + player.resources.SM;
        if (available < required) {
          if (player.hand.length > 0) {
            let chosenUid: string;
            if (this.isHuman(player)) {
              chosenUid = await this.askHuman({
                kind: 'event_crisis_card',
                player,
                event,
                reason: 'derrama_discard',
                cards: [...player.hand],
              });
            } else {
              chosenUid = sortCardsByRetentionValue(this.state, player, player.hand)[0].uid;
            }
            const cardObj = player.hand.find((c) => c.uid === chosenUid) ?? player.hand[0];
            discardCardFromHand(this.state, player, cardObj.uid);
            this.logger.log(
              this.state.round,
              this.state.currentAge,
              'system',
              player,
              'Derrama en la comunidad (Descarte)',
              `${player.label} no llega a ${required} fichas entre D y SM: conserva sus fichas y descarta "${cardObj.displayName}".`,
            );
          }
        } else {
          const payD = Math.min(player.resources.D, required);
          const paySM = required - payD;
          if (payD > 0 && immD.length === 0) loseResource(player, 'D', payD);
          if (paySM > 0 && immSM.length === 0) loseResource(player, 'SM', paySM);
          changes.push(...this.logger.snapshotSingle(player, before));
        }
      }
      if (changes.length > 0) {
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'system',
          null,
          `Efecto: ${event.name}`,
          `Pagos de Derrama en la comunidad resueltos.`,
          changes,
        );
      }
      return;
    }

    if (code === 'pass_1_card_left_and_lose_1_SM') {
      const activePlayers = this.state.players.filter((p) => !p.roundFlags.ignoresCurrentEvent);
      const changes: ResourceChangeSnapshot[] = [];

      for (const player of activePlayers) {
        const immSM = getEventImmunitySources(this.state, player, 'SM');
        if (immSM.length > 0) {
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune a pérdida de SM por [${immSM.join(', ')}].`,
          );
          continue;
        }
        const before = cloneResources(player.resources);
        loseResource(player, 'SM', 1);
        changes.push(...this.logger.snapshotSingle(player, before));
      }

      const ringWithCards = activePlayers.filter((p) => p.hand.length > 0);
      let swapped = false;
      if (ringWithCards.length >= 2) {
        swapped = true;
        const selectedCards: CardInstance[] = [];
        for (const p of ringWithCards) {
          let chosenUid: string;
          if (this.isHuman(p)) {
            chosenUid = await this.askHuman({
              kind: 'event_crisis_card',
              player: p,
              event,
              reason: 'crisis_pass',
              cards: [...p.hand],
            });
          } else {
            chosenUid = sortCardsByRetentionValue(this.state, p, p.hand)[0].uid;
          }
          const idx = p.hand.findIndex((c) => c.uid === chosenUid);
          selectedCards.push(p.hand.splice(idx === -1 ? 0 : idx, 1)[0]);
        }
        for (let i = 0; i < ringWithCards.length; i++) {
          const receiver = ringWithCards[(i + 1) % ringWithCards.length];
          receiver.hand.push(selectedCards[i]);
        }
      }

      const detailMsg =
        activePlayers.length === 0
          ? 'Ningún jugador resulta afectado por Crisis existencial colectiva.'
          : swapped
            ? `${activePlayers.length} jugador(es) afectados pierden 1 SM y pasan 1 carta a su izquierda.`
            : activePlayers.length === 1
              ? `${activePlayers[0].label} es el único afectado: pierde 1 SM sin intercambio de cartas.`
              : `${activePlayers.length} jugador(es) afectados pierden 1 SM sin intercambio de cartas.`;

      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        detailMsg,
        changes,
      );
    }
  }

  // ==================== HABILIDADES OPCIONALES ====================

  private async maybeUseCriptobroInteractive(player: PlayerState): Promise<void> {
    if (!canUseCriptobroNow(player)) return;

    if (this.isHuman(player)) {
      const want = await this.askHuman({ kind: 'optional_criptobro', player });
      if (!want) return;
      await this.executeCriptobroGamble(player);
      return;
    }

    const obj = player.dream.objective;
    if (
      this.state.round === this.state.data.meta.rounds &&
      obj.code === 'min_resources' &&
      obj.req?.D &&
      player.resources.D === obj.req.D
    ) {
      return;
    }
    await this.executeCriptobroGamble(player);
  }

  private async executeCriptobroGamble(player: PlayerState): Promise<void> {
    player.roundFlags.criptobroUsedThisRound = true;
    const before = cloneResources(player.resources);
    loseResource(player, 'D', 1);

    const roll = await this.roll1d6Interactive(
      player,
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
      gainResource(this.state, player, 'D', payout, { chooseOverflow: chooseOverflowResources });
    }

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'turn_cards',
      player,
      'Ventaja (El Criptobro)',
      `${player.label} arriesga 1 D, saca ${roll} en 1d6 y recibe ${payout} D (neto ${payout - 1 >= 0 ? '+' : ''}${payout - 1} D).`,
      this.logger.snapshotSingle(player, before),
    );
    this.emit();
  }

  private executeHuertoUrbano(
    player: PlayerState,
    cardUid: string,
    phase: 'turn_cards' | 'turn_end',
  ): void {
    const card = player.hand.find((c) => c.uid === cardUid);
    if (!card || !canUseHuertoNow(this.state, player)) return;

    player.roundFlags.huertoUsedThisRound = true;
    discardCardFromHand(this.state, player, card.uid);
    recordCardStat(this.state, card.defId, 'discardedOther');

    const before = cloneResources(player.resources);
    gainResource(this.state, player, 'SF', 1, { allowSfOverflow: false });

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      phase,
      player,
      'Hito (Huerto urbano)',
      `${player.label} descarta "${card.displayName}" para recuperar +1 SF (sin desborde).`,
      this.logger.snapshotSingle(player, before),
    );
    this.emit();
  }

  // ==================== FASE 2.1: MOVIMIENTO, MERCADO Y CASILLA ====================

  private async resolveMovementAndBoardInteractive(player: PlayerState): Promise<void> {
    const boardLen = this.state.data.board.length;
    let diceCount: 1 | 2 = 2;

    const strikeActive =
      this.state.activeEvent?.effect_code === 'move_1d6_unless_pay_1_D_or_TL' &&
      !player.roundFlags.ignoresCurrentEvent &&
      !hasHitoPassive(player, 'immune_vivienda_all');

    if (strikeActive && this.state.activeEvent) {
      if (this.isHuman(player)) {
        const choice = await this.askHuman({
          kind: 'strike_movement',
          player,
          event: this.state.activeEvent,
          canPayD: player.resources.D >= 1,
          canPayTL: player.resources.TL >= 1,
          canUseRata: canUseAmigoRata(player),
        });
        if (choice === 'use_rata' && canUseAmigoRata(player)) {
          player.roundFlags.amigoRataUsedThisRound = true;
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_move',
            player,
            `${this.state.activeEvent.name} (El Amigo Rata)`,
            `${player.label} ignora el pago de 1 D con El Amigo Rata y tira 2d6.`,
          );
        } else if (choice === 'pay_D' && player.resources.D >= 1) {
          const before = cloneResources(player.resources);
          loseResource(player, 'D', 1);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_move',
            player,
            `${this.state.activeEvent.name} (Pago 2d6)`,
            `${player.label} paga 1 D para moverse con 2d6.`,
            this.logger.snapshotSingle(player, before),
          );
        } else if (choice === 'pay_TL' && player.resources.TL >= 1) {
          const before = cloneResources(player.resources);
          loseResource(player, 'TL', 1);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_move',
            player,
            `${this.state.activeEvent.name} (Pago 2d6)`,
            `${player.label} paga 1 TL para moverse con 2d6.`,
            this.logger.snapshotSingle(player, before),
          );
        } else {
          diceCount = 1;
        }
      } else {
        const w = getResourceWeights(this.state, player);
        if (canUseAmigoRata(player)) {
          player.roundFlags.amigoRataUsedThisRound = true;
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_move',
            player,
            `${this.state.activeEvent.name} (El Amigo Rata)`,
            `${player.label} ignora el pago de 1 D con El Amigo Rata y tira 2d6.`,
          );
        } else if (
          player.position >= boardLen - 10 &&
          (player.resources.D > 0 || player.resources.TL > 0) &&
          Math.min(player.resources.D > 0 ? w.D : 99, player.resources.TL > 0 ? w.TL : 99) <= 1.5
        ) {
          const payKey: NormalResourceKey =
            player.resources.D > 0 && (player.resources.TL === 0 || w.D <= w.TL) ? 'D' : 'TL';
          const before = cloneResources(player.resources);
          loseResource(player, payKey, 1);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_move',
            player,
            `${this.state.activeEvent.name} (Pago 2d6)`,
            `${player.label} paga 1 ${payKey} para moverse con 2d6.`,
            this.logger.snapshotSingle(player, before),
          );
        } else {
          diceCount = 1;
        }
      }
    }

    if (this.isHuman(player)) {
      await this.askHuman({
        kind: 'roll_dice',
        player,
        diceCount,
        contextLabel: 'Tirada de movimiento',
      });
    }

    let d1 = this.rng.rollDie(6);
    let d2 = diceCount === 2 ? this.rng.rollDie(6) : 0;
    const diceArr = diceCount === 2 ? [d1, d2] : [d1];
    this.lastRoll = {
      playerId: player.id,
      dice: [...diceArr],
      total: d1 + d2,
      label: `Movimiento de ${player.label}`,
      timestamp: Date.now(),
    };
    this.emit();

    const rollNotes: string[] = [];

    // Hacer la 13-14 en movimiento (humano puede repetir cualquiera de los dados antes de mover)
    if (
      this.isHuman(player) &&
      hasHitoPassive(player, 'reroll_1_die_per_turn') &&
      !player.turnFlags.rerollUsedThisTurn
    ) {
      const rerollIdx = await this.askHuman({
        kind: 'reroll_die',
        player,
        dice: [...diceArr],
        contextLabel: 'Tirada de movimiento',
        isMovement: true,
      });
      if (rerollIdx !== null && (rerollIdx === 0 || (rerollIdx === 1 && diceCount === 2))) {
        player.turnFlags.rerollUsedThisTurn = true;
        const oldVal = rerollIdx === 0 ? d1 : d2;
        const newVal = this.rng.rollDie(6);
        if (rerollIdx === 0) d1 = newVal;
        else d2 = newVal;
        this.lastRoll = {
          playerId: player.id,
          dice: diceCount === 2 ? [d1, d2] : [d1],
          total: d1 + d2,
          label: `Movimiento de ${player.label} (Hacer la 13-14)`,
          timestamp: Date.now(),
        };
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_move',
          player,
          'Hacer la 13-14 (Repetición)',
          `${player.label} repite dado #${rerollIdx + 1} de movimiento: ${oldVal} -> ${newVal}.`,
        );
        this.emit();
      }
    }

    let steps = d1 + d2;
    rollNotes.push(diceCount === 2 ? `2d6 (${d1}+${d2}=${steps})` : `1d6 (${d1})`);

    // Coche familiar: +/- 1 al movimiento
    if (
      hasHitoPassive(player, 'movement_mod_plus_minus_1_per_turn') &&
      !player.turnFlags.movementModUsedThisTurn
    ) {
      const modOptions: BoardModOption[] = ([-1, 0, 1] as const)
        .filter((m) => steps + m >= 1)
        .map((mod) => {
          const s = steps + mod;
          const raw = player.position + s;
          const targetPos = raw % boardLen;
          return {
            mod,
            steps: s,
            targetSpace: this.state.data.board[targetPos],
            passesMarket: raw > boardLen,
            exactMarket: targetPos === 0,
          };
        });

      let chosenMod: -1 | 0 | 1 = 0;
      if (this.isHuman(player)) {
        chosenMod = await this.askHuman({
          kind: 'movement_mod',
          player,
          baseSteps: steps,
          options: modOptions,
        });
      } else {
        let bestVal = -Infinity;
        for (const opt of modOptions) {
          let val = estimateBoardSpaceValue(this.state, player, opt.targetSpace, opt.exactMarket);
          if (opt.passesMarket && !opt.exactMarket) {
            val += estimateBoardSpaceValue(this.state, player, this.state.data.board[0], false);
          }
          if (val > bestVal) {
            bestVal = val;
            chosenMod = opt.mod;
          }
        }
      }

      if (chosenMod !== 0) {
        player.turnFlags.movementModUsedThisTurn = true;
        steps = Math.max(1, steps + chosenMod);
        rollNotes.push(`Coche familiar ${chosenMod > 0 ? '+1' : '-1'} -> ${steps}`);
      }
    }

    const prevPos = player.position;
    const rawNext = prevPos + steps;
    const passedMarket = rawNext > boardLen;
    const newPos = rawNext % boardLen;
    const landedExactMarket = newPos === 0;

    player.position = newPos;
    const landedSpace = this.state.data.board[newPos];

    const moveDetail = `${player.label} tira ${rollNotes.join(' | ')}: casilla ${prevPos + 1} -> casilla ${landedSpace.number} (${landedSpace.name}).`;
    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'turn_move',
      player,
      'Movimiento',
      moveDetail,
    );
    this.setSpotlight({
      actor: player,
      headline: `Movimiento a #${landedSpace.number} ${landedSpace.name}`,
      detail: moveDetail,
      phase: 'turn_move',
    });
    if (!this.isHuman(player)) await this.pauseBot(0.95);

    // Mercado de Hitos (Casilla 1)
    if (passedMarket || landedExactMarket) {
      await this.resolveHitosMarketInteractive(player, {
        exactDiscount: landedExactMarket,
        sourceLabel: landedExactMarket ? 'Casilla 1 exacta' : 'Paso por Casilla 1',
      });
    }

    if (landedSpace.effect_code === 'market') return;

    await this.resolveBoardSpaceInteractive(player, landedSpace);
    this.emit();
    if (!this.isHuman(player)) await this.pauseBot(0.95);
  }

  private async resolveHitosMarketInteractive(
    player: PlayerState,
    options: { exactDiscount: boolean; maxPurchases?: number; sourceLabel: string; isWallapop?: boolean },
  ): Promise<number> {
    let boughtCount = 0;
    let remainingExactDiscount = options.exactDiscount;
    const maxPerVisit =
      options.maxPurchases ?? this.state.data.config.max_hitos_per_market_visit ?? Infinity;
    const maxPerPlayer = getMaxHitosPerPlayer(this.state);

    while (
      boughtCount < maxPerVisit &&
      player.hitos.length < maxPerPlayer &&
      this.state.hitosMarket.length > 0
    ) {
      const marketOpts: MarketBuyOption[] = this.state.hitosMarket.map((hito, marketIndex) => {
        const payOpts = getLegalHitoPaymentOptions(this.state, player, hito, remainingExactDiscount);
        return {
          hito,
          marketIndex,
          computed: computeEffectiveHitoCost(this.state, player, hito, remainingExactDiscount),
          banned: isHitoBannedForPlayer(player, hito),
          baseCost: payOpts.baseCost,
          discountsCount: payOpts.discountsCount,
          discountSources: payOpts.discountSources,
          legalCosts: payOpts.legalCosts,
        };
      });

      let chosenIdx: number | null = null;
      let chosenPaymentCost: Record<NormalResourceKey, number> | null = null;
      let chosenHippieSub: NormalResourceKey | undefined;

      if (this.isHuman(player)) {
        const anyAffordable = marketOpts.some((o) => o.computed.affordable);
        if (!anyAffordable && boughtCount > 0) break;
        const resp = await this.askHuman({
          kind: 'market_buy',
          player,
          sourceLabel: options.sourceLabel,
          exactDiscountActive: remainingExactDiscount,
          boughtSoFar: boughtCount,
          maxPerVisit,
          maxPerPlayer,
          options: marketOpts,
          isWallapop: options.isWallapop,
        });
        if (resp === null) {
          chosenIdx = null;
        } else if (typeof resp === 'number') {
          chosenIdx = resp;
        } else {
          chosenIdx = resp.marketIndex;
          chosenPaymentCost = resp.chosenCost ?? null;
          chosenHippieSub = resp.usedHippieSub;
        }
      } else {
        let bestVal = 0.25;
        for (const opt of marketOpts) {
          if (!opt.computed.affordable) continue;
          const val = evaluateHitoValue(this.state, player, opt.hito, opt.computed);
          if (val > bestVal) {
            bestVal = val;
            chosenIdx = opt.marketIndex;
          }
        }
      }

      if (chosenIdx === null) break;
      const pickedOpt = marketOpts.find((o) => o.marketIndex === chosenIdx);
      if (!pickedOpt || !pickedOpt.computed.affordable) break;

      // Validate human-selected discount split against legalCosts; fallback to computed.cost
      let finalPayCost = pickedOpt.computed.cost;
      let finalHippieSub = pickedOpt.computed.usedHippieSub;
      if (chosenPaymentCost) {
        const matched = pickedOpt.legalCosts.find(
          (lc) =>
            lc.cost.D === chosenPaymentCost!.D &&
            lc.cost.TL === chosenPaymentCost!.TL &&
            lc.cost.SM === chosenPaymentCost!.SM &&
            (chosenHippieSub === undefined || lc.usedHippieSub === chosenHippieSub),
        );
        if (matched) {
          finalPayCost = matched.cost;
          finalHippieSub = matched.usedHippieSub;
        }
      }

      const hadVecinoPaquetesBefore = hasHitoPassive(player, 'on_buy_hito_draw');
      const hadHipotecaBefore = hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any');

      const [hito] = this.state.hitosMarket.splice(chosenIdx, 1);
      const before = cloneResources(player.resources);

      payCost(player, finalPayCost);
      player.hitos.push(hito);
      this.state.metrics.hitosBoughtById[hito.id] =
        (this.state.metrics.hitosBoughtById[hito.id] ?? 0) + 1;
      boughtCount += 1;
      const usedExactDiscount = remainingExactDiscount;
      remainingExactDiscount = false;

      const extras: string[] = [];
      if (
        hadHipotecaBefore &&
        this.state.activeEvent?.effect_code === 'money_costs_plus_1_round' &&
        !player.roundFlags.ignoresCurrentEvent
      ) {
        extras.push('inmune a Inflación por Hipoteca a tipo fijo');
      }

      if (hito.on_buy) {
        const { draw, no_overflow, ...resDelta } = hito.on_buy;
        const buyRes = await this.applyDeltaInteractive(player, resDelta, {
          allowSfOverflow: !no_overflow,
          source: 'other',
          contextLabel: `Hito: ${hito.name}`,
        });
        const buyOverflow = Object.entries(buyRes.overflowed)
          .map(([k, v]) => `+${v} ${k} desborde`)
          .join(', ');
        if (buyOverflow) extras.push(buyOverflow);
        if (draw && draw > 0) {
          const actuallyDrawn = drawCards(this.state, player, draw, this.rng, this.logger, 'turn_market');
          extras.push(`roba ${actuallyDrawn} carta(s)`);
        }
      }

      if (hadVecinoPaquetesBefore && !player.roundFlags.vecinoPaquetesUsedThisRound) {
        player.roundFlags.vecinoPaquetesUsedThisRound = true;
        const drawAmt = getHitoPassiveValue(player, 'on_buy_hito_draw', 'value') || 1;
        const drawn = drawCards(this.state, player, drawAmt, this.rng, this.logger, 'turn_market');
        extras.push(`Vecino paquetes roba ${drawn} carta(s)`);
      }

      if (
        player.character.advantage.code === 'on_buy_hito_gain' &&
        !player.roundFlags.influencerBonusUsedThisRound
      ) {
        player.roundFlags.influencerBonusUsedThisRound = true;
        const gainMap = (player.character.advantage.gain as PartialResources) ?? { D: 2 };
        await this.applyDeltaInteractive(player, gainMap, { source: 'other' });
        extras.push('La Influencer +2 D');
      }

      if (this.state.hitosDeck.length > 0) {
        this.state.hitosMarket.push(this.state.hitosDeck.pop()!);
      }
      if (this.state.hitosDeck.length === 0 && this.state.metrics.hitosDeckEmptyRound === null) {
        this.state.metrics.hitosDeckEmptyRound = this.state.round;
      }
      if (
        this.state.hitosDeck.length === 0 &&
        this.state.hitosMarket.length === 0 &&
        this.state.metrics.hitosAllBoughtRound === null
      ) {
        this.state.metrics.hitosAllBoughtRound = this.state.round;
      }

      const costStr = NORMAL_RESOURCES.filter((k) => finalPayCost[k] > 0)
        .map((k) => `${finalPayCost[k]} ${k}`)
        .join(', ');
      const subNote = finalHippieSub
        ? ` (sustitución La Hippie con ${finalHippieSub})`
        : '';
      const extraNote = extras.length > 0 ? ` [${extras.join('; ')}]` : '';
      const purchaseLabel = usedExactDiscount ? `${options.sourceLabel} (-1)` : options.sourceLabel;

      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_market',
        player,
        `Compra de Hito (${purchaseLabel})`,
        `${player.label} compra "${hito.name}" (Nivel ${hito.level}, ${hito.pts} pts) pagando ${costStr || '0'}${subNote}.${extraNote}`,
        this.logger.snapshotSingle(player, before),
      );
      this.emit();
    }

    return boughtCount;
  }

  private async resolveBoardSpaceInteractive(
    player: PlayerState,
    space: BoardSpaceDef,
  ): Promise<void> {
    const before = cloneResources(player.resources);

    if (space.type === 'exchange') {
      const pay = (space.params.pay as PartialResources) ?? {};
      const gain = (space.params.gain as PartialResources) ?? {};
      const planBCode = typeof space.params.plan_b === 'string' ? space.params.plan_b : undefined;
      const planBMode: 'tile_resource' | 'any_normal' =
        planBCode === '1_tile_resource_or_1_card' ? 'tile_resource' : 'any_normal';
      const tileResource = getTileGainResource(gain);
      const sfHealingBlocked =
        tileResource === 'SF' &&
        isSfHealingBlocked(this.state, player) &&
        player.resources.SF < this.state.data.config.sf_cap;

      const econBlocked =
        space.icon === 'economia' &&
        this.state.activeEvent?.effect_code === 'block_economy_exchanges_round' &&
        !player.roundFlags.ignoresCurrentEvent &&
        player.character.advantage.code !== 'immune_event_block_or_TL_loss';

      const effectivePay: PartialResources = { ...pay };
      let freeSfGym = false;
      if ((effectivePay.SF ?? 0) > 0 && hasHitoPassive(player, 'free_board_sf_cost')) {
        effectivePay.SF = 0;
        freeSfGym = true;
      }
      if ((effectivePay.D ?? 0) > 0 && isInflationActiveForPlayer(this.state, player)) {
        effectivePay.D = (effectivePay.D ?? 0) + 1;
      }
      const canRata = !econBlocked && (effectivePay.D ?? 0) > 0 && canUseAmigoRata(player);
      const payWithRata: PartialResources = canRata
        ? { ...effectivePay, D: Math.max(0, (effectivePay.D ?? 0) - 1) }
        : effectivePay;
      const canExchange = !econBlocked && (canAfford(player, effectivePay) || (canRata && canAfford(player, payWithRata)));

      let decision:
        | { mode: 'exchange'; useRata: boolean }
        | { mode: 'plan_b_resource'; resource: ResourceKey }
        | { mode: 'plan_b_draw' };

      if (this.isHuman(player)) {
        decision = await this.askHuman({
          kind: 'board_exchange',
          player,
          space,
          pay,
          effectivePay,
          gain,
          canExchange,
          canUseRata: canRata,
          econBlocked,
          freeSfGym,
          planBMode,
          tileResource,
          sfHealingBlocked,
        });
      } else {
        const botChoice = econBlocked
          ? chooseBoardExchangeOrPlanB(this.state, player, { D: 999 }, gain, planBCode)
          : chooseBoardExchangeOrPlanB(this.state, player, pay, gain, planBCode);
        if (botChoice.mode === 'exchange') {
          decision = { mode: 'exchange', useRata: Boolean(botChoice.useRata) };
        } else if (botChoice.mode === 'plan_b_draw') {
          decision = { mode: 'plan_b_draw' };
        } else {
          decision = { mode: 'plan_b_resource', resource: botChoice.resource ?? tileResource };
        }
      }

      if (decision.mode === 'exchange' && canExchange) {
        const finalPay = { ...effectivePay };
        if (decision.useRata && canRata) {
          player.roundFlags.amigoRataUsedThisRound = true;
          finalPay.D = Math.max(0, (finalPay.D ?? 0) - 1);
        }
        payCost(player, finalPay);
        const res = await this.applyDeltaInteractive(player, gain, {
          source: 'board',
          contextLabel: space.name,
        });
        const overflowStr = Object.entries(res.overflowed)
          .map(([k, v]) => `+${v} ${k} desborde`)
          .join(', ');
        const notes: string[] = [];
        if (decision.useRata && canRata) notes.push('El Amigo Rata ignora 1 D');
        if (freeSfGym) notes.push('Gimnasio al que sí vas evita coste SF');
        const snap = this.logger.snapshotSingle(player, before);
        const detail = `${player.label} realiza intercambio${notes.length > 0 ? ` (${notes.join('; ')})` : ''}.${overflowStr ? ` [${overflowStr}]` : ''}`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          `Casilla ${space.number}: ${space.name}`,
          detail,
          snap,
        );
        this.setSpotlight({
          actor: player,
          headline: `Casilla #${space.number}: ${space.name}`,
          detail,
          snapshots: snap,
          phase: 'turn_board',
        });
      } else if (decision.mode === 'plan_b_draw') {
        const drawn = drawCards(this.state, player, 1, this.rng, this.logger, 'turn_board');
        const detail = `${player.label} elige Plan B de casilla y roba ${drawn} carta.`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          `Casilla ${space.number}: ${space.name}`,
          detail,
        );
        this.setSpotlight({
          actor: player,
          headline: `Casilla #${space.number}: ${space.name} (Plan B)`,
          detail,
          phase: 'turn_board',
        });
      } else {
        const resKey: ResourceKey =
          planBMode === 'tile_resource'
            ? tileResource
            : decision.mode === 'plan_b_resource'
              ? decision.resource
              : 'D';
        const res = await this.gainResourceInteractive(
          player,
          resKey,
          1,
          `Plan B de ${space.name}`,
        );
        const overflowStr = Object.entries(res.overflowed)
          .map(([k, v]) => `+${v} ${k} desborde`)
          .join(', ');
        const snap = this.logger.snapshotSingle(player, before);
        const detail = `${player.label} elige Plan B de casilla y gana +1 ${resKey}.${overflowStr ? ` [${overflowStr}]` : ''}`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          `Casilla ${space.number}: ${space.name}`,
          detail,
          snap,
        );
        this.setSpotlight({
          actor: player,
          headline: `Casilla #${space.number}: ${space.name} (Plan B)`,
          detail,
          snapshots: snap,
          phase: 'turn_board',
        });
      }
      return;
    }

    if (space.type === 'dice') {
      const diceTable = formatDiceTableFromOutcomes(
        space.params as Record<string, PartialResources & { draw?: number }> | undefined,
      );
      const roll = await this.roll1d6Interactive(
        player,
        'turn_board',
        `Casilla ${space.number}: ${space.name}`,
        (r) => {
          const out = lookupDiceRange(space.params, r);
          return !out || Object.values(out).some((v) => typeof v === 'number' && v < 0);
        },
        diceTable,
        `Casilla ${space.number} — ${space.name}`,
      );
      const outcome = lookupDiceRange(space.params, roll) ?? {};
      const diceRes = await this.applyDeltaInteractive(player, outcome, {
        source: 'board',
        contextLabel: space.name,
      });
      const overflowStr = Object.entries(diceRes.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      const snap = this.logger.snapshotSingle(player, before);
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_board',
        player,
        `Casilla ${space.number}: ${space.name}`,
        `${player.label} tira 1d6 y saca ${roll}.${overflowStr ? ` [${overflowStr}]` : ''}`,
        snap,
      );
      if (this.isHuman(player)) {
        const deltas = this.extractDeltas(snap);
        const deltaText =
          deltas.length > 0
            ? deltas.map((d) => `${d.diff > 0 ? '+' : ''}${d.diff} ${RESOURCE_LABELS[d.key]}`).join(', ')
            : 'Sin cambio de recursos';
        await this.askHuman({
          kind: 'dice_outcome',
          player,
          title: `Casilla ${space.number}: ${space.name}`,
          diceValue: roll,
          diceTable,
          outcomeText: `Has sacado un ${roll}: ${deltaText}.${overflowStr ? ` (${overflowStr})` : ''}`,
          deltas,
        });
      }
      return;
    }

    // Esquinas
    if (space.effect_code === 'tax_hacienda') {
      if (hasHitoPassive(player, 'immune_hacienda_and_gain_D')) {
        const bonusD = getHitoPassiveValue(player, 'immune_hacienda_and_gain_D', 'value') || 1;
        gainResource(this.state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 6: Hacienda (Gestor de confianza)',
          `${player.label} es inmune a Hacienda por [Gestor de confianza] y gana +${bonusD} D.`,
          this.logger.snapshotSingle(player, before),
        );
        return;
      }

      const hasMoney = player.resources.D > 0;
      const inflationExtra = isInflationActiveForPlayer(this.state, player) ? 1 : 0;
      const baseTaxD = hasMoney ? Math.max(1, Math.floor(player.resources.D / 5)) + inflationExtra : 0;
      const canRata = hasMoney && baseTaxD > 0 && canUseAmigoRata(player);

      if (!hasMoney) {
        loseResource(player, 'SM', 1);
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 6: Hacienda',
          `${player.label} tiene 0 D y pierde 1 SM por Hacienda.`,
          this.logger.snapshotSingle(player, before),
        );
        return;
      }

      if (this.isHuman(player)) {
        const choice = await this.askHuman({
          kind: 'board_hacienda',
          player,
          taxD: baseTaxD,
          canUseRata: canRata,
          hasMoney,
        });
        if (choice === 'use_rata' && canRata) {
          player.roundFlags.amigoRataUsedThisRound = true;
          const rem = Math.max(0, baseTaxD - 1);
          if (rem > 0) loseResource(player, 'D', rem);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_board',
            player,
            'Casilla 6: Hacienda',
            rem === 0
              ? `${player.label} usa El Amigo Rata e ignora el pago de 1 D de Hacienda.`
              : `${player.label} usa El Amigo Rata (-1 D) y paga ${rem} D a Hacienda.`,
            this.logger.snapshotSingle(player, before),
          );
        } else {
          loseResource(player, 'D', baseTaxD);
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_board',
            player,
            'Casilla 6: Hacienda',
            `${player.label} paga ${baseTaxD} D a Hacienda.`,
            this.logger.snapshotSingle(player, before),
          );
        }
        return;
      }

      // Bot Hacienda (pago obligatorio en Dinero si D > 0)
      let taxD = baseTaxD;
      let rataUsed = false;
      if (canRata) {
        player.roundFlags.amigoRataUsedThisRound = true;
        taxD = Math.max(0, taxD - 1);
        rataUsed = true;
      }
      if (taxD === 0 && rataUsed) {
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 6: Hacienda',
          `${player.label} usa El Amigo Rata e ignora el pago de 1 D de Hacienda.`,
        );
        return;
      }
      loseResource(player, 'D', taxD);
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda',
        `${player.label} paga ${taxD} D a Hacienda${rataUsed ? ' (tras -1 D de El Amigo Rata)' : ''}.`,
        this.logger.snapshotSingle(player, before),
      );
      return;
    }

    if (space.effect_code === 'crisis_40') {
      const maxSwaps = Number(space.params.swap_1_to_1_max ?? 2);
      const altDraw = Number(space.params.alt_draw ?? 2);

      if (this.isHuman(player)) {
        const resp = await this.askHuman({
          kind: 'board_crisis40',
          player,
          maxSwaps,
          altDraw,
        });
        if (resp.mode === 'swap' && resp.swaps.length > 0) {
          const applied: string[] = [];
          for (const sw of resp.swaps.slice(0, maxSwaps)) {
            if (sw.from !== sw.to && player.resources[sw.from] > 0) {
              player.resources[sw.from] -= 1;
              player.resources[sw.to] += 1;
              applied.push(`${sw.from}->${sw.to}`);
            }
          }
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_board',
            player,
            'Casilla 11: Crisis de los 40',
            `${player.label} intercambia recursos (1:1): ${applied.join(', ')}.`,
            this.logger.snapshotSingle(player, before),
          );
        } else {
          const drawn = drawCards(this.state, player, altDraw, this.rng, this.logger, 'turn_board');
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_board',
            player,
            'Casilla 11: Crisis de los 40',
            `${player.label} elige robar ${drawn} cartas.`,
          );
        }
        return;
      }

      const w = getResourceWeights(this.state, player);
      const sortedAsc = [...NORMAL_RESOURCES].sort((a, b) => w[a] - w[b]);
      const lowestW = sortedAsc[0];
      const highestW = sortedAsc[2];
      const spread = w[highestW] - w[lowestW];
      const canSwapCount = Math.min(maxSwaps, player.resources[lowestW]);

      if (canSwapCount > 0 && spread * canSwapCount > (this.state.round <= 6 ? 1.5 : 0.4)) {
        player.resources[lowestW] -= canSwapCount;
        player.resources[highestW] += canSwapCount;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 11: Crisis de los 40',
          `${player.label} cambia ${canSwapCount} ${lowestW} por ${canSwapCount} ${highestW} (1:1).`,
          this.logger.snapshotSingle(player, before),
        );
      } else {
        const drawn = drawCards(this.state, player, altDraw, this.rng, this.logger, 'turn_board');
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 11: Crisis de los 40',
          `${player.label} elige robar ${drawn} cartas.`,
        );
      }
      return;
    }

    if (space.effect_code === 'loteria') {
      const baseCostD = Number((space.params.cost as PartialResources | undefined)?.D ?? 1);
      const inflationExtra = isInflationActiveForPlayer(this.state, player) ? 1 : 0;
      const fullCostD = baseCostD + inflationExtra;
      const skipGain = (space.params.skip_gain as PartialResources) ?? { SM: 1 };
      const canRata = canUseAmigoRata(player) && fullCostD >= 1;

      let action: 'play' | 'play_rata' | 'skip' = 'skip';
      if (this.isHuman(player)) {
        action = await this.askHuman({
          kind: 'board_loteria',
          player,
          costD: fullCostD,
          canUseRata: canRata,
          canAfford: player.resources.D >= fullCostD || (canRata && player.resources.D >= fullCostD - 1),
        });
      } else {
        const w = getResourceWeights(this.state, player);
        const effCost = canRata ? Math.max(0, fullCostD - 1) : fullCostD;
        const playEV = (4 / 3) * w.D - effCost * w.D;
        const skipVal = (skipGain.SM ?? 1) * w.SM;
        if (player.resources.D >= effCost && (canRata || playEV > skipVal)) {
          action = canRata ? 'play_rata' : 'play';
        }
      }

      if (action === 'play' || action === 'play_rata') {
        const useRata = action === 'play_rata' && canRata;
        if (useRata) player.roundFlags.amigoRataUsedThisRound = true;
        const payAmt = useRata ? Math.max(0, fullCostD - 1) : fullCostD;
        if (payAmt > 0) loseResource(player, 'D', payAmt);
        const loteriaTable = formatDiceTableFromOutcomes(
          space.params as Record<string, PartialResources & { draw?: number }> | undefined,
        );
        const roll = await this.roll1d6Interactive(
          player,
          'turn_board',
          'Lotería de Navidad',
          (r) => r <= 3,
          loteriaTable,
          'Casilla 16 — Lotería de Navidad',
        );
        const prize = lookupDiceRange(space.params, roll) ?? {};
        await this.applyDeltaInteractive(player, prize, {
          source: 'board',
          contextLabel: 'Lotería de Navidad',
        });
        const snap = this.logger.snapshotSingle(player, before);
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 16: Lotería de Navidad',
          `${player.label} juega a la Lotería${useRata ? ' (El Amigo Rata ignora 1 D)' : ` (paga ${payAmt} D)`} y saca ${roll}.`,
          snap,
        );
        if (this.isHuman(player)) {
          const deltas = this.extractDeltas(snap);
          const prizeText =
            Object.keys(prize).length > 0
              ? Object.entries(prize)
                  .map(([k, v]) => `+${v} ${RESOURCE_LABELS[k as ResourceKey]}`)
                  .join(', ')
              : 'sin premio';
          await this.askHuman({
            kind: 'dice_outcome',
            player,
            title: 'Lotería de Navidad',
            diceValue: roll,
            diceTable: loteriaTable,
            outcomeText: `Has sacado un ${roll}: ${prizeText}.`,
            deltas,
          });
        }
      } else {
        await this.applyDeltaInteractive(player, skipGain, { source: 'board' });
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_board',
          player,
          'Casilla 16: Lotería de Navidad',
          `${player.label} no juega a la Lotería y gana +1 SM.`,
          this.logger.snapshotSingle(player, before),
        );
      }
    }
  }

  // ==================== FASE 2.2: CARTAS Y REACCIONES ====================

  private async resolveCardPhaseInteractive(player: PlayerState): Promise<void> {
    const rejectedPactUids = new Set<string>();

    if (this.isHuman(player)) {
      while (true) {
        const discardRatio: 1 | 2 =
          hasHitoPassive(player, 'discard_draw_ratio_1_to_1') &&
          !player.turnFlags.teletrabajoUsedThisTurn
            ? 1
            : 2;

        const action = await this.askHuman({
          kind: 'card_phase',
          player,
          rejectedPactUids: [...rejectedPactUids],
          canUseHuerto: canUseHuertoNow(this.state, player),
          canUseCriptobro: canUseCriptobroNow(player),
          discardRatio,
        });

        if (action.kind === 'use_huerto') {
          this.executeHuertoUrbano(player, action.cardUid, 'turn_cards');
          continue;
        }
        if (action.kind === 'use_criptobro') {
          await this.executeCriptobroGamble(player);
          continue;
        }
        if (action.kind === 'pass') {
          this.applyPassCardPhase(player);
          return;
        }
        if (action.kind === 'discard_draw') {
          const cards = action.cardUids
            .map((uid) => player.hand.find((c) => c.uid === uid))
            .filter((c): c is CardInstance => Boolean(c));
          if (cards.length < discardRatio) continue;
          const toDiscard = cards.slice(0, discardRatio);
          if (discardRatio === 1) player.turnFlags.teletrabajoUsedThisTurn = true;
          const names = toDiscard.map((c) => c.displayName).join(', ');
          for (const c of toDiscard) {
            discardCardFromHand(this.state, player, c.uid);
            recordCardStat(this.state, c.defId, 'discarded2to1');
          }
          const drawn = drawCards(this.state, player, 1, this.rng, this.logger, 'turn_cards');
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_cards',
            player,
            toDiscard.length === 1 ? 'Descarte 1:1 (Teletrabajo)' : 'Descarte 2:1',
            `${player.label} descarta [${names}] y roba ${drawn} carta.`,
          );
          this.emit();
          return;
        }
        if (action.kind === 'play_single') {
          const card = player.hand.find((c) => c.uid === action.cardUid);
          if (!card) continue;
          const outcome = await this.playSingleCardInteractive(player, card);
          if (outcome === 'pact_rejected') {
            rejectedPactUids.add(card.uid);
            continue;
          }
          if (outcome === 'cancelled') continue;
          return;
        }
        if (action.kind === 'play_combo') {
          const cards = action.cardUids
            .map((uid) => player.hand.find((c) => c.uid === uid))
            .filter((c): c is CardInstance => Boolean(c));
          if (cards.length < 2) continue;
          await this.executeComboInteractive(player, cards);
          return;
        }
      }
    }

    // Turno de bot (reutilizando chooseCardPhaseAction)
    for (let attempt = 0; attempt < 4; attempt++) {
      const action = chooseCardPhaseAction(this.state, player);

      if (action.kind === 'pass') {
        this.applyPassCardPhase(player);
        this.setSpotlight({
          actor: player,
          headline: 'Fase de Cartas: Pasar',
          detail: `${player.label} pasa la Fase de Cartas para conservar su mano.`,
          phase: 'turn_cards',
        });
        await this.pauseBot(0.75);
        return;
      }
      if (action.kind === 'discard_draw') {
        const names = action.cards.map((c) => c.displayName).join(', ');
        for (const c of action.cards) {
          discardCardFromHand(this.state, player, c.uid);
          recordCardStat(this.state, c.defId, 'discarded2to1');
        }
        const drawn = drawCards(this.state, player, 1, this.rng, this.logger, 'turn_cards');
        const detail = `${player.label} descarta [${names}] y roba ${drawn} carta.`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_cards',
          player,
          action.cards.length === 1 ? 'Descarte 1:1 (Teletrabajo)' : 'Descarte 2:1',
          detail,
        );
        this.setSpotlight({
          actor: player,
          headline: action.cards.length === 1 ? 'Descarte 1:1 (Teletrabajo)' : 'Descarte 2:1',
          detail,
          cards: action.cards,
          phase: 'turn_cards',
        });
        await this.pauseBot(0.95);
        return;
      }
      if (action.kind === 'play_single') {
        if (action.card.def.type === 'pacto' && rejectedPactUids.has(action.card.uid)) {
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'turn_cards',
            player,
            'Pasar',
            `${player.label} conserva su mano tras el rechazo del pacto.`,
          );
          return;
        }
        const logCountBefore = this.logger.entries.length;
        const outcome = await this.playSingleCardInteractive(player, action.card);
        if (outcome === 'pact_rejected') {
          rejectedPactUids.add(action.card.uid);
          continue;
        }
        const lastLog = this.logger.entries[this.logger.entries.length - 1];
        const recentSnaps = this.logger.entries
          .slice(logCountBefore)
          .flatMap((e) => e.changes ?? []);
        this.setSpotlight({
          actor: player,
          headline: `Carta jugada: ${action.card.displayName}`,
          detail: lastLog?.detail ?? `${player.label} juega "${action.card.displayName}".`,
          cards: [action.card],
          snapshots: recentSnaps,
          phase: 'turn_cards',
        });
        await this.pauseBot(1.15);
        return;
      }
      if (action.kind === 'play_combo') {
        const logCountBefore = this.logger.entries.length;
        await this.executeComboInteractive(player, action.cards);
        const recentSnaps = this.logger.entries
          .slice(logCountBefore)
          .flatMap((e) => e.changes ?? []);
        this.setSpotlight({
          actor: player,
          headline: `Combo de ${action.cards.length} cartas`,
          detail: `${player.label} juega Combo: ${action.cards.map((c) => c.displayName).join(' + ')}.`,
          cards: action.cards,
          snapshots: recentSnaps,
          phase: 'turn_cards',
        });
        await this.pauseBot(1.25);
        return;
      }
    }
  }

  private applyPassCardPhase(player: PlayerState): void {
    if (player.character.weakness.code === 'pass_card_phase_penalty') {
      const before = cloneResources(player.resources);
      const lossSM = Number(
        (player.character.weakness.loss as PartialResources | undefined)?.SM ?? 1,
      );
      loseResource(player, 'SM', lossSM);
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Pasar (El Coach de LinkedIn)',
        `${player.label} pasa la Fase de Cartas y pierde ${lossSM} SM por su debilidad.`,
        this.logger.snapshotSingle(player, before),
      );
    } else {
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Pasar',
        `${player.label} pasa la Fase de Cartas para conservar su mano.`,
      );
    }
    this.emit();
  }

  private async executeComboInteractive(player: PlayerState, cards: CardInstance[]): Promise<void> {
    const requestedSize = cards.length;
    const icon = cards[0].def.icon;

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'turn_cards',
      player,
      `Combo de ${requestedSize} (${icon})`,
      `${player.label} juega Combo de ${requestedSize} [${icon}]: ${cards.map((c) => c.displayName).join(' + ')}.`,
    );
    this.emit();

    // El jugador humano elige el orden de resolución (orden de selección); los bots usan prioridad automática.
    const ordered = this.isHuman(player)
      ? [...cards]
      : [...cards].sort((a, b) => comboPlayPriority(a) - comboPlayPriority(b));
    let playedCount = 0;
    for (const card of ordered) {
      if (!player.hand.some((c) => c.uid === card.uid)) continue;
      const outcome = await this.playSingleCardInteractive(player, card);
      if (outcome === 'resolved') {
        playedCount += 1;
      }
    }

    if (playedCount < 2) {
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Combo cancelado',
        `El Combo de ${player.label} no se completa (solo se resolvieron ${playedCount} carta(s); sin bonus de Combo).`,
      );
      this.emit();
      return;
    }

    if (playedCount === 2) this.state.metrics.combos2 += 1;
    else if (playedCount === 3) this.state.metrics.combos3 += 1;

    const hasAno = hasHitoPassive(player, 'combo_draw_upgrade');
    let bonusDraw = 0;
    if (playedCount === 3) {
      bonusDraw = hasAno ? 2 : this.state.data.config.combo_rules.size_3_draw_bonus;
    } else if (playedCount === 2 && hasAno) {
      bonusDraw = 1;
    }

    if (bonusDraw > 0) {
      const drawn = drawCards(this.state, player, bonusDraw, this.rng, this.logger, 'turn_cards');
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Bonus de robo por Combo',
        `${player.label} roba ${drawn} carta(s) extra por Combo de ${playedCount}${hasAno ? ' (Año en el extranjero)' : ''}.`,
      );
    }

    if (icon === 'economia' && hasHitoPassive(player, 'on_economy_combo_gain_D')) {
      const before = cloneResources(player.resources);
      const bonusD = getHitoPassiveValue(player, 'on_economy_combo_gain_D', 'value') || 1;
      gainResource(this.state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Negocio propio (Combo Economía)',
        `${player.label} gana +${bonusD} D adicional por Combo de Economía.`,
        this.logger.snapshotSingle(player, before),
      );
    }

    if (icon === 'ocio_salud' && hasHitoPassive(player, 'on_ocio_combo_gain_TL')) {
      const before = cloneResources(player.resources);
      const bonusTL = getHitoPassiveValue(player, 'on_ocio_combo_gain_TL', 'value') || 1;
      gainResource(this.state, player, 'TL', bonusTL, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Jornada de 4 días (Combo Ocio y Salud)',
        `${player.label} gana +${bonusTL} TL adicional por Combo de Ocio y Salud.`,
        this.logger.snapshotSingle(player, before),
      );
    }
    this.emit();
  }

  private async playSingleCardInteractive(
    player: PlayerState,
    card: CardInstance,
  ): Promise<'resolved' | 'pact_rejected' | 'cancelled'> {
    const def = card.def;

    // 1. Pacto
    if (def.type === 'pacto') {
      let plan: (PactProposalPlan & { isUpgradeLvl2?: boolean }) | null = null;
      if (this.isHuman(player)) {
        const diag = getPactProposalDiagnostics(this.state, player, card);
        if (diag.proposals.length === 0) {
          await this.askHuman({
            kind: 'notice',
            player,
            title: `No puedes jugar "${card.displayName}"`,
            message: diag.blockedReason ?? 'No hay ninguna propuesta válida disponible para este Pacto ahora mismo.',
            bullets: diag.partnerReasons.map((r) => `${r.partnerLabel}: ${r.reason}`),
            tone: 'warn',
            card,
          });
          return 'cancelled';
        }
        const idx = await this.askHuman({
          kind: 'propose_pact',
          player,
          card,
          proposals: diag.proposals,
          partnerReasons: diag.partnerReasons,
        });
        if (idx === null) return 'cancelled';
        plan = diag.proposals[idx] ?? null;
      } else {
        plan = choosePactAssignment(this.state, player, card);
      }

      if (!plan) return 'pact_rejected';
      const incomeRes = def.params!.income_resource as NormalResourceKey;
      const lvl1 = Number(def.params!.lvl1 ?? 1);
      const lvl2 = Number(def.params!.lvl2 ?? 2);
      const isUpgradeLvl2 = Boolean(
        this.state.pacts.find(
          (p) =>
            p.cardId === def.id &&
            p.members.length === 2 &&
            p.members.includes(player.id) &&
            p.members.includes(plan!.partner.id) &&
            p.level === 1,
        ),
      );

      let accepted: boolean;
      if (this.isHuman(plan.partner)) {
        accepted = await this.askHuman({
          kind: 'respond_pact',
          player: plan.partner,
          proposer: player,
          card,
          plan,
          incomeResource: incomeRes,
          lvl1,
          lvl2,
          isUpgradeLvl2,
        });
      } else {
        accepted = doesPartnerAcceptPact(this.state, plan, incomeRes);
      }

      if (!accepted) {
        const before = cloneResources(player.resources);
        const influencerHit = player.character.weakness.code === 'on_perreria_or_pact_rejected';
        if (influencerHit) {
          loseResource(player, 'SM', 1);
        }
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_cards',
          player,
          'Pacto rechazado',
          `${plan.partner.label} rechaza "${card.displayName}" propuesto por ${player.label}. ${player.label} conserva la carta y su turno.`,
          this.logger.snapshotSingle(player, before),
        );
        this.emit();
        if (this.isHuman(player)) {
          await this.askHuman({
            kind: 'notice',
            player,
            title: 'Propuesta de Pacto rechazada',
            message: `${plan.partner.label} (${plan.partner.character.name}) ha rechazado tu propuesta de "${card.displayName}". Conservas la carta en tu mano y puedes elegir otra acción.`,
            bullets: influencerHit
              ? ['Debilidad de La Influencer: pierdes -1 Salud Mental por el rechazo.']
              : undefined,
            tone: 'warn',
            card,
          });
        }
        return 'pact_rejected';
      }

      discardCardFromHand(this.state, player, card.uid);
      recordCardStat(this.state, card.defId, 'played');
      const beforeP = cloneResources(player.resources);
      const beforeO = cloneResources(plan.partner.resources);

      loseResource(player, plan.proposerResource, 1);
      if (plan.proposerExtraTax) loseResource(player, plan.proposerExtraTax, 1);
      loseResource(plan.partner, plan.partnerResource, 1);
      if (plan.partnerExtraTax) loseResource(plan.partner, plan.partnerExtraTax, 1);

      const existingSamePair = this.state.pacts.find(
        (p) =>
          p.cardId === def.id &&
          p.members.length === 2 &&
          p.members.includes(player.id) &&
          p.members.includes(plan.partner.id) &&
          p.level === 1,
      );

      if (existingSamePair) {
        existingSamePair.level = 2;
        this.state.metrics.pactsUpgradedLvl2 += 1;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_cards',
          player,
          'Pacto mejorado a Nivel 2',
          `${player.label} y ${plan.partner.label} mejoran "${card.displayName}" a Nivel 2 (+${existingSamePair.lvl2} ${existingSamePair.incomeResource}/ronda).`,
          [
            ...this.logger.snapshotSingle(player, beforeP),
            ...this.logger.snapshotSingle(plan.partner, beforeO),
          ],
        );
      } else {
        this.state.nextPactSeq += 1;
        this.state.metrics.pactsCreated += 1;
        const newPact: PactInstance = {
          uid: `pact_${this.state.nextPactSeq}`,
          cardId: def.id,
          name: def.name,
          incomeResource: incomeRes,
          lvl1,
          lvl2,
          level: 1,
          members: [player.id, plan.partner.id],
          blockedNextRound: [],
        };
        this.state.pacts.push(newPact);
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_cards',
          player,
          'Nuevo Pacto (Nivel 1)',
          `${player.label} (paga 1 ${plan.proposerResource}${plan.proposerExtraTax ? `+1 ${plan.proposerExtraTax}` : ''}) y ${plan.partner.label} (paga 1 ${plan.partnerResource}${plan.partnerExtraTax ? `+1 ${plan.partnerExtraTax}` : ''}) firman "${card.displayName}" (+${newPact.lvl1} ${newPact.incomeResource}/ronda).`,
          [
            ...this.logger.snapshotSingle(player, beforeP),
            ...this.logger.snapshotSingle(plan.partner, beforeO),
          ],
        );
      }
      this.triggerOnPlayPassives(player, card);
      this.emit();
      return 'resolved';
    }

    // 2. Plan B de Abogado picapleitos en Fase 2
    if (def.effect_code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
      discardCardFromHand(this.state, player, card.uid);
      recordCardStat(this.state, card.defId, 'played');
      player.roundFlags.ignoresCurrentEvent = true;
      const before = cloneResources(player.resources);
      gainResource(this.state, player, 'D', 1, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Plan B (Abogado picapleitos)',
        `${player.label} juega "${card.displayName}" en su turno: ignora el Evento del Sistema esta ronda y gana +1 D.`,
        this.logger.snapshotSingle(player, before),
      );
      this.triggerOnPlayPassives(player, card);
      this.emit();
      return 'resolved';
    }

    // 3. Puñalada trapera
    if (def.id === 'punalada_trapera') {
      return await this.resolvePunaladaInteractive(player, card);
    }

    // 4. Oportunidad (Bombilla)
    if (def.type === 'bombilla') {
      discardCardFromHand(this.state, player, card.uid);
      recordCardStat(this.state, card.defId, 'played');
      this.triggerOnPlayPassives(player, card);
      await this.resolveBombillaInteractive(player, card);
      this.emit();
      return 'resolved';
    }

    // 5. Perrería (Diablillo)
    if (def.type === 'diablillo') {
      const target = await this.choosePerreriaTargetInteractive(player, card);
      if (!target) return 'cancelled';
      discardCardFromHand(this.state, player, card.uid);
      recordCardStat(this.state, card.defId, 'played');
      this.triggerOnPlayPassives(player, card);
      await this.resolvePerreriaInteractive(player, target, card);
      this.emit();
      return 'resolved';
    }

    return 'resolved';
  }

  private triggerOnPlayPassives(player: PlayerState, card: CardInstance): void {
    const icon = card.def.icon;

    if (
      player.character.advantage.code === 'on_play_ocio_or_relaciones' &&
      !player.roundFlags.fiesteraBonusUsedThisRound &&
      (icon === 'ocio_salud' || icon === 'relaciones')
    ) {
      player.roundFlags.fiesteraBonusUsedThisRound = true;
      const before = cloneResources(player.resources);
      gainResource(this.state, player, 'TL', 1, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Ventaja (La Fiestera)',
        `${player.label} gana +1 TL por jugar carta de ${icon}.`,
        this.logger.snapshotSingle(player, before),
      );
    }

    if (
      icon === 'relaciones' &&
      hasHitoPassive(player, 'on_play_relaciones_gain_SM') &&
      !player.turnFlags.amigosSanosUsedThisTurn
    ) {
      player.turnFlags.amigosSanosUsedThisTurn = true;
      const before = cloneResources(player.resources);
      const bonusSM = getHitoPassiveValue(player, 'on_play_relaciones_gain_SM', 'value') || 1;
      gainResource(this.state, player, 'SM', bonusSM, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Hito (Círculo de amigos sanos)',
        `${player.label} gana +${bonusSM} SM por jugar carta de Relaciones.`,
        this.logger.snapshotSingle(player, before),
      );
    }

    if (
      icon === 'vivienda' &&
      hasHitoPassive(player, 'on_play_vivienda_gain_TL') &&
      !player.turnFlags.robotAspiradorUsedThisTurn
    ) {
      player.turnFlags.robotAspiradorUsedThisTurn = true;
      const before = cloneResources(player.resources);
      const bonusTL = getHitoPassiveValue(player, 'on_play_vivienda_gain_TL', 'value') || 1;
      gainResource(this.state, player, 'TL', bonusTL, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Hito (Robot aspirador)',
        `${player.label} gana +${bonusTL} TL por jugar carta de Vivienda.`,
        this.logger.snapshotSingle(player, before),
      );
    }

    if (
      icon === 'contratos' &&
      hasHitoPassive(player, 'on_play_contratos_gain_D') &&
      !player.turnFlags.certificadoDigitalUsedThisTurn
    ) {
      player.turnFlags.certificadoDigitalUsedThisTurn = true;
      const before = cloneResources(player.resources);
      const bonusD = getHitoPassiveValue(player, 'on_play_contratos_gain_D', 'value') || 1;
      gainResource(this.state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Hito (Certificado digital)',
        `${player.label} gana +${bonusD} D por jugar carta de Contratos.`,
        this.logger.snapshotSingle(player, before),
      );
    }
  }

  private async resolvePrimoLejanoInteractive(
    gainer: PlayerState,
    card: CardInstance,
    plannedD: number,
  ): Promise<number> {
    if (card.def.icon !== 'economia' || plannedD < 2) return plannedD;
    let remainingD = plannedD;
    const n = this.state.players.length;
    const startIdx = this.state.players.findIndex((p) => p.id === gainer.id);

    for (let offset = 1; offset < n; offset++) {
      if (remainingD < 2) break;
      const rival = this.state.players[(startIdx + offset) % n];
      const primoCards = rival.hand.filter(
        (c) => c.def.type === 'escudo' && c.def.effect_code === 'react_skim_economy_gain',
      );
      for (const primo of primoCards) {
        const minGain = Number(primo.def.params?.min_gain ?? 2);
        if (remainingD < minGain) break;
        const skim =
          remainingD >= 3
            ? Number(primo.def.params?.skim_3_plus ?? 2)
            : Number(primo.def.params?.skim_2 ?? 1);
        const actualSkim = Math.min(skim, remainingD);

        let usePrimo: boolean;
        if (this.isHuman(rival)) {
          usePrimo = await this.askHuman({
            kind: 'primo_lejano',
            player: rival,
            gainer,
            card,
            primoCard: primo,
            plannedD: remainingD,
            skimAmount: actualSkim,
          });
        } else {
          usePrimo = choosePrimoLejano(this.state, rival, primo, gainer, remainingD);
        }

        if (!usePrimo) break;

        discardCardFromHand(this.state, rival, primo.uid);
        recordCardStat(this.state, primo.defId, 'played');
        this.state.metrics.shieldsPlayed += 1;

        const before = cloneResources(rival.resources);
        gainResource(this.state, rival, 'D', actualSkim, { chooseOverflow: chooseOverflowResources });
        remainingD -= actualSkim;

        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'reaction',
          rival,
          'Reacción (Primo lejano)',
          `${rival.label} juega "${primo.displayName}" ante "${card.displayName}" de ${gainer.label}: se queda con ${actualSkim} D (a ${gainer.label} le quedan ${remainingD} D).`,
          this.logger.snapshotSingle(rival, before),
        );
        this.emit();
      }
    }

    return remainingD;
  }

  private async resolveBombillaInteractive(player: PlayerState, card: CardInstance): Promise<void> {
    const code = card.def.effect_code;
    const params = (card.def.params ?? {}) as Record<string, unknown>;
    const before = cloneResources(player.resources);

    const applyGains = async (gainObj: PartialResources, labelNote: string) => {
      const adjusted: PartialResources = { ...gainObj };
      if ((adjusted.D ?? 0) >= 2 && card.def.icon === 'economia') {
        adjusted.D = await this.resolvePrimoLejanoInteractive(player, card, adjusted.D!);
      }
      const res = await this.applyDeltaInteractive(player, adjusted, {
        source: 'card',
        contextLabel: card.displayName,
      });
      const overflowStr = Object.entries(res.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        `Oportunidad: ${card.displayName}`,
        `${player.label} resuelve "${card.displayName}"${labelNote ? ` (${labelNote})` : ''}.${overflowStr ? ` [${overflowStr}]` : ''}`,
        this.logger.snapshotSingle(player, before),
      );
    };

    if (code === 'gain') {
      await applyGains(params as PartialResources, '');
      return;
    }

    if (code === 'parasite_pact') {
      const pactId = String(params.pact_id ?? '');
      const exists = this.state.pacts.some((p) => p.cardId === pactId);
      const gainObj = (exists ? params.if_exists : params.else) as PartialResources;
      await applyGains(gainObj, exists ? `Pacto ${pactId} activo` : 'sin pacto activo');
      return;
    }

    if (code === 'parasite_matrimonio') {
      const hasMat = this.state.pacts.some((p) => p.cardId === 'matrimonio_conveniencia');
      if (hasMat) {
        await applyGains((params.if_exists as PartialResources) ?? { SM: 2 }, 'Matrimonio activo');
        return;
      }
      const drawn = drawCards(this.state, player, 1, this.rng, this.logger, 'turn_cards');
      const elseGain = { ...((params.else as PartialResources) ?? { SM: 1 }) };
      delete (elseGain as Record<string, unknown>).draw;
      await this.applyDeltaInteractive(player, elseGain, {
        source: 'card',
        contextLabel: card.displayName,
      });
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        `Oportunidad: ${card.displayName}`,
        `${player.label} juega "${card.displayName}" (sin Matrimonio activo): +1 SM y roba ${drawn} carta.`,
        this.logger.snapshotSingle(player, before),
      );
      return;
    }

    if (code === 'remote_market_buy_or_1_D') {
      const canBuy = canBuyMoreHitos(this.state, player);
      const bought = canBuy
        ? await this.resolveHitosMarketInteractive(player, {
            exactDiscount: false,
            maxPurchases: 1,
            sourceLabel: 'Chollo en Wallapop',
            isWallapop: true,
          })
        : 0;
      if (bought === 0) {
        gainResource(this.state, player, 'D', 1, { chooseOverflow: chooseOverflowResources });
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'turn_cards',
          player,
          `Oportunidad: ${card.displayName}`,
          `${player.label} no compra Hito${!canBuy ? ` (tope de ${getMaxHitosPerPlayer(this.state)} Hitos)` : ''} con Wallapop y gana +1 D.`,
          this.logger.snapshotSingle(player, before),
        );
      }
      return;
    }

    if (code === 'discard_1_for_2_D_else_1_D') {
      let chosenDiscardUid: string | null = null;
      if (player.hand.length > 0) {
        if (this.isHuman(player)) {
          chosenDiscardUid = await this.askHuman({
            kind: 'vinted_choice',
            player,
            card,
            cards: [...player.hand],
          });
        } else {
          chosenDiscardUid = sortCardsByRetentionValue(this.state, player, player.hand)[0].uid;
        }
      }

      if (chosenDiscardUid) {
        const cardToDiscard = player.hand.find((c) => c.uid === chosenDiscardUid);
        if (cardToDiscard) {
          discardCardFromHand(this.state, player, cardToDiscard.uid);
          recordCardStat(this.state, cardToDiscard.defId, 'discardedOther');
          await applyGains({ D: 2 }, `descarta "${cardToDiscard.displayName}"`);
          return;
        }
      }
      await applyGains({ D: 1 }, 'sin descartar carta');
      return;
    }

    if (code === 'dice_1d6') {
      const diceTable = formatDiceTableFromOutcomes(
        params as Record<string, PartialResources & { draw?: number }>,
      );
      const roll = await this.roll1d6Interactive(
        player,
        'turn_cards',
        card.displayName,
        (r) => {
          const out = lookupDiceRange(params, r);
          return !out || Object.values(out).some((v) => typeof v === 'number' && v < 0);
        },
        diceTable,
        `Carta de dado — ${card.displayName}`,
      );
      const outcome = lookupDiceRange(params, roll) ?? {};
      const { draw, ...resDelta } = outcome;
      const adjusted: PartialResources = { ...resDelta };
      if ((adjusted.D ?? 0) >= 2 && card.def.icon === 'economia') {
        adjusted.D = await this.resolvePrimoLejanoInteractive(player, card, adjusted.D!);
      }
      const res = await this.applyDeltaInteractive(player, adjusted, {
        source: 'card',
        contextLabel: card.displayName,
      });
      const overflowStr = Object.entries(res.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      let drawNote = '';
      if (draw && draw > 0) {
        const drawn = drawCards(this.state, player, draw, this.rng, this.logger, 'turn_cards');
        drawNote = `, roba ${drawn} carta(s)`;
      }
      const snap = this.logger.snapshotSingle(player, before);
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        `Oportunidad (Dado): ${card.displayName}`,
        `${player.label} tira 1d6 y saca ${roll}${drawNote}.${overflowStr ? ` [${overflowStr}]` : ''}`,
        snap,
      );
      if (this.isHuman(player)) {
        const deltas = this.extractDeltas(snap);
        const deltaText =
          deltas.length > 0
            ? deltas.map((d) => `${d.diff > 0 ? '+' : ''}${d.diff} ${RESOURCE_LABELS[d.key]}`).join(', ')
            : 'Sin cambio de recursos';
        await this.askHuman({
          kind: 'dice_outcome',
          player,
          title: card.displayName,
          diceValue: roll,
          diceTable,
          outcomeText: `Has sacado un ${roll}: ${deltaText}${drawNote}.${overflowStr ? ` (${overflowStr})` : ''}`,
          deltas,
        });
      }
      return;
    }

    if (code === 'mutual_SF_and_self_SM') {
      const rivals = this.state.players.filter((p) => p.id !== player.id);
      let partner: PlayerState | null = null;
      let bonus: 'SF' | 'TL' = 'SF';

      if (this.isHuman(player) && rivals.length > 0) {
        const resp = await this.askHuman({
          kind: 'gimbros_choice',
          player,
          card,
          rivals,
        });
        partner = rivals.find((r) => r.id === resp.partnerId) ?? rivals[0];
        bonus = resp.bonus;
      } else if (rivals.length > 0) {
        const n = this.state.players.length;
        const pIdx = this.state.players.findIndex((p) => p.id === player.id);
        let bestPartner = rivals[0];
        let bestScore = Infinity;
        for (let offset = 1; offset < n; offset++) {
          const r = this.state.players[(pIdx + offset) % n];
          const s = r.resources.D + r.resources.TL + r.resources.SM + r.hitos.length * 4;
          if (s < bestScore) {
            bestScore = s;
            bestPartner = r;
          }
        }
        partner = bestPartner;
        const w = getResourceWeights(this.state, player);
        const sfUseful =
          !isSfHealingBlocked(this.state, player) ||
          player.resources.SF >= this.state.data.config.sf_cap;
        bonus = sfUseful && w.SF >= w.TL ? 'SF' : 'TL';
      }

      const selfDelta: PartialResources = { [bonus]: 1, SM: 1 };
      await this.applyDeltaInteractive(player, selfDelta, {
        source: 'card',
        contextLabel: card.displayName,
      });

      const snapshots = [...this.logger.snapshotSingle(player, before)];
      if (partner) {
        const partnerBefore = cloneResources(partner.resources);
        await this.gainResourceInteractive(partner, bonus, 1, card.displayName);
        snapshots.push(...this.logger.snapshotSingle(partner, partnerBefore));
      }

      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        `Oportunidad: ${card.displayName}`,
        `${player.label} y ${partner ? partner.label : 'nadie'} ganan +1 ${bonus}; ${player.label} gana además +1 SM.`,
        snapshots,
      );
    }
  }

  private async choosePerreriaTargetInteractive(
    attacker: PlayerState,
    card: CardInstance,
  ): Promise<PlayerState | null> {
    const code = card.def.effect_code;
    const rivals = this.state.players.filter((p) => p.id !== attacker.id);
    if (rivals.length === 0) return null;

    let candidates = rivals;
    if (code === 'richest_rival_lose') {
      const maxD = Math.max(...rivals.map((p) => p.resources.D));
      candidates = rivals.filter((p) => p.resources.D === maxD);
    } else if (code === 'block_pact_income_others_else_discard_1') {
      const foreignPacts = this.state.pacts.filter((p) => !p.members.includes(attacker.id));
      const pactMemberIds = new Set(foreignPacts.flatMap((p) => p.members));
      const pactRivals = rivals.filter((r) => pactMemberIds.has(r.id));
      if (pactRivals.length > 0) candidates = pactRivals;
    }

    if (candidates.length === 1) return candidates[0];

    if (this.isHuman(attacker)) {
      const targetId = await this.askHuman({
        kind: 'choose_target',
        player: attacker,
        card,
        candidates,
        prompt: `Elige objetivo para "${card.displayName}"`,
      });
      return candidates.find((c) => c.id === targetId) ?? candidates[0];
    }

    return chooseBestAttackTarget(this.state, attacker, candidates);
  }

  private async resolvePerreriaStackInteractive(
    initialAttacker: PlayerState,
    initialTarget: PlayerState,
    card: CardInstance,
    isPunaladaPlanB = false,
  ): Promise<{
    cancelled: boolean;
    finalAttacker: PlayerState;
    finalTarget: PlayerState;
    reboundCount: number;
    hadShieldWindow: boolean;
  }> {
    let currentAttacker = initialAttacker;
    let currentTarget = initialTarget;
    let reboundCount = 0;
    const chainHistory: ReboundChainStep[] = [
      {
        actorLabel: initialAttacker.label,
        targetLabel: initialTarget.label,
        cardName: card.displayName,
        kind: 'attack',
      },
    ];

    for (let depth = 0; depth < 100; depth++) {
      if (card.def.icon === 'vivienda' && hasHitoPassive(currentTarget, 'immune_vivienda_all')) {
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'reaction',
          currentTarget,
          'Inmunidad pasiva',
          `${currentTarget.label} ignora "${card.displayName}" gracias a Piso en propiedad.`,
        );
        return {
          cancelled: true,
          finalAttacker: currentAttacker,
          finalTarget: currentTarget,
          reboundCount,
          hadShieldWindow: false,
        };
      }

      const legalShields = getLegalShieldsForPerreria(currentTarget, card, isPunaladaPlanB);
      if (legalShields.length === 0) {
        return {
          cancelled: false,
          finalAttacker: currentAttacker,
          finalTarget: currentTarget,
          reboundCount,
          hadShieldWindow: false,
        };
      }

      let chosen: CardInstance | null = null;
      if (this.isHuman(currentTarget)) {
        const uid = await this.askHuman({
          kind: 'perreria_shield',
          player: currentTarget,
          attacker: currentAttacker,
          card,
          candidates: legalShields,
          reboundCount,
          isPunaladaPlanB,
          chainHistory: [...chainHistory],
        });
        chosen = uid ? legalShields.find((c) => c.uid === uid) ?? null : null;
      } else {
        chosen = chooseShieldForThreat(this.state, currentTarget, legalShields, card.displayName, true);
      }

      if (!chosen) {
        return {
          cancelled: false,
          finalAttacker: currentAttacker,
          finalTarget: currentTarget,
          reboundCount,
          hadShieldWindow: true,
        };
      }

      discardCardFromHand(this.state, currentTarget, chosen.uid);
      recordCardStat(this.state, chosen.defId, 'played');
      this.state.metrics.shieldsPlayed += 1;

      const shieldCode = chosen.def.effect_code;

      if (shieldCode === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
        if (isPunaladaPlanB) {
          const detail = `${currentTarget.label} juega "${chosen.displayName}" y anula el Plan B de Puñalada trapera de ${currentAttacker.label}.`;
          this.logger.log(
            this.state.round,
            this.state.currentAge,
            'reaction',
            currentTarget,
            'Escudo (Anulación)',
            detail,
          );
          this.setSpotlight({
            actor: currentTarget,
            headline: `Escudo: ${chosen.displayName}`,
            detail,
            cards: [chosen],
            phase: 'reaction',
          });
          if (!this.isHuman(currentTarget)) await this.pauseBot(0.8);
          return {
            cancelled: true,
            finalAttacker: currentAttacker,
            finalTarget: currentTarget,
            reboundCount,
            hadShieldWindow: true,
          };
        }
        reboundCount += 1;
        this.state.metrics.reboundsTriggered += 1;
        const detail = `${currentTarget.label} juega "${chosen.displayName}" y devuelve la Puñalada trapera a ${currentAttacker.label} (rebote #${reboundCount}).`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'reaction',
          currentTarget,
          'Rebote (Abogado)',
          detail,
        );
        chainHistory.push({
          actorLabel: currentTarget.label,
          targetLabel: currentAttacker.label,
          cardName: chosen.displayName,
          kind: 'rebound',
        });
        this.setSpotlight({
          actor: currentTarget,
          headline: `Rebote #${reboundCount}: ${chosen.displayName}`,
          detail,
          cards: [chosen],
          targetLabel: currentAttacker.label,
          phase: 'reaction',
        });
        if (!this.isHuman(currentTarget)) await this.pauseBot(0.8);
        const nextTarget = currentAttacker;
        currentAttacker = currentTarget;
        currentTarget = nextTarget;
        continue;
      }

      if (shieldCode === 'react_rebound_perreria') {
        reboundCount += 1;
        this.state.metrics.reboundsTriggered += 1;
        const detail = `${currentTarget.label} juega "${chosen.displayName}" y rebota "${card.displayName}" hacia ${currentAttacker.label} (rebote #${reboundCount}).`;
        this.logger.log(
          this.state.round,
          this.state.currentAge,
          'reaction',
          currentTarget,
          'Rebote (Escudo)',
          detail,
        );
        chainHistory.push({
          actorLabel: currentTarget.label,
          targetLabel: currentAttacker.label,
          cardName: chosen.displayName,
          kind: 'rebound',
        });
        this.setSpotlight({
          actor: currentTarget,
          headline: `Rebote #${reboundCount}: ${chosen.displayName}`,
          detail,
          cards: [chosen],
          targetLabel: currentAttacker.label,
          phase: 'reaction',
        });
        if (!this.isHuman(currentTarget)) await this.pauseBot(0.8);
        const nextTarget = currentAttacker;
        currentAttacker = currentTarget;
        currentTarget = nextTarget;
        continue;
      }

      const before = cloneResources(currentTarget.resources);
      if (shieldCode === 'react_cancel_icon_and_gain' && chosen.def.params?.gain) {
        await this.applyDeltaInteractive(currentTarget, chosen.def.params.gain as PartialResources, {
          source: 'card',
          contextLabel: chosen.displayName,
        });
      }
      const snap = this.logger.snapshotSingle(currentTarget, before);
      const detail = `${currentTarget.label} juega "${chosen.displayName}" y anula "${card.displayName}" de ${currentAttacker.label}.`;
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'reaction',
        currentTarget,
        'Escudo (Anulación)',
        detail,
        snap,
      );
      this.setSpotlight({
        actor: currentTarget,
        headline: `Escudo: ${chosen.displayName}`,
        detail,
        cards: [chosen],
        snapshots: snap,
        phase: 'reaction',
      });
      if (!this.isHuman(currentTarget)) await this.pauseBot(0.8);
      return {
        cancelled: true,
        finalAttacker: currentAttacker,
        finalTarget: currentTarget,
        reboundCount,
        hadShieldWindow: true,
      };
    }

    return {
      cancelled: false,
      finalAttacker: currentAttacker,
      finalTarget: currentTarget,
      reboundCount,
      hadShieldWindow: false,
    };
  }

  private async resolvePerreriaInteractive(
    attacker: PlayerState,
    initialTarget: PlayerState,
    card: CardInstance,
  ): Promise<void> {
    const code = card.def.effect_code;
    const params = (card.def.params ?? {}) as Record<string, unknown>;

    const stack = await this.resolvePerreriaStackInteractive(attacker, initialTarget, card, false);
    if (stack.cancelled) return;

    const target = stack.finalTarget;
    const finalAttacker = stack.finalAttacker;
    const beforeTarget = cloneResources(target.resources);
    const beforeAttacker = cloneResources(finalAttacker.resources);
    let detail = '';

    if (code === 'target_lose') {
      await this.applyDeltaInteractive(target, params as PartialResources, { source: 'perreria' });
      detail = `${target.label} sufre "${card.displayName}" de ${finalAttacker.label}.`;
    } else if (code === 'target_lose_fallback') {
      const primary = params.primary as ResourceKey;
      const amount = Number(params.amount ?? 1);
      const fallback = params.fallback as ResourceKey;
      const fbAmount = Number(params.fallback_amount ?? 1);
      if (target.resources[primary] > 0) {
        await this.applyDeltaInteractive(target, { [primary]: -amount }, { source: 'perreria' });
        detail = `${target.label} pierde ${amount} ${primary} por "${card.displayName}".`;
      } else {
        await this.applyDeltaInteractive(target, { [fallback]: -fbAmount }, { source: 'perreria' });
        detail = `${target.label} tiene 0 ${primary} y pierde ${fbAmount} ${fallback} por "${card.displayName}".`;
      }
    } else if (code === 'target_pay_2_D_then_SM_else_keep_and_lose_1_SF') {
      if (target.resources.D + target.resources.SM >= 2) {
        const payD = Math.min(target.resources.D, 2);
        const paySM = 2 - payD;
        if (payD > 0) loseResource(target, 'D', payD);
        if (paySM > 0 && !hasHitoPassive(target, 'immune_perreria_SM_loss')) {
          loseResource(target, 'SM', paySM);
        }
        detail = `${target.label} paga ${payD} D y ${paySM} SM por "${card.displayName}".`;
      } else {
        loseResource(target, 'SF', 1);
        detail = `${target.label} no llega a 2 entre D y SM: conserva sus fichas y pierde 1 SF.`;
      }
    } else if (code === 'target_lose_2_SM_else_keep_and_lose_1_SF') {
      if (hasHitoPassive(target, 'immune_perreria_SM_loss')) {
        detail = `${target.label} es inmune a pérdida de SM por Voluntariado.`;
      } else if (target.resources.SM >= 2) {
        loseResource(target, 'SM', 2);
        detail = `${target.label} pierde 2 SM por "${card.displayName}".`;
      } else {
        loseResource(target, 'SF', 1);
        detail = `${target.label} tiene menos de 2 SM: conserva su SM y pierde 1 SF.`;
      }
    } else if (code === 'steal_1_D_else_target_lose_1_SM') {
      if (target.resources.D >= 1) {
        loseResource(target, 'D', 1);
        gainResource(this.state, finalAttacker, 'D', 1, { chooseOverflow: chooseOverflowResources });
        detail = `${target.label} entrega 1 D a ${finalAttacker.label} por Cena a escote.`;
      } else {
        if (!hasHitoPassive(target, 'immune_perreria_SM_loss')) {
          loseResource(target, 'SM', 1);
        }
        detail = `${target.label} tiene 0 D y pierde 1 SM por Cena a escote.`;
      }
    } else if (code === 'richest_rival_lose') {
      await this.applyDeltaInteractive(target, params as PartialResources, { source: 'perreria' });
      detail = `${target.label} (rival más rico) sufre "${card.displayName}".`;
    } else if (code === 'target_dice_1d6') {
      const diceTable = formatDiceTableFromOutcomes(
        params as Record<string, PartialResources & { draw?: number }>,
      );
      const roll = await this.roll1d6Interactive(
        finalAttacker,
        'turn_cards',
        `${card.displayName} (sobre ${target.label})`,
        (r) => r <= 2,
        diceTable,
        `Perrería de dado — ${card.displayName}`,
      );
      const outcome = lookupDiceRange(params, roll) ?? {};
      await this.applyDeltaInteractive(target, outcome, { source: 'perreria' });
      detail = `${finalAttacker.label} saca ${roll} en 1d6 con "${card.displayName}" sobre ${target.label}.`;
      if (this.isHuman(finalAttacker)) {
        const targetSnap = this.logger.snapshotSingle(target, beforeTarget);
        const deltas = this.extractDeltas(targetSnap);
        await this.askHuman({
          kind: 'dice_outcome',
          player: finalAttacker,
          title: `${card.displayName} (sobre ${target.label})`,
          diceValue: roll,
          diceTable,
          outcomeText: detail,
          deltas,
        });
      }
    } else if (code === 'block_pact_income_others_else_discard_1') {
      const targetPact = this.state.pacts.find(
        (p) => p.members.includes(target.id) && !p.members.includes(finalAttacker.id),
      );
      if (targetPact) {
        if (!targetPact.blockedNextRound.includes(target.id)) {
          targetPact.blockedNextRound.push(target.id);
        }
        detail = `${finalAttacker.label} bloquea el próximo cobro de "${targetPact.name}" para ${target.label}.`;
      } else if (target.hand.length > 0) {
        const worst = sortCardsByRetentionValue(this.state, target, target.hand)[0];
        discardCardFromHand(this.state, target, worst.uid);
        detail = `${target.label} no tiene Pactos ajenos y descarta "${worst.displayName}".`;
      } else {
        detail = `${target.label} no tiene Pactos ni cartas que descartar.`;
      }
    }

    if (target.character.weakness.code === 'on_perreria_or_pact_rejected') {
      if (!hasHitoPassive(target, 'immune_perreria_SM_loss')) {
        loseResource(target, 'SM', 1);
        detail += ` (Debilidad La Influencer: -1 SM adicional.)`;
      }
    }

    const snapshots = [...this.logger.snapshotSingle(target, beforeTarget)];
    if (finalAttacker.id !== target.id) {
      snapshots.push(...this.logger.snapshotSingle(finalAttacker, beforeAttacker));
    }

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'turn_cards',
      finalAttacker,
      `Perrería: ${card.displayName}`,
      detail,
      snapshots,
    );

    if (this.isHuman(target) && !stack.hadShieldWindow && finalAttacker.id !== target.id) {
      await this.askHuman({
        kind: 'attack_impact',
        player: target,
        attacker: finalAttacker,
        card,
        outcomeText: detail,
        deltas: this.extractDeltas(snapshots),
        noShieldNote: 'No tienes ningún Escudo compatible en mano para detener este ataque.',
      });
    }
  }

  private async resolvePunaladaInteractive(
    player: PlayerState,
    card: CardInstance,
  ): Promise<'resolved' | 'cancelled'> {
    const { betrayalPacts, planBTargets } = getLegalPunaladaOptions(this.state, player);
    if (betrayalPacts.length === 0 && planBTargets.length === 0) return 'cancelled';

    let mode: 'betray' | 'plan_b' = 'betray';
    let chosenPact: PactInstance | null = null;
    let chosenVictim: PlayerState | null = null;

    if (this.isHuman(player)) {
      const resp = await this.askHuman({
        kind: 'punalada_choice',
        player,
        card,
        betrayalPacts,
        planBTargets,
      });
      if (resp.mode === 'cancel') return 'cancelled';
      if (resp.mode === 'betray') {
        mode = 'betray';
        chosenPact = betrayalPacts.find((p) => p.uid === resp.pactUid) ?? betrayalPacts[0];
        const partnerId = chosenPact.members.find((id) => id !== player.id)!;
        chosenVictim = this.state.players.find((p) => p.id === partnerId)!;
      } else {
        mode = 'plan_b';
        const match =
          planBTargets.find(
            (t) => t.pact.uid === resp.pactUid && t.victim.id === resp.victimId,
          ) ?? planBTargets[0];
        chosenPact = match.pact;
        chosenVictim = match.victim;
      }
    } else {
      if (betrayalPacts.length > 0) {
        mode = 'betray';
        chosenPact = [...betrayalPacts].sort((a, b) => b.level - a.level)[0];
        const partnerId = chosenPact.members.find((id) => id !== player.id)!;
        chosenVictim = this.state.players.find((p) => p.id === partnerId)!;
      } else {
        mode = 'plan_b';
        const sorted = [...planBTargets].sort((a, b) => b.share - a.share);
        chosenPact = sorted[0].pact;
        chosenVictim = sorted[0].victim;
      }
    }

    discardCardFromHand(this.state, player, card.uid);
    recordCardStat(this.state, card.defId, 'played');
    this.triggerOnPlayPassives(player, card);

    if (mode === 'betray' && chosenPact && chosenVictim) {
      const stack = await this.resolvePerreriaStackInteractive(player, chosenVictim, card, false);
      if (stack.cancelled) return 'resolved';

      const winner = stack.finalAttacker;
      const expelled = stack.finalTarget;
      const beforeWinner = cloneResources(winner.resources);
      const beforeExpelled = cloneResources(expelled.resources);

      const wasLvl2 = chosenPact.level === 2;
      this.state.metrics.punaladasBetrayal += 1;
      chosenPact.members = [winner.id];
      chosenPact.level = 1;

      let stolenNote = 'sin robo adicional (Nivel 1)';
      if (wasLvl2) {
        const stealCount = Number(card.def.params?.lvl2_steal ?? 2);
        const stolenList: NormalResourceKey[] = [];
        for (let i = 0; i < stealCount; i++) {
          const stealCandidates = NORMAL_RESOURCES.filter((k) => expelled.resources[k] > 0);
          if (stealCandidates.length === 0) break;
          const w = getResourceWeights(this.state, winner);
          const pickKey = [...stealCandidates].sort((a, b) => w[b] - w[a])[0];
          loseResource(expelled, pickKey, 1);
          gainResource(this.state, winner, pickKey, 1, { chooseOverflow: chooseOverflowResources });
          stolenList.push(pickKey);
        }
        stolenNote =
          stolenList.length > 0
            ? `al ser Nivel 2, roba ${stolenList.length} recurso(s) normal(es): [${stolenList.join(', ')}]`
            : 'al ser Nivel 2, sin recursos normales que robar';
      }

      if (expelled.character.weakness.code === 'on_perreria_or_pact_rejected') {
        if (!hasHitoPassive(expelled, 'immune_perreria_SM_loss')) {
          loseResource(expelled, 'SM', 1);
        }
      }

      const punSnaps = [
        ...this.logger.snapshotSingle(winner, beforeWinner),
        ...this.logger.snapshotSingle(expelled, beforeExpelled),
      ];
      const punDetail = `${winner.label} expulsa a ${expelled.label} de "${chosenPact.name}" (queda en solitario a Nivel 1) y ${stolenNote}.`;
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        winner,
        'Puñalada trapera (Traición)',
        punDetail,
        punSnaps,
      );
      this.emit();
      if (this.isHuman(expelled) && !stack.hadShieldWindow && winner.id !== expelled.id) {
        await this.askHuman({
          kind: 'attack_impact',
          player: expelled,
          attacker: winner,
          card,
          outcomeText: punDetail,
          deltas: this.extractDeltas(punSnaps),
          noShieldNote: 'No tienes ningún Abogado picapleitos en mano para devolver esta Puñalada.',
        });
      }
      return 'resolved';
    }

    if (mode === 'plan_b' && chosenPact && chosenVictim) {
      const stack = await this.resolvePerreriaStackInteractive(player, chosenVictim, card, true);
      if (stack.cancelled) return 'resolved';

      const share = chosenPact.level === 2 ? chosenPact.lvl2 : chosenPact.lvl1;
      const resKey = chosenPact.incomeResource;
      const beforeAtt = cloneResources(player.resources);
      const beforeVic = cloneResources(chosenVictim.resources);

      this.state.metrics.punaladasPlanB += 1;
      const actualStolen = loseResource(chosenVictim, resKey, share);
      if (actualStolen > 0) {
        gainResource(this.state, player, resKey, actualStolen, {
          chooseOverflow: chooseOverflowResources,
        });
      }
      if (chosenVictim.character.weakness.code === 'on_perreria_or_pact_rejected') {
        if (!hasHitoPassive(chosenVictim, 'immune_perreria_SM_loss')) {
          loseResource(chosenVictim, 'SM', 1);
        }
      }

      const planBSnaps = [
        ...this.logger.snapshotSingle(player, beforeAtt),
        ...this.logger.snapshotSingle(chosenVictim, beforeVic),
      ];
      const planBDetail = `${player.label} aplica Plan B sobre "${chosenPact.name}" de ${chosenVictim.label} y roba ${actualStolen} ${resKey}.`;
      this.logger.log(
        this.state.round,
        this.state.currentAge,
        'turn_cards',
        player,
        'Puñalada trapera (Plan B)',
        planBDetail,
        planBSnaps,
      );
      this.emit();
      if (this.isHuman(chosenVictim) && !stack.hadShieldWindow && player.id !== chosenVictim.id) {
        await this.askHuman({
          kind: 'attack_impact',
          player: chosenVictim,
          attacker: player,
          card,
          outcomeText: planBDetail,
          deltas: this.extractDeltas(planBSnaps),
          noShieldNote: 'No tienes ningún Abogado picapleitos en mano para anular este robo.',
        });
      }
    }

    return 'resolved';
  }

  // ==================== FASE 2.3: FIN DE TURNO ====================

  private async resolveTurnEndInteractive(player: PlayerState): Promise<void> {
    const maxD = Number(player.character.advantage.max_D ?? 1);
    const isPerroflautaLowD =
      player.character.advantage.code === 'draw_2_if_low_D' && player.resources.D <= maxD;
    const drawAmt = isPerroflautaLowD ? 2 : 1;
    const drawn = drawCards(this.state, player, drawAmt, this.rng, this.logger, 'turn_end');

    const handLimit = getHandLimit(this.state, player);
    const discardedNames: string[] = [];

    if (this.isHuman(player)) {
      while (player.hand.length > handLimit) {
        const mustDiscard = player.hand.length - handLimit;
        const resp = await this.askHuman({
          kind: 'turn_end_discard',
          player,
          handLimit,
          mustDiscard,
          canUseHuerto: canUseHuertoNow(this.state, player),
        });
        if (resp.kind === 'huerto') {
          this.executeHuertoUrbano(player, resp.cardUid, 'turn_end');
          continue;
        }
        for (const uid of resp.cardUids.slice(0, mustDiscard)) {
          const cardObj = player.hand.find((c) => c.uid === uid);
          if (cardObj) {
            discardCardFromHand(this.state, player, cardObj.uid);
            recordCardStat(this.state, cardObj.defId, 'discardedHandLimit');
            discardedNames.push(cardObj.displayName);
          }
        }
      }
    } else {
      // Bot Huerto urbano si conviene
      if (canUseHuertoNow(this.state, player)) {
        const w = getResourceWeights(this.state, player);
        const overLimit = player.hand.length > handLimit;
        const sfThresh = this.state.data.config.sf_retirement_threshold;
        if (overLimit || player.resources.SF < sfThresh + 1 || w.SF >= 1.4) {
          const worst = sortCardsByRetentionValue(this.state, player, player.hand)[0];
          this.executeHuertoUrbano(player, worst.uid, 'turn_end');
        }
      }
      while (player.hand.length > handLimit) {
        const worst = sortCardsByRetentionValue(this.state, player, player.hand)[0];
        discardCardFromHand(this.state, player, worst.uid);
        recordCardStat(this.state, worst.defId, 'discardedHandLimit');
        discardedNames.push(worst.displayName);
      }
    }

    this.logger.log(
      this.state.round,
      this.state.currentAge,
      'turn_end',
      player,
      'Fin de turno',
      `${player.label} roba ${drawn} carta(s)${isPerroflautaLowD ? ` (La Perroflauta D<=${maxD})` : ''}. Mano: ${player.hand.length}/${handLimit}.${discardedNames.length > 0 ? ` Descarta por límite: ${discardedNames.join(', ')}.` : ''} Estado: ${formatResources(player.resources)}.`,
    );
    this.emit();
  }

  // ==================== PUNTUACIÓN FINAL (65 AÑOS) ====================

  private async computeFinalScoringInteractive(): Promise<PlayerScoreBreakdown[]> {
    this.state.isEndgame = true;
    this.state.currentAge = this.state.data.meta.retirement_age;
    const endRound = this.state.data.meta.rounds;
    const hasEndAging = this.state.data.config.aging_rounds.includes('end_8');

    const preAgingByPlayer = new Map<number, ReturnType<typeof cloneResources>>();
    const savedByPlayer = new Map<number, boolean>();
    const pensionMovesByPlayer = new Map<number, string[]>();

    // Paso 1: Envejecimiento final si aplica (v1.0)
    for (const player of this.state.players) {
      const before = cloneResources(player.resources);
      preAgingByPlayer.set(player.id, before);
      let saved = false;
      if (hasEndAging) {
        if (player.character.advantage.code === 'aging_save_1d6') {
          const successOn = (player.character.advantage.success_on as number[]) ?? [5, 6];
          const roll = this.rng.rollDie(6);
          if (successOn.includes(roll)) saved = true;
          else loseResource(player, 'SF', 1);
        } else {
          loseResource(player, 'SF', 1);
        }
      }
      savedByPlayer.set(player.id, saved);
    }

    // Paso 2: Plan de pensiones privado
    for (const player of this.state.players) {
      if (hasHitoPassive(player, 'endgame_reallocate_normal')) {
        const amount = getHitoPassiveValue(player, 'endgame_reallocate_normal', 'amount') || 2;
        const before = cloneResources(player.resources);

        if (this.isHuman(player)) {
          const nextRes = await this.askHuman({
            kind: 'pension_reallocate',
            player,
            maxMoves: amount,
            initialResources: cloneResources(player.resources),
          });
          player.resources = cloneResources(nextRes);
          const diffs = NORMAL_RESOURCES.filter((k) => nextRes[k] !== before[k]).map(
            (k) => `${k}: ${before[k]}->${nextRes[k]}`,
          );
          pensionMovesByPlayer.set(player.id, diffs);
          this.logger.log(
            endRound,
            this.state.currentAge,
            'scoring',
            player,
            'Paso 2: Plan de pensiones privado',
            diffs.length > 0
              ? `${player.label} reasigna fichas: ${diffs.join(', ')}.`
              : `${player.label} mantiene sus fichas sin cambios.`,
            this.logger.snapshotSingle(player, before),
          );
        } else {
          const { bestResources, moves } = optimizePensionReallocation(this.state, player, amount);
          player.resources = bestResources;
          pensionMovesByPlayer.set(player.id, moves);
          this.logger.log(
            endRound,
            this.state.currentAge,
            'scoring',
            player,
            'Paso 2: Plan de pensiones privado',
            moves.length > 0
              ? `${player.label} reasigna fichas: ${moves.join(', ')}.`
              : `${player.label} mantiene sus fichas sin cambios.`,
            this.logger.snapshotSingle(player, before),
          );
        }
      } else {
        pensionMovesByPlayer.set(player.id, []);
      }
    }

    // Pasos 3-5: Evaluación exacta con evaluatePlayerScore
    const breakdowns: PlayerScoreBreakdown[] = this.state.players.map((player) => {
      const ev = evaluatePlayerScore(this.state, player, player.resources, this.state.pacts);
      this.logger.log(
        endRound,
        this.state.currentAge,
        'scoring',
        player,
        'Puntuación final',
        `${player.label} (${player.character.name} | Sueño: ${player.dream.name}): Recursos=${ev.resourcePoints}, Hitos=${ev.hitosPointsFinal} (+${ev.hogarBonusPoints} Hogar), Objetivo=${ev.objectiveMet ? `+${ev.objectiveBonusPoints}` : '0'}, Penalización SF=-${ev.sfPenaltyFinal} -> TOTAL ${ev.totalScore} pts.`,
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

    breakdowns.sort(compareScoreBreakdowns);

    breakdowns.forEach((b, idx) => {
      b.rank = idx + 1;
      b.isWinner = idx === 0;
    });

    return breakdowns;
  }
}
