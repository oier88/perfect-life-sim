export type ResourceKey = 'D' | 'TL' | 'SM' | 'SF';
export type NormalResourceKey = 'D' | 'TL' | 'SM';
export type CardIcon = 'contratos' | 'economia' | 'vivienda' | 'ocio_salud' | 'relaciones';
export type CardType = 'pacto' | 'diablillo' | 'escudo' | 'bombilla';

export type Resources = Record<ResourceKey, number>;
export type PartialResources = Partial<Record<ResourceKey, number>>;

export interface GameMeta {
  game: string;
  version: string;
  players: { min: number; max: number };
  rounds: number;
  ages: number[];
  retirement_age: number;
}

export interface GameConfig {
  starting_resources: Resources;
  starting_hand_size: number;
  base_hand_limit: number;
  sf_cap: number;
  sf_overflow_ratio: number;
  sf_retirement_threshold: number;
  aging_rounds: Array<number | string>;
  event_start_round: number;
  hitos_market_size: number;
  dice_movement: string;
  combo_rules: {
    allowed_sizes: number[];
    size_3_draw_bonus: number;
  };
  rotate_starting_player_min_players?: number;
  dream_draft_draw?: number;
  two_player_removed_dreams?: string[];
  max_hitos_per_player?: number;
  max_hitos_per_market_visit?: number;
}

export interface BoardSpaceDef {
  index: number;
  number: number;
  name: string;
  type: 'corner' | 'exchange' | 'dice';
  icon?: CardIcon;
  effect_code?: string;
  params: Record<string, unknown>;
}

export interface CharacterEffectDef {
  code: string;
  [key: string]: unknown;
}

export interface CharacterDef {
  id: string;
  name: string;
  starting_override?: Resources;
  advantage: CharacterEffectDef;
  weakness: CharacterEffectDef;
}

export interface SecretDreamDef {
  id: string;
  name: string;
  multipliers: {
    D?: number;
    TL?: number;
    SM?: number;
    SF?: number;
    hitos_pts?: number;
    lowest_normal?: number;
    hogar_bonus_each?: number;
  };
  objective: {
    code: string;
    count?: number;
    min_hitos?: number;
    value?: number;
    req?: Partial<Record<NormalResourceKey, number>>;
    lvl1_pts?: number;
    lvl2_pts?: number;
    tiers?: Array<{ count: number; pts: number }>;
  };
  bonus_pts: number;
  min_players?: number;
}

export interface HitoDef {
  id: string;
  name: string;
  level: number;
  tags: string[];
  cost: Partial<Record<NormalResourceKey, number>>;
  pts: number;
  on_buy: (PartialResources & { draw?: number; no_overflow?: boolean }) | null;
  passive: {
    code: string;
    [key: string]: unknown;
  };
}

export interface SystemEventDef {
  id: string;
  name: string;
  icon: CardIcon;
  negative: boolean;
  effect_code: string;
  options?: PartialResources[];
  pay_options?: PartialResources[];
  loss?: PartialResources;
  gain?: PartialResources;
  amount?: number;
}

export interface CardDef {
  id: string;
  name: string;
  icon: CardIcon;
  type: CardType;
  copies: number;
  variants?: string[];
  effect_code?: string;
  params?: Record<string, unknown>;
}

export interface GameData {
  meta: GameMeta;
  config: GameConfig;
  board: BoardSpaceDef[];
  characters: CharacterDef[];
  secret_dreams: SecretDreamDef[];
  hitos: HitoDef[];
  system_events: SystemEventDef[];
  main_deck: CardDef[];
}

export interface CardInstance {
  uid: string;
  defId: string;
  displayName: string;
  def: CardDef;
}

export interface PactInstance {
  uid: string;
  cardId: string;
  name: string;
  incomeResource: NormalResourceKey;
  lvl1: number;
  lvl2: number;
  level: 1 | 2;
  members: number[];
  /** Player IDs blocked from collecting this pact's income in the next Phase 1 */
  blockedNextRound: number[];
}

export interface PlayerRoundFlags {
  criptobroUsedThisRound: boolean;
  amigoRataUsedThisRound: boolean;
  influencerBonusUsedThisRound: boolean;
  fiesteraBonusUsedThisRound: boolean;
  huertoUsedThisRound: boolean;
  vecinoPaquetesUsedThisRound: boolean;
  ignoresCurrentEvent: boolean;
}

