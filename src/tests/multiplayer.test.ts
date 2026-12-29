import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { GameData } from '../engine/types';
import { InteractiveGameSession } from '../engine/interactive/session';
import {
  HIDDEN_SECRET_DREAM,
  fromWireSnapshot,
  sanitizeStateForPlayer,
  toWireSnapshot,
} from '../engine/interactive/privacy';
import type {
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
  InteractiveSessionSnapshot,
} from '../engine/interactive/types';
import { generateQrSvg, normalizeRoomCode, roomCodeToPeerId } from '../net/multiplayer';

const dataV132: GameData = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../public/perfect_life_v1.3.2.json'), 'utf8'),
);

function makeAutoHumanController(
  onRequest?: (req: DecisionRequest) => unknown | undefined,
): DecisionController {
  return {
    request: async <K extends DecisionRequest['kind']>(
      req: Extract<DecisionRequest, { kind: K }>,
    ): Promise<DecisionResponseMap[K]> => {
      const r: DecisionRequest = req;
      const override = onRequest?.(r);
      if (override !== undefined) {
        return override as DecisionResponseMap[K];
      }
      switch (r.kind) {
        case 'draft_dream':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'event_shield':
          return null as DecisionResponseMap[K];
        case 'event_payment':
          return { optionIndex: 0, useRata: false } as DecisionResponseMap[K];
        case 'event_crisis_card':
          return r.cards[0].uid as DecisionResponseMap[K];
        case 'optional_criptobro':
          return false as DecisionResponseMap[K];
        case 'strike_movement':
          return '1d6' as DecisionResponseMap[K];
        case 'roll_dice':
          return true as DecisionResponseMap[K];
        case 'reroll_die':
          return null as DecisionResponseMap[K];
        case 'movement_mod':
          return 0 as DecisionResponseMap[K];
        case 'market_buy':
          return null as DecisionResponseMap[K];
        case 'board_exchange':
          return { mode: 'plan_b_draw' } as DecisionResponseMap[K];
        case 'board_hacienda':
          return (r.hasMoney ? 'pay_D' : 'pay_SM') as DecisionResponseMap[K];
        case 'board_crisis40':
          return { mode: 'draw' } as DecisionResponseMap[K];
        case 'board_loteria':
          return 'skip' as DecisionResponseMap[K];
        case 'card_phase':
          return { kind: 'pass' } as DecisionResponseMap[K];
        case 'choose_target':
          return r.candidates[0].id as DecisionResponseMap[K];
        case 'propose_pact':
          return null as DecisionResponseMap[K];
        case 'respond_pact':
          return false as DecisionResponseMap[K];
        case 'punalada_choice':
          return { mode: 'cancel' } as DecisionResponseMap[K];
        case 'vinted_choice':
          return null as DecisionResponseMap[K];
        case 'gimbros_choice':
          return { partnerId: r.rivals[0].id, bonus: 'SF' } as DecisionResponseMap[K];
        case 'perreria_shield':
          return null as DecisionResponseMap[K];
        case 'primo_lejano':
          return false as DecisionResponseMap[K];
        case 'overflow_resource':
          return Array.from({ length: r.amount }, () => 'D') as DecisionResponseMap[K];
        case 'turn_end_discard':
          return {
            kind: 'discard',
            cardUids: r.player.hand.slice(0, r.mustDiscard).map((c) => c.uid),
          } as DecisionResponseMap[K];
        case 'pension_reallocate':
          return { ...r.initialResources } as DecisionResponseMap[K];
        case 'round_summary':
        case 'dice_outcome':
        case 'attack_impact':
        case 'notice':
          return true as DecisionResponseMap[K];
      }
    },
  };
}

