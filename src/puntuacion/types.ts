import type { NormalResourceKey, Resources } from '../engine/types';
import type { ScoreEvaluation } from '../engine/scoring';

export type PactStatus = 'none' | 'lvl1' | 'lvl2';

export interface PensionMove {
  from: NormalResourceKey;
  to: NormalResourceKey;
}

export interface PlayerEntryInput {
  id: string;
  name: string;
  characterId?: string;
  resources: Resources;
  hitoIds: string[];
  pensionMoves: PensionMove[];
  pactStatus: PactStatus;
  dreamId: string;
  submittedAt: number;
  deviceOrigin: 'local' | 'remote';
}

export interface PlayerScoredResult {
  entry: PlayerEntryInput;
  characterName?: string;
  dreamName: string;
  finalResources: Resources;
  baseScore: number;
  evaluation: ScoreEvaluation;
  multiplierDeltaExact: number;
  dreamDeltaTotal: number;
  rank: number;
  isWinner: boolean;
  tieBreakReason?: string;
}

export interface FinalAward {
  title: string;
  playerName: string;
  detail: string;
}

export type RoomPhase = 'lobby' | 'base_ranking' | 'revealing' | 'podium';

export interface RoomDocument {
  code: string;
  createdAt: number;
  updatedAt: number;
  phase: RoomPhase;
  /** Number of players revealed so far during 'revealing' (0..N) */
  revealStep: number;
  /** Number of podium places revealed during 'podium' (1..3) */
  podiumStep: number;
  /** Player order snapshot (base ranking ascending, last to first) frozen when starting reveal */
  revealOrder: string[];
  players: Record<string, PlayerEntryInput>;
}

export interface StoredSession {
  mode: 'online' | 'local';
  role: 'host' | 'guest';
  roomCode: string;
  myPlayerId?: string;
  localRoom?: RoomDocument;
}
