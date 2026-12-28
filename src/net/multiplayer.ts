import Peer, { type DataConnection } from 'peerjs';
import qrcode from 'qrcode-generator';
import type { GameData, PlayerScoreBreakdown } from '../engine/types';
import { InteractiveGameSession, SessionAbortedError } from '../engine/interactive/session';
import {
  fromWireSnapshot,
  sanitizeStateForPlayer,
  toWireSnapshot,
  type WireSnapshot,
} from '../engine/interactive/privacy';
import type {
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
  GameSpeed,
  HumanSeatConfig,
  InteractiveSessionSnapshot,
} from '../engine/interactive/types';

export interface LobbySlot {
  seatId: number;
  kind: 'host' | 'guest' | 'bot';
  name: string;
  characterId?: string;
  connected: boolean;
}

export interface LobbyState {
  roomCode: string;
  playerCount: number;
  speed: GameSpeed;
  slots: LobbySlot[];
  started: boolean;
}

type ClientToHostMessage =
  | { type: 'join'; name: string; characterId?: string }
  | { type: 'update_profile'; name: string; characterId?: string }
  | { type: 'decision_response'; requestId: string; response: unknown };

type HostToClientMessage =
  | { type: 'welcome'; seatId: number; lobby: LobbyState }
  | { type: 'lobby_state'; lobby: LobbyState }
  | { type: 'snapshot'; snapshot: WireSnapshot; requestId: string | null }
  | { type: 'error'; message: string }
  | { type: 'game_aborted'; reason: string };

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return `PL-${code}`;
}

export function normalizeRoomCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.startsWith('PL') && cleaned.length === 6) {
    return `PL-${cleaned.slice(2)}`;
  }
  if (cleaned.length === 4) {
    return `PL-${cleaned}`;
  }
  return raw.trim().toUpperCase();
}

export function roomCodeToPeerId(roomCode: string): string {
  const clean = normalizeRoomCode(roomCode).replace(/[^A-Z0-9]/g, '');
  return `perfect-life-v132-${clean}`;
}

/**
 * Generates a crisp inline SVG QR code locally with zero external dependencies or network requests.
 */