describe('Multiplayer privacy sanitizer (sanitizeStateForPlayer)', () => {
  it('strips rival hands, masks rival secret dreams, hides face-down decks, and filters pendingDecision', async () => {
    let capturedDuringPlay: InteractiveSessionSnapshot | null = null;
    let capturedWithPendingForSeat1: InteractiveSessionSnapshot | null = null;

    const controller = makeAutoHumanController((req) => {
      if (req.kind === 'roll_dice' && req.player.id === 1 && !capturedWithPendingForSeat1) {
        // Snapshot will already have been emitted with pendingDecision for player 1
      }
      return undefined;
    });

    const session = new InteractiveGameSession(
      dataV132,
      {
        playerCount: 3,
        seed: 'mp-privacy-test',
        humanConfigs: [
          { seatId: 0, name: 'Ana' },
          { seatId: 1, name: 'Carlos' },
        ],
        speed: 'instant',
      },
      controller,
      (snap) => {
        if (snap.phase === 'playing' && !capturedDuringPlay) {
          capturedDuringPlay = structuredClone(snap);
        }
        if (
          snap.phase === 'playing' &&
          snap.pendingDecision?.player.id === 1 &&
          !capturedWithPendingForSeat1
        ) {
          capturedWithPendingForSeat1 = structuredClone(snap);
        }
      },
    );

    const scores = await session.run();
    expect(scores.length).toBe(3);
    expect(capturedDuringPlay).not.toBeNull();
    expect(capturedWithPendingForSeat1).not.toBeNull();

    // Check privacy for viewer seat 0 (Ana)
    const snapFor0 = sanitizeStateForPlayer(capturedWithPendingForSeat1!, 0);
    expect(snapFor0.humanPlayerId).toBe(0);
    expect(snapFor0.pendingDecision).toBeNull(); // Pending decision belonged to seat 1
    expect(snapFor0.state.mainDeck.length).toBe(0);
    expect(snapFor0.state.hitosDeck.length).toBe(0);
    expect(snapFor0.state.eventDeck.length).toBe(0);
    expect((snapFor0.mainDeckCount ?? 0)).toBeGreaterThan(0);

    const p0From0 = snapFor0.state.players.find((p) => p.id === 0)!;
    const p1From0 = snapFor0.state.players.find((p) => p.id === 1)!;
    const p2From0 = snapFor0.state.players.find((p) => p.id === 2)!;

    expect(p0From0.hand.length).toBeGreaterThan(0);
    expect(p0From0.dream.id).not.toBe(HIDDEN_SECRET_DREAM.id);
    expect(p1From0.hand.length).toBe(0);
    expect(p1From0.dream.id).toBe(HIDDEN_SECRET_DREAM.id);
    expect(p2From0.hand.length).toBe(0);
    expect(p2From0.dream.id).toBe(HIDDEN_SECRET_DREAM.id);
    expect(snapFor0.playerHandCounts?.[1]).toBeGreaterThan(0);

    // Check privacy for viewer seat 1 (Carlos)
    const snapFor1 = sanitizeStateForPlayer(capturedWithPendingForSeat1!, 1);
    expect(snapFor1.humanPlayerId).toBe(1);
    expect(snapFor1.pendingDecision?.player.id).toBe(1);
    expect(snapFor1.state.players.find((p) => p.id === 1)!.hand.length).toBeGreaterThan(0);
    expect(snapFor1.state.players.find((p) => p.id === 0)!.hand.length).toBe(0);
    expect(snapFor1.state.players.find((p) => p.id === 0)!.dream.id).toBe(HIDDEN_SECRET_DREAM.id);

    // Wire round-trip preserves counts and rehydrates local GameData
    const wire = toWireSnapshot(snapFor1);
    const hydrated = fromWireSnapshot(wire, dataV132);
    expect(hydrated.state.data.meta.version).toBe(dataV132.meta.version);
    expect(hydrated.playerHandCounts?.[0]).toBe(snapFor1.playerHandCounts?.[0]);

    // When game is finished, all Secret Dreams are revealed
    const finalSnap = sanitizeStateForPlayer(session.getSnapshot(), 0);
    expect(finalSnap.phase).toBe('finished');
    for (const p of finalSnap.state.players) {
      expect(p.dream.id).not.toBe(HIDDEN_SECRET_DREAM.id);
    }
  });
});

