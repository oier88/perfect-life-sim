import type { NormalResourceKey, Resources } from '../engine/types';
import type { ScoreEvaluation } from '../engine/scoring';

export type PactStatus = 'none' | 'lvl1' | 'lvl2' | 'both';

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
  /** Optional lobby status: 'ready' when score submitted, 'joining' when connected before submitting */
  status?: 'joining' | 'ready';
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
  /** Unique ID per ceremony run so identical polling/SSE snapshots never restart animations */
  ceremonyRunId: string;
  /** Number of players revealed so far or ceremony replay token */
  revealStep: number;
  /** Podium step (0 during auto-ceremony, >= 1 when ceremony completed / skipped) */
  podiumStep: number;
  /** Player order snapshot frozen when starting ceremony */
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