export function generateQrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export class HostRoomManager {
  readonly roomCode: string;
  private peer: Peer | null = null;
  private connections = new Map<number, DataConnection>(); // seatId -> conn
  private peerToSeat = new Map<string, number>(); // peerId -> seatId
  private lobby: LobbyState;
  private session: InteractiveGameSession | null = null;
  private lastFullSnapshot: InteractiveSessionSnapshot | null = null;
  private activeRemoteRequest: {
    seatId: number;
    requestId: string;
    resolve: (value: unknown) => void;
  } | null = null;
  private reqCounter = 0;

  private onLobbyChange: (lobby: LobbyState) => void;
  private onStatusChange: (status: { ready: boolean; error?: string }) => void;
  private onHostSnapshot: ((snapshot: InteractiveSessionSnapshot) => void) | null = null;

  constructor(
    hostName: string,
    playerCount: number,
    speed: GameSpeed,
    onLobbyChange: (lobby: LobbyState) => void,
    onStatusChange: (status: { ready: boolean; error?: string }) => void,
  ) {
    this.roomCode = generateRoomCode();
    this.onLobbyChange = onLobbyChange;
    this.onStatusChange = onStatusChange;
    this.lobby = {
      roomCode: this.roomCode,
      playerCount: Math.max(2, Math.min(6, playerCount)),
      speed,
      slots: this.buildInitialSlots(hostName, Math.max(2, Math.min(6, playerCount))),
      started: false,
    };
  }

  private buildInitialSlots(hostName: string, count: number): LobbySlot[] {
    const slots: LobbySlot[] = [
      {
        seatId: 0,
        kind: 'host',
        name: hostName.trim() || 'Anfitrión',
        characterId: undefined,
        connected: true,
      },
    ];
    for (let i = 1; i < count; i++) {
      slots.push({
        seatId: i,
        kind: 'bot',
        name: `Bot ${i + 1}`,
        characterId: undefined,
        connected: false,
      });
    }
    return slots;
  }

  open(): void {
    const peerId = roomCodeToPeerId(this.roomCode);
    this.peer = new Peer(peerId, { debug: 0 });

    this.peer.on('open', () => {
      this.onStatusChange({ ready: true });
      this.onLobbyChange(this.getLobby());
    });

    this.peer.on('connection', (conn) => {
      this.attachConnection(conn);
    });

    this.peer.on('error', (err) => {
      const msg = err?.message || 'Error de conexión PeerJS';
      this.onStatusChange({ ready: false, error: msg });
    });
  }

  getLobby(): LobbyState {
    return {
      ...this.lobby,
      slots: this.lobby.slots.map((s) => ({ ...s })),
    };
  }

  getSession(): InteractiveGameSession | null {
    return this.session;
  }

  setPlayerCount(count: number): void {
    if (this.lobby.started) return;
    const clamped = Math.max(2, Math.min(6, count));
    this.lobby.playerCount = clamped;
    while (this.lobby.slots.length < clamped) {
      const idx = this.lobby.slots.length;
      this.lobby.slots.push({
        seatId: idx,
        kind: 'bot',
        name: `Bot ${idx + 1}`,
        connected: false,
      });
    }
    if (this.lobby.slots.length > clamped) {
      const removed = this.lobby.slots.splice(clamped);
      for (const s of removed) {
        const conn = this.connections.get(s.seatId);
        if (conn) {
          this.send(conn, { type: 'error', message: 'El anfitrión redujo el número de plazas.' });
          conn.close();
          this.connections.delete(s.seatId);
        }
      }
    }
    this.broadcastLobby();
  }

  setSpeed(speed: GameSpeed): void {
    this.lobby.speed = speed;
    if (this.session) {
      this.session.setSpeed(speed);
    }
    this.broadcastLobby();
  }

  updateHostProfile(name: string, characterId?: string): void {
    if (this.lobby.started) return;
    const hostSlot = this.lobby.slots[0];
    hostSlot.name = name.trim() || 'Anfitrión';
    hostSlot.characterId = characterId || undefined;
    this.broadcastLobby();
  }

  private attachConnection(conn: DataConnection): void {
    conn.on('data', (raw) => {
      const msg = raw as ClientToHostMessage;
      if (!msg || typeof msg !== 'object') return;
      this.handleClientMessage(conn, msg);
    });

    conn.on('close', () => {
      const seatId = this.peerToSeat.get(conn.peer);
      if (seatId === undefined) return;
      this.peerToSeat.delete(conn.peer);
      if (this.connections.get(seatId) === conn) {
        this.connections.delete(seatId);
      }
      const slot = this.lobby.slots.find((s) => s.seatId === seatId);
      if (slot && slot.kind === 'guest') {
        if (!this.lobby.started) {
          // Free the slot back to bot before game start
          slot.kind = 'bot';
          slot.name = `Bot ${seatId + 1}`;
          slot.characterId = undefined;
          slot.connected = false;
        } else {
          // Keep seat reserved during game for reconnect
          slot.connected = false;
        }
        this.broadcastLobby();
      }
    });
  }

  private handleClientMessage(conn: DataConnection, msg: ClientToHostMessage): void {
    if (msg.type === 'join') {
      const cleanName = (msg.name || '').trim() || `Invitado`;
      const normName = cleanName.toLowerCase();

      if (this.lobby.started) {
        // Reconnection flow: match existing guest seat by name
        const existing = this.lobby.slots.find(
          (s) => s.kind === 'guest' && s.name.trim().toLowerCase() === normName,
        );
        if (!existing) {
          this.send(conn, {
            type: 'error',
            message: 'La partida ya empezó y no existe un asiento con ese nombre para reconectar.',
          });
          return;
        }
        const prevConn = this.connections.get(existing.seatId);
        if (prevConn && prevConn !== conn) {
          try {
            prevConn.close();
          } catch {
            // ignore
          }
        }
        this.connections.set(existing.seatId, conn);
        this.peerToSeat.set(conn.peer, existing.seatId);
        existing.connected = true;
        this.send(conn, { type: 'welcome', seatId: existing.seatId, lobby: this.getLobby() });
        this.broadcastLobby();
        if (this.lastFullSnapshot) {
          this.sendSnapshotToGuest(existing.seatId, this.lastFullSnapshot);
        }
        return;
      }

      // Pre-game join: reuse disconnected guest with same name or take first bot slot
      let slot = this.lobby.slots.find(
        (s) => s.kind === 'guest' && !s.connected && s.name.trim().toLowerCase() === normName,
      );
      if (!slot) {
        slot = this.lobby.slots.find((s) => s.kind === 'bot');
      }
      if (!slot) {
        this.send(conn, {
          type: 'error',
          message: 'La sala está llena. El anfitrión puede ampliar hasta 6 jugadores.',
        });
        return;
      }

      slot.kind = 'guest';
      slot.name = cleanName;
      slot.characterId = msg.characterId || undefined;
      slot.connected = true;
      this.connections.set(slot.seatId, conn);
      this.peerToSeat.set(conn.peer, slot.seatId);
      this.send(conn, { type: 'welcome', seatId: slot.seatId, lobby: this.getLobby() });
      this.broadcastLobby();
      return;
    }

    const seatId = this.peerToSeat.get(conn.peer);
    if (seatId === undefined) return;

    if (msg.type === 'update_profile' && !this.lobby.started) {
      const slot = this.lobby.slots.find((s) => s.seatId === seatId);
      if (slot && slot.kind === 'guest') {
        slot.name = (msg.name || '').trim() || slot.name;
        slot.characterId = msg.characterId || undefined;
        this.broadcastLobby();
      }
      return;
    }

    if (msg.type === 'decision_response') {
      if (
        this.activeRemoteRequest &&
        this.activeRemoteRequest.seatId === seatId &&
        this.activeRemoteRequest.requestId === msg.requestId
      ) {
        const resolver = this.activeRemoteRequest.resolve;
        this.activeRemoteRequest = null;
        resolver(msg.response);
      }
    }
  }

  private send(conn: DataConnection, msg: HostToClientMessage): void {
    if (conn.open) {
      conn.send(msg);
    }
  }

  private broadcastLobby(): void {
    const state = this.getLobby();
    this.onLobbyChange(state);
    for (const conn of this.connections.values()) {
      this.send(conn, { type: 'lobby_state', lobby: state });
    }
  }

  private sendSnapshotToGuest(seatId: number, fullSnapshot: InteractiveSessionSnapshot): void {
    const conn = this.connections.get(seatId);
    if (!conn || !conn.open) return;
    const sanitized = sanitizeStateForPlayer(fullSnapshot, seatId);
    const requestId =
      this.activeRemoteRequest &&
      this.activeRemoteRequest.seatId === seatId &&
      sanitized.pendingDecision
        ? this.activeRemoteRequest.requestId
        : null;
    this.send(conn, {
      type: 'snapshot',
      snapshot: toWireSnapshot(sanitized),
      requestId,
    });
  }

  private broadcastSnapshot(fullSnapshot: InteractiveSessionSnapshot): void {
    this.lastFullSnapshot = fullSnapshot;
    if (this.onHostSnapshot) {
      this.onHostSnapshot(sanitizeStateForPlayer(fullSnapshot, 0));
    }
    for (const seatId of this.connections.keys()) {
      this.sendSnapshotToGuest(seatId, fullSnapshot);
    }
  }

  /**
   * Starts the authoritative InteractiveGameSession on the Host.
   * Empty slots remain Bots; connected guests receive sanitized private snapshots.
   */
  async startGame(
    data: GameData,
    seed: string,
    localHostController: DecisionController,
    onHostSnapshot: (snapshot: InteractiveSessionSnapshot) => void,
  ): Promise<PlayerScoreBreakdown[] | null> {
    this.lobby.started = true;
    this.onHostSnapshot = onHostSnapshot;
    this.broadcastLobby();

    const humanConfigs: HumanSeatConfig[] = this.lobby.slots
      .filter((s) => s.kind === 'host' || s.kind === 'guest')
      .map((s) => ({
        seatId: s.seatId,
        name: s.name,
        characterId: s.characterId,
      }));

    const routingController: DecisionController = {
      request: async <K extends DecisionRequest['kind']>(
        req: Extract<DecisionRequest, { kind: K }>,
      ): Promise<DecisionResponseMap[K]> => {
        if (req.player.id === 0) {
          return localHostController.request(req);
        }
        const requestId = `req-${++this.reqCounter}`;
        return new Promise<DecisionResponseMap[K]>((resolve) => {
          this.activeRemoteRequest = {
            seatId: req.player.id,
            requestId,
            resolve: (val) => resolve(val as DecisionResponseMap[K]),
          };
          if (this.lastFullSnapshot) {
            this.sendSnapshotToGuest(req.player.id, this.lastFullSnapshot);
          }
        });
      },
    };

    this.session = new InteractiveGameSession(
      data,
      {
        playerCount: this.lobby.playerCount,
        seed,
        humanPlayerId: 0,
        humanConfigs,
        speed: this.lobby.speed,
      },
      routingController,
      (fullSnap) => {
        this.broadcastSnapshot(fullSnap);
      },
    );

    try {
      return await this.session.run();
    } catch (err) {
      if (err instanceof SessionAbortedError) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Emergency host button: converts a guest seat into a Bot immediately.
   */
  cederABot(seatId: number): void {
    if (seatId === 0) return;
    const slot = this.lobby.slots.find((s) => s.seatId === seatId);
    if (slot) {
      slot.kind = 'bot';
      slot.connected = false;
      if (!slot.name.includes('(Bot)')) {
        slot.name = `${slot.name} (Bot)`;
      }
    }
    if (this.activeRemoteRequest && this.activeRemoteRequest.seatId === seatId) {
      this.activeRemoteRequest = null;
    }
    if (this.session) {
      this.session.convertHumanToBot(seatId);
    }
    this.broadcastLobby();
  }

  destroy(): void {
    if (this.session) {
      this.session.abort();
      this.session = null;
    }
    for (const conn of this.connections.values()) {
      this.send(conn, { type: 'game_aborted', reason: 'El anfitrión cerró la sala.' });
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    this.peerToSeat.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

export interface GuestClientCallbacks {
  onConnected: (seatId: number, lobby: LobbyState) => void;
  onLobbyChange: (lobby: LobbyState) => void;
  onSnapshot: (snapshot: InteractiveSessionSnapshot) => void;
  onError: (message: string) => void;
  onDisconnected: (reason: string) => void;
}

export class GuestRoomClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private localData: GameData;
  private callbacks: GuestClientCallbacks;
  private currentRequestId: string | null = null;
  seatId: number | null = null;

  constructor(localData: GameData, callbacks: GuestClientCallbacks) {
    this.localData = localData;
    this.callbacks = callbacks;
  }

  connect(roomCode: string, playerName: string, characterId?: string): void {
    const targetPeerId = roomCodeToPeerId(roomCode);
    this.peer = new Peer({ debug: 0 });

    this.peer.on('open', () => {
      if (!this.peer) return;
      const conn = this.peer.connect(targetPeerId, { reliable: true });
      this.conn = conn;

      conn.on('open', () => {
        conn.send({
          type: 'join',
          name: playerName.trim() || 'Invitado',
          characterId: characterId || undefined,
        } satisfies ClientToHostMessage);
      });

      conn.on('data', (raw) => {
        const msg = raw as HostToClientMessage;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'welcome') {
          this.seatId = msg.seatId;
          this.callbacks.onConnected(msg.seatId, msg.lobby);
        } else if (msg.type === 'lobby_state') {
          this.callbacks.onLobbyChange(msg.lobby);
        } else if (msg.type === 'snapshot') {
          this.currentRequestId = msg.requestId;
          const hydrated = fromWireSnapshot(msg.snapshot, this.localData);
          this.callbacks.onSnapshot(hydrated);
        } else if (msg.type === 'error') {
          this.callbacks.onError(msg.message);
        } else if (msg.type === 'game_aborted') {
          this.callbacks.onDisconnected(msg.reason);
        }
      });

      conn.on('close', () => {
        this.callbacks.onDisconnected(
          'Conexión perdida con el anfitrión. Puedes volver a entrar con el mismo código y tu nombre.',
        );
      });

      conn.on('error', (err) => {
        this.callbacks.onError(err?.message || 'Error en el canal de conexión con la sala.');
      });
    });

    this.peer.on('error', (err) => {
      const msg =
        err?.type === 'peer-unavailable'
          ? 'No se encontró ninguna sala activa con ese código.'
          : err?.message || 'No se pudo conectar al servidor WebRTC.';
      this.callbacks.onError(msg);
    });
  }

  updateProfile(name: string, characterId?: string): void {
    if (this.conn && this.conn.open) {
      this.conn.send({
        type: 'update_profile',
        name: name.trim() || 'Invitado',
        characterId: characterId || undefined,
      } satisfies ClientToHostMessage);
    }
  }

  sendDecisionResponse(response: unknown): void {
    if (!this.conn || !this.conn.open || !this.currentRequestId) return;
    const reqId = this.currentRequestId;
    this.currentRequestId = null;
    this.conn.send({
      type: 'decision_response',
      requestId: reqId,
      response,
    } satisfies ClientToHostMessage);
  }

  destroy(): void {
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}