describe('Multi-human InteractiveGameSession (2 humans + 1 bot)', () => {
  it('runs independent dream drafts, both human turns, and out-of-turn Shield reaction between humans', async () => {
    const draftedBy: number[] = [];
    const rolledBy = new Set<number>();
    let human1InjectedAttack = false;
    let human2SawShieldWindow = false;
    let human2PlayedShield = false;

    let sessionRef: InteractiveGameSession | null = null;

    const controller = makeAutoHumanController((req) => {
      if (req.kind === 'draft_dream') {
        draftedBy.push(req.player.id);
        return req.candidates[0].id;
      }
      if (req.kind === 'roll_dice') {
        rolledBy.add(req.player.id);
        return true;
      }
      if (req.kind === 'card_phase' && req.player.id === 0 && !human1InjectedAttack && sessionRef) {
        // Inject a Perreria into Human 0's hand and a matching Shield (dinero_en_b) into Human 1's hand
        const perreriaDef = dataV132.main_deck.find((c) => c.id === 'factura_luz')!;
        const shieldDef = dataV132.main_deck.find((c) => c.id === 'dinero_en_b')!;
        const p0 = sessionRef.state.players[0];
        const p1 = sessionRef.state.players[1];

        const attackInst = {
          uid: 'test-mp-attack-1',
          defId: perreriaDef.id,
          def: perreriaDef,
          displayName: perreriaDef.name,
        };
        const shieldInst = {
          uid: 'test-mp-shield-1',
          defId: shieldDef.id,
          def: shieldDef,
          displayName: shieldDef.name,
        };
        p0.hand.push(attackInst);
        p1.hand.push(shieldInst);
        p1.resources.D = Math.max(p1.resources.D, 3);
        human1InjectedAttack = true;
        return { kind: 'play_single', cardUid: attackInst.uid };
      }
      if (req.kind === 'choose_target' && req.player.id === 0 && req.card.uid === 'test-mp-attack-1') {
        return 1; // Target Human 1
      }
      if (req.kind === 'perreria_shield' && req.player.id === 1 && req.card.uid === 'test-mp-attack-1') {
        human2SawShieldWindow = true;
        const shield = req.candidates.find((c) => c.uid === 'test-mp-shield-1');
        if (shield) {
          human2PlayedShield = true;
          return shield.uid;
        }
      }
      return undefined;
    });

    const session = new InteractiveGameSession(
      dataV132,
      {
        playerCount: 3,
        seed: 'mp-2humans-1bot',
        humanConfigs: [
          { seatId: 0, name: 'Elena' },
          { seatId: 1, name: 'Marcos' },
        ],
        speed: 'instant',
      },
      controller,
      () => {},
    );
    sessionRef = session;

    const scores = await session.run();
    expect(scores.length).toBe(3);
    expect(draftedBy).toEqual([0, 1]);
    expect(rolledBy.has(0)).toBe(true);
    expect(rolledBy.has(1)).toBe(true);
    expect(human1InjectedAttack).toBe(true);
    expect(human2SawShieldWindow).toBe(true);
    expect(human2PlayedShield).toBe(true);
    expect(session.state.metrics.shieldsPlayed).toBeGreaterThanOrEqual(1);
  });

  it('supports emergency convertHumanToBot mid-decision without deadlocking', async () => {
    let sessionRef: InteractiveGameSession | null = null;
    let converted = false;

    const controller: DecisionController = {
      request: async <K extends DecisionRequest['kind']>(
        req: Extract<DecisionRequest, { kind: K }>,
      ): Promise<DecisionResponseMap[K]> => {
        if (req.player.id === 1 && !converted && sessionRef) {
          converted = true;
          // Simulate host clicking "Ceder a Bot" while seat 1 is deciding
          setTimeout(() => {
            sessionRef?.convertHumanToBot(1);
          }, 5);
          // Return a never-resolving promise (disconnected guest); convertHumanToBot must unblock it
          return new Promise<DecisionResponseMap[K]>(() => {});
        }
        return makeAutoHumanController().request(req);
      },
    };

    const session = new InteractiveGameSession(
      dataV132,
      {
        playerCount: 3,
        seed: 'mp-handover-bot',
        humanConfigs: [
          { seatId: 0, name: 'Host' },
          { seatId: 1, name: 'Invitado' },
        ],
        speed: 'instant',
      },
      controller,
      () => {},
    );
    sessionRef = session;

    const scores = await session.run();
    expect(converted).toBe(true);
    expect(scores.length).toBe(3);
    expect(session.humanPlayerIds.has(1)).toBe(false);
  });
});

