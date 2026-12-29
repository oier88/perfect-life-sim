import type { GameData, GameState, PlayerState, SecretDreamDef } from '../types';
import type { DecisionRequest, InteractiveSessionSnapshot } from './types';

export const HIDDEN_SECRET_DREAM: SecretDreamDef = {
  id: '__hidden__',
  name: 'Sueño Secreto oculto',
  multipliers: {},
  objective: { code: 'hidden' },
  bonus_pts: 0,
};

function sanitizePlayer(
  player: PlayerState,
  viewerPlayerId: number,
  revealDreams: boolean,
): PlayerState {
  if (player.id === viewerPlayerId) {
    return {
      ...player,
      resources: { ...player.resources },
      hand: [...player.hand],
      hitos: [...player.hitos],
      roundFlags: { ...player.roundFlags },
      turnFlags: { ...player.turnFlags },
    };
  }
  return {
    ...player,
    resources: { ...player.resources },
    hand: [],
    dream: revealDreams ? player.dream : HIDDEN_SECRET_DREAM,
    hitos: [...player.hitos],
    roundFlags: { ...player.roundFlags },
    turnFlags: { ...player.turnFlags },
  };
}

function sanitizeDecision(
  decision: DecisionRequest | null,
  viewerPlayerId: number,
  revealDreams: boolean,
): DecisionRequest | null {
  if (!decision || decision.player.id !== viewerPlayerId) {
    return null;
  }

  const sanitizedPlayer = sanitizePlayer(decision.player, viewerPlayerId, revealDreams);

  switch (decision.kind) {
    case 'choose_target':
      return {
        ...decision,
        player: sanitizedPlayer,
        candidates: decision.candidates.map((p) => sanitizePlayer(p, viewerPlayerId, revealDreams)),
      };
    case 'respond_pact':
      return {
        ...decision,
        player: sanitizedPlayer,
        proposer: sanitizePlayer(decision.proposer, viewerPlayerId, revealDreams),
      };
    case 'punalada_choice':
      return {
        ...decision,
        player: sanitizedPlayer,
        planBTargets: decision.planBTargets.map((t) => ({
          ...t,
          victim: sanitizePlayer(t.victim, viewerPlayerId, revealDreams),
        })),
      };
    case 'gimbros_choice':
      return {
        ...decision,
        player: sanitizedPlayer,
        rivals: decision.rivals.map((p) => sanitizePlayer(p, viewerPlayerId, revealDreams)),
      };
    case 'perreria_shield':
      return {
        ...decision,
        player: sanitizedPlayer,
        attacker: sanitizePlayer(decision.attacker, viewerPlayerId, revealDreams),
      };
    case 'primo_lejano':
      return {
        ...decision,
        player: sanitizedPlayer,
        gainer: sanitizePlayer(decision.gainer, viewerPlayerId, revealDreams),
      };
    case 'attack_impact':
      return {
        ...decision,
        player: sanitizedPlayer,
        attacker: sanitizePlayer(decision.attacker, viewerPlayerId, revealDreams),
      };
    default:
      return {
        ...decision,
        player: sanitizedPlayer,
      } as DecisionRequest;
  }
}

/**
 * Pure privacy filter for multiplayer snapshots.
 * Returns a new InteractiveSessionSnapshot tailored to viewerPlayerId:
 * - Public table state (board positions, resources, Hitos, Pacts, active Event, discardPile, market, logs) is preserved.
 * - Only viewerPlayerId keeps their own hand, Secret Dream, and pendingDecision.
 * - Other players have hand emptied (counts preserved in playerHandCounts) and dream masked until phase === 'finished'.
 * - Face-down decks (mainDeck, hitosDeck, eventDeck) are emptied while preserving deck counts.
 */
export function sanitizeStateForPlayer(
  snapshot: InteractiveSessionSnapshot,
  viewerPlayerId: number,
): InteractiveSessionSnapshot {
  const revealDreams = snapshot.phase === 'finished';
  const playerHandCounts: Record<number, number> = {};
  for (const p of snapshot.state.players) {
    playerHandCounts[p.id] = snapshot.playerHandCounts?.[p.id] ?? p.hand.length;
  }

  const sanitizedPlayers = snapshot.state.players.map((p) =>
    sanitizePlayer(p, viewerPlayerId, revealDreams),
  );

  const sanitizedState: GameState = {
    ...snapshot.state,
    players: sanitizedPlayers,
    mainDeck: [],
    hitosDeck: [],
    eventDeck: [],
    discardPile: [...snapshot.state.discardPile],
    hitosMarket: [...snapshot.state.hitosMarket],
    pacts: snapshot.state.pacts.map((p) => ({
      ...p,
      members: [...p.members],
    })),
  };

  const sanitizedPending = sanitizeDecision(snapshot.pendingDecision, viewerPlayerId, revealDreams);

  return {
    ...snapshot,
    humanPlayerId: viewerPlayerId,
    state: sanitizedState,
    pendingDecision: sanitizedPending,
    playerHandCounts,
    mainDeckCount: snapshot.mainDeckCount ?? snapshot.state.mainDeck.length,
    hitosDeckCount: snapshot.hitosDeckCount ?? snapshot.state.hitosDeck.length,
  };
}

export type WireSnapshot = Omit<InteractiveSessionSnapshot, 'state'> & {
  state: Omit<GameState, 'data'>;
};

export function toWireSnapshot(snapshot: InteractiveSessionSnapshot): WireSnapshot {
  const { data: _omitted, ...stateWithoutData } = snapshot.state;
  return {
    ...snapshot,
    state: stateWithoutData,
  };
}

export function fromWireSnapshot(wire: WireSnapshot, localData: GameData): InteractiveSessionSnapshot {
  return {
    ...wire,
    state: {
      ...wire.state,
      data: localData,
    },
  };
}
