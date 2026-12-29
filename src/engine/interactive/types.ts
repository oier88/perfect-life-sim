import type {
  BoardSpaceDef,
  CardInstance,
  GameState,
  HitoDef,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerScoreBreakdown,
  PlayerState,
  ResourceKey,
  Resources,
  SecretDreamDef,
  SystemEventDef,
} from '../types';
import type { ComputedHitoCost, PactProposalPlan } from '../bot';

export type GameSpeed = 'step' | 'slow' | 'normal' | 'fast' | 'instant';

export const SPEED_DELAY_MS: Record<GameSpeed, number> = {
  step: 0,
  slow: 1800,
  normal: 1100,
  fast: 450,
  instant: 0,
};

export interface ReboundChainStep {
  actorLabel: string;
  targetLabel: string;
  cardName: string;
  kind: 'attack' | 'rebound';
}

export interface SpotlightDelta {
  playerLabel: string;
  key: ResourceKey;
  diff: number;
}

export interface SpotlightAction {
  actorId: number | null;
  actorLabel: string;
  headline: string;
  detail: string;
  cards?: CardInstance[];
  targetLabel?: string;
  deltas: SpotlightDelta[];
  phase: string;
  timestamp: number;
}

export interface CardTextVariant {
  name: string;
  copies: number;
  flavor: string;
}

export interface CardTextEntry {
  name: string;
  mechanic: string;
  flavor?: string;
  badge?: string;
  variants?: CardTextVariant[];
}

export interface CardTextsData {
  meta: {
    game: string;
    version: string;
    language: string;
    unique_cards: number;
    physical_cards: number;
  };
  characters: Record<string, CardTextEntry>;
  secret_dreams: Record<string, CardTextEntry>;
  hitos: Record<string, CardTextEntry>;
  system_events: Record<string, CardTextEntry>;
  main_deck: Record<string, CardTextEntry>;
}

export interface HumanSeatConfig {
  seatId: number;
  name: string;
  characterId?: string;
}

export interface InteractiveGameConfig {
  playerCount: number;
  seed: string;
  humanCharacterId?: string; // undefined => random
  humanPlayerId?: number; // default 0
  humanConfigs?: HumanSeatConfig[];
  speed: GameSpeed;
}

export interface HitoPaymentChoice {
  cost: Record<NormalResourceKey, number>;
  usedHippieSub?: NormalResourceKey;
  savedBreakdown: PartialResources;
}

export interface MarketBuyOption {
  hito: HitoDef;
  marketIndex: number;
  computed: ComputedHitoCost;
  banned: boolean;
  baseCost: Record<NormalResourceKey, number>;
  discountsCount: number;
  discountSources: string[];
  legalCosts: HitoPaymentChoice[];
}

export interface BoardModOption {
  mod: -1 | 0 | 1;
  steps: number;
  targetSpace: BoardSpaceDef;
  passesMarket: boolean;
  exactMarket: boolean;
}