describe('Multiplayer room helpers & local SVG QR', () => {
  it('normalizes room codes, builds deterministic peer IDs, and generates inline SVG QR', () => {
    expect(normalizeRoomCode('7k4m')).toBe('PL-7K4M');
    expect(normalizeRoomCode('pl-7k4m')).toBe('PL-7K4M');
    expect(roomCodeToPeerId('PL-7K4M')).toBe('perfect-life-v132-PL7K4M');

    const svg = generateQrSvg('https://oier88.github.io/perfect-life-sim/?room=PL-7K4M');
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
  });
});

import { isModalDecision } from '../ui/play/DecisionModal';

describe('Hotfix regression: Solo vs bots draft, initial hand, and round 1->2 progression', () => {
  it('emits draft_dream (2 choices, modal=true), deals 4 cards (5 for Coach), rolls dice, and reaches round 2', async () => {
    for (const charId of ['el_tradicional', 'coach_linkedin'] as const) {
      let firstDecisionKind: string | null = null;
      let draftCandidatesCount = 0;
      let chosenDreamId = '';
      let sawRollDice = false;
      let handLenAfterDraft = 0;
      let maxRoundSeen = 0;
      let latestSnap: InteractiveSessionSnapshot | null = null;

      const controller = makeAutoHumanController((req) => {
        if (firstDecisionKind === null) {
          firstDecisionKind = req.kind;
        }
        if (req.kind === 'draft_dream') {
          expect(isModalDecision(req)).toBe(true);
          draftCandidatesCount = req.candidates.length;
          chosenDreamId = req.candidates[1].id; // Explicitly pick the 2nd dream
          return chosenDreamId;
        }
        if (req.kind === 'roll_dice' && req.player.id === 0) {
          if (!sawRollDice && latestSnap) {
            const sanitized = sanitizeStateForPlayer(latestSnap, 0);
            handLenAfterDraft = sanitized.state.players[0].hand.length;
          }
          sawRollDice = true;
          return true;
        }
        return undefined;
      });

      const session = new InteractiveGameSession(
        dataV132,
        {
          playerCount: 2,
          seed: `regression-${charId}`,
          humanCharacterId: charId,
          humanPlayerId: 0,
          speed: 'instant',
        },
        controller,
        (snap) => {
          latestSnap = snap;
          if (snap.state.round > maxRoundSeen) {
            maxRoundSeen = snap.state.round;
          }
        },
      );

      const scores = await session.run();
      expect(scores.length).toBe(2);
      expect(firstDecisionKind).toBe('draft_dream');
      expect(draftCandidatesCount).toBe(2);
      expect(session.state.players[0].dream.id).toBe(chosenDreamId);
      expect(handLenAfterDraft).toBe(charId === 'coach_linkedin' ? 5 : 4);
      expect(sawRollDice).toBe(true);
      expect(maxRoundSeen).toBeGreaterThanOrEqual(2);
    }
  });
});