export interface PlayerTurnFlags {
  rerollUsedThisTurn: boolean;
  movementModUsedThisTurn: boolean;
  amigosSanosUsedThisTurn: boolean;
  robotAspiradorUsedThisTurn: boolean;
  certificadoDigitalUsedThisTurn: boolean;
  teletrabajoUsedThisTurn: boolean;
}

export interface PlayerState {
  id: number;
  label: string;
  character: CharacterDef;
  dream: SecretDreamDef;
  position: number;
  resources: Resources;
  hand: CardInstance[];
  hitos: HitoDef[];
  roundFlags: PlayerRoundFlags;
  turnFlags: PlayerTurnFlags;
}

export interface ResourceChangeSnapshot {
  playerId: number;
  playerLabel: string;
  before: Resources;
  after: Resources;
}

export type AuditPhase =
  | 'setup'
  | 'system'
  | 'turn_move'
  | 'turn_market'
  | 'turn_board'
  | 'turn_cards'
  | 'reaction'
  | 'turn_end'
  | 'scoring';

export interface AuditLogEntry {
  seq: number;
  round: number;
  age: number;
  phase: AuditPhase;
  actorId: number | null;
  actorLabel: string;
  action: string;
  detail: string;
  changes?: ResourceChangeSnapshot[];
}

export interface CardUsageStats {
  played: number;
  discarded2to1: number;
  discardedHandLimit: number;
  discardedOther: number;
}

export interface DeepAuditTelemetry {
  peakResources: Array<{ D: number; TL: number; SM: number }>;
  sfOverflowCount: number[];
  draftOfferedByDream: Record<string, number>;
  draftChosenByDream: Record<string, number>;
  maxSimultaneousPactsPerPlayer: number[];
  maxSimultaneousPactsTable: number;
  soloPactThenNewSharedSameType: number;
  maxReboundChainAbogado: number;
  maxReboundChainPerreria: number;
  cardPhaseActions: {
    single: number;
    combo2: number;
    combo3: number;
    discard: number;
    pass: number;
  };
  boardExchangeChoices: {
    exchange: number;
    planBResource: number;
    planBDraw: number;
  };
  hitosOwnedByPlayer?: string[][];
}

export interface GameMetrics {
  pactsCreated: number;
  pactsUpgradedLvl2: number;
  punaladasBetrayal: number;
  punaladasPlanB: number;
  shieldsPlayed: number;
  reboundsTriggered: number;
  combos2: number;
  combos3: number;
  hitosBoughtById: Record<string, number>;
  deckReshuffles: number;
  deckCompletelyEmptyEvents: number;
  /** Primera ronda en la que hitosDeck queda en 0 (no quedan hitos para reponer el escaparate) */
  hitosDeckEmptyRound: number | null;
  /** Primera ronda en la que se compran los 16 hitos (mazo y escaparate vacíos) */
  hitosAllBoughtRound: number | null;
  /** Telemetría opcional por ID de carta (activa solo cuando trackCardStats = true) */
  cardStats?: Record<string, CardUsageStats>;
  /** Telemetría profunda opcional para auditoría masiva (activa solo cuando deepTelemetry = true) */
  deepTelemetry?: DeepAuditTelemetry;
}

export interface PlayerScoreBreakdown {
  playerId: number;
  playerLabel: string;
  characterId: string;
  characterName: string;
  dreamId: string;
  dreamName: string;
  resourcesBeforeEndAging: Resources;
  endAgingSaved: boolean;
  pensionMoves: string[];
  finalResources: Resources;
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
  totalScore: number;
  activePactsCount: number;
  sharedPactsCount: number;
  maxSharedPactLevel: number;
  hitoIds: string[];
  rank: number;
  isWinner: boolean;
}

export interface GameResult {
  seed: string;
  playerCount: number;
  winnerId: number;
  winnerLabel: string;
  scores: PlayerScoreBreakdown[];
  metrics: GameMetrics;
  logs: AuditLogEntry[];
}

export interface GameState {
  data: GameData;
  seed: string;
  round: number;
  currentAge: number;
  players: PlayerState[];
  mainDeck: CardInstance[];
  discardPile: CardInstance[];
  hitosDeck: HitoDef[];
  hitosMarket: HitoDef[];
  eventDeck: SystemEventDef[];
  activeEvent: SystemEventDef | null;
  pacts: PactInstance[];
  metrics: GameMetrics;
  nextPactSeq: number;
  /** True while resolving round 8 end aging */
  isEndgame: boolean;
}