export type DecisionRequest =
  | {
      kind: 'draft_dream';
      player: PlayerState;
      candidates: SecretDreamDef[];
    }
  | {
      kind: 'event_shield';
      player: PlayerState;
      event: SystemEventDef;
      candidates: CardInstance[];
    }
  | {
      kind: 'event_payment';
      player: PlayerState;
      event: SystemEventDef;
      options: PartialResources[];
      canUseRata: boolean;
    }
  | {
      kind: 'event_crisis_card';
      player: PlayerState;
      event: SystemEventDef;
      reason: 'crisis_pass' | 'derrama_discard';
      cards: CardInstance[];
    }
  | {
      kind: 'optional_criptobro';
      player: PlayerState;
    }
  | {
      kind: 'strike_movement';
      player: PlayerState;
      event: SystemEventDef;
      canPayD: boolean;
      canPayTL: boolean;
      canUseRata: boolean;
    }
  | {
      kind: 'roll_dice';
      player: PlayerState;
      diceCount: 1 | 2;
      contextLabel: string;
      sourceTitle?: string;
      diceTable?: string[];
    }
  | {
      kind: 'reroll_die';
      player: PlayerState;
      dice: number[];
      contextLabel: string;
      /** For movement (2 dice), human picks die index 0 or 1, or null to keep */
      isMovement: boolean;
    }
  | {
      kind: 'movement_mod';
      player: PlayerState;
      baseSteps: number;
      options: BoardModOption[];
    }
  | {
      kind: 'market_buy';
      player: PlayerState;
      sourceLabel: string;
      exactDiscountActive: boolean;
      boughtSoFar: number;
      maxPerVisit: number;
      maxPerPlayer: number;
      options: MarketBuyOption[];
      isWallapop?: boolean;
    }
  | {
      kind: 'board_exchange';
      player: PlayerState;
      space: BoardSpaceDef;
      pay: PartialResources;
      effectivePay: PartialResources;
      gain: PartialResources;
      canExchange: boolean;
      canUseRata: boolean;
      econBlocked: boolean;
      freeSfGym: boolean;
      planBMode: 'tile_resource' | 'any_normal';
      tileResource: ResourceKey;
      sfHealingBlocked: boolean;
    }
  | {
      kind: 'board_hacienda';
      player: PlayerState;
      taxD: number;
      canUseRata: boolean;
      hasMoney: boolean;
    }
  | {
      kind: 'board_crisis40';
      player: PlayerState;
      maxSwaps: number;
      altDraw: number;
    }
  | {
      kind: 'board_loteria';
      player: PlayerState;
      costD: number;
      canUseRata: boolean;
      canAfford: boolean;
    }
  | {
      kind: 'card_phase';
      player: PlayerState;
      rejectedPactUids: string[];
      canUseHuerto: boolean;
      canUseCriptobro: boolean;
      discardRatio: 1 | 2;
    }
  | {
      kind: 'choose_target';
      player: PlayerState;
      card: CardInstance;
      candidates: PlayerState[];
      prompt: string;
    }
  | {
      kind: 'propose_pact';
      player: PlayerState;
      card: CardInstance;
      proposals: Array<PactProposalPlan & { isUpgradeLvl2?: boolean }>;
      partnerReasons?: Array<{ partnerLabel: string; reason: string }>;
    }
  | {
      kind: 'respond_pact';
      player: PlayerState;
      proposer: PlayerState;
      card: CardInstance;
      plan: PactProposalPlan;
      incomeResource: NormalResourceKey;
      lvl1: number;
      lvl2: number;
      isUpgradeLvl2?: boolean;
    }
  | {
      kind: 'punalada_choice';
      player: PlayerState;
      card: CardInstance;
      betrayalPacts: PactInstance[];
      planBTargets: Array<{ pact: PactInstance; victim: PlayerState; share: number }>;
    }
  | {
      kind: 'vinted_choice';
      player: PlayerState;
      card: CardInstance;
      cards: CardInstance[];
    }
  | {
      kind: 'gimbros_choice';
      player: PlayerState;
      card: CardInstance;
      rivals: PlayerState[];
    }
  | {
      kind: 'perreria_shield';
      player: PlayerState;
      attacker: PlayerState;
      card: CardInstance;
      candidates: CardInstance[];
      reboundCount: number;
      isPunaladaPlanB: boolean;
      chainHistory: ReboundChainStep[];
    }
  | {
      kind: 'primo_lejano';
      player: PlayerState;
      gainer: PlayerState;
      card: CardInstance;
      primoCard: CardInstance;
      plannedD: number;
      skimAmount: number;
    }
  | {
      kind: 'overflow_resource';
      player: PlayerState;
      amount: number;
      contextLabel: string;
    }
  | {
      kind: 'turn_end_discard';
      player: PlayerState;
      handLimit: number;
      mustDiscard: number;
      canUseHuerto: boolean;
    }
  | {
      kind: 'pension_reallocate';
      player: PlayerState;
      maxMoves: number;
      initialResources: Resources;
    }
  | {
      kind: 'round_summary';
      player: PlayerState;
      round: number;
      age: number;
      isAgingRound: boolean;
      agingLines: string[];
      event: SystemEventDef | null;
      immunitySources: string[];
      pactIncomeLines: string[];
    }
  | {
      kind: 'dice_outcome';
      player: PlayerState;
      title: string;
      diceValue: number;
      diceTable: string[];
      outcomeText: string;
      deltas: SpotlightDelta[];
    }
  | {
      kind: 'attack_impact';
      player: PlayerState;
      attacker: PlayerState;
      card: CardInstance;
      outcomeText: string;
      deltas: SpotlightDelta[];
      noShieldNote: string;
    }
  | {
      kind: 'notice';
      player: PlayerState;
      title: string;
      message: string;
      bullets?: string[];
      tone?: 'info' | 'warn';
      card?: CardInstance;
    };

export type CardPhaseHumanAction =
  | { kind: 'play_single'; cardUid: string }
  | { kind: 'play_combo'; cardUids: string[] }
  | { kind: 'discard_draw'; cardUids: string[] }
  | { kind: 'use_huerto'; cardUid: string }
  | { kind: 'use_criptobro' }
  | { kind: 'pass' };

export type MarketBuyResponse =
  | number
  | {
      marketIndex: number;
      chosenCost?: Record<NormalResourceKey, number>;
      usedHippieSub?: NormalResourceKey;
    }
  | null;

export interface DecisionResponseMap {
  draft_dream: string; // dream id
  event_shield: string | null; // card uid or null
  event_payment: { optionIndex: number; useRata?: boolean };
  event_crisis_card: string; // card uid
  optional_criptobro: boolean;
  strike_movement: '1d6' | 'pay_D' | 'pay_TL' | 'use_rata';
  roll_dice: true;
  reroll_die: number | null; // die index (0 or 1) or null to keep
  movement_mod: -1 | 0 | 1;
  market_buy: MarketBuyResponse;
  board_exchange:
    | { mode: 'exchange'; useRata: boolean }
    | { mode: 'plan_b_resource'; resource: ResourceKey }
    | { mode: 'plan_b_draw' };
  board_hacienda: 'pay_D' | 'pay_SM' | 'use_rata';
  board_crisis40:
    | { mode: 'draw' }
    | { mode: 'swap'; swaps: Array<{ from: NormalResourceKey; to: NormalResourceKey }> };
  board_loteria: 'play' | 'play_rata' | 'skip';
  card_phase: CardPhaseHumanAction;
  choose_target: number; // player id
  propose_pact: number | null; // index into proposals or null to cancel
  respond_pact: boolean;
  punalada_choice:
    | { mode: 'betray'; pactUid: string }
    | { mode: 'plan_b'; pactUid: string; victimId: number }
    | { mode: 'cancel' };
  vinted_choice: string | null; // card uid to discard for +2 D, or null for +1 D
  gimbros_choice: { partnerId: number; bonus: 'SF' | 'TL' };
  perreria_shield: string | null; // card uid or null
  primo_lejano: boolean;
  overflow_resource: NormalResourceKey[];
  turn_end_discard: { kind: 'huerto'; cardUid: string } | { kind: 'discard'; cardUids: string[] };
  pension_reallocate: Resources;
  round_summary: true;
  dice_outcome: true;
  attack_impact: true;
  notice: true;
}

export interface DecisionController {
  request<K extends DecisionRequest['kind']>(
    req: Extract<DecisionRequest, { kind: K }>,
  ): Promise<DecisionResponseMap[K]>;
}

export interface LastDiceRollDisplay {
  playerId: number;
  dice: number[];
  total: number;
  label: string;
  timestamp: number;
}

export interface InteractiveSessionSnapshot {
  phase: 'draft' | 'playing' | 'finished';
  state: GameState;
  humanPlayerId: number;
  humanPlayerIds: number[];
  activePlayerId: number | null;
  statusBanner: string;
  waitingForPlayerLabel: string | null;
  pendingDecision: DecisionRequest | null;
  lastRoll: LastDiceRollDisplay | null;
  spotlight: SpotlightAction | null;
  waitingForStep: boolean;
  finalScores: PlayerScoreBreakdown[] | null;
  logs: GameState extends never ? never : import('../types').AuditLogEntry[];
  playerHandCounts?: Record<number, number>;
  mainDeckCount?: number;
  hitosDeckCount?: number;
}

export type ResourceFullNameMap = Record<ResourceKey, string>;
