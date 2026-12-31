import { FIREBASE_DATABASE_URL, isOnlineRoomsConfigured } from './firebaseConfig';
import type {
  PactStatus,
  PensionMove,
  PlayerEntryInput,
  RoomDocument,
  RoomPhase,
  StoredSession,
} from './types';
import type { NormalResourceKey } from '../engine/types';

// Alfabeto de 4 caracteres sin ambigüedades (excluye O, 0, I, 1)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ACTIVE_SESSION_KEY = 'perfect_life_active_session_v2';
const ROOM_STORAGE_PREFIX = 'perfect_life_room_';

const VALID_NORMAL_KEYS = new Set<NormalResourceKey>(['D', 'TL', 'SM']);
const VALID_PACT_STATUS = new Set<PactStatus>(['none', 'lvl1', 'lvl2', 'both']);
const VALID_PHASES = new Set<RoomPhase>(['lobby', 'base_ranking', 'revealing', 'podium']);

/**
 * Convierte cualquier valor potencialmente eliminado o convertido en objeto numérico por Firebase
 * en un array seguro.
 */
export function toSafeArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val.filter((x) => x !== undefined && x !== null) as T[];
  if (val && typeof val === 'object') {
    return Object.values(val as Record<string, T>).filter(
      (x) => x !== undefined && x !== null,
    );
  }
  return [];
}

function toSafeInt(val: unknown, fallback = 0, min = 0, max?: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  const floored = Math.floor(n);
  if (floored < min) return min;
  if (typeof max === 'number' && floored > max) return max;
  return floored;
}

export function normalizePlayer(id: string, raw: unknown): PlayerEntryInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawRes = (obj.resources && typeof obj.resources === 'object'
    ? obj.resources
    : {}) as Record<string, unknown>;

  const rawHitos = obj.hitoIds ?? obj.hitos;
  const hitoIds = toSafeArray<unknown>(rawHitos)
    .map((h) => String(h))
    .filter((h) => h.length > 0)
    .slice(0, 4);

  const pensionMoves: PensionMove[] = toSafeArray<unknown>(obj.pensionMoves)
    .map((m) => {
      if (!m || typeof m !== 'object') return null;
      const mv = m as Record<string, unknown>;
      const from = mv.from as NormalResourceKey;
      const to = mv.to as NormalResourceKey;
      if (!VALID_NORMAL_KEYS.has(from) || !VALID_NORMAL_KEYS.has(to) || from === to) {
        return null;
      }
      return { from, to };
    })
    .filter((m): m is PensionMove => m !== null)
    .slice(0, 2);

  const rawPact = String(obj.pactStatus ?? 'none') as PactStatus;
  const pactStatus: PactStatus = VALID_PACT_STATUS.has(rawPact) ? rawPact : 'none';

  const dreamId = typeof obj.dreamId === 'string' ? obj.dreamId : '';
  const rawStatus = obj.status === 'joining' || obj.status === 'ready' ? obj.status : undefined;
  const status: 'joining' | 'ready' = rawStatus ?? (dreamId ? 'ready' : 'joining');

  return {
    id: typeof obj.id === 'string' && obj.id ? obj.id : id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : 'Jugador',
    characterId: typeof obj.characterId === 'string' && obj.characterId ? obj.characterId : undefined,
    resources: {
      D: toSafeInt(rawRes.D, 0, 0),
      TL: toSafeInt(rawRes.TL, 0, 0),
      SM: toSafeInt(rawRes.SM, 0, 0),
      SF: toSafeInt(rawRes.SF, 8, 0, 10),
    },
    hitoIds,
    pensionMoves,
    pactStatus,
    dreamId,
    submittedAt: toSafeInt(obj.submittedAt, Date.now(), 0),
    deviceOrigin: obj.deviceOrigin === 'remote' ? 'remote' : 'local',
    status,
  };
}

export function normalizeRoom(code: string, raw: unknown): RoomDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.createdAt) return null;

  const players: Record<string, PlayerEntryInput> = {};
  const rawPlayers = obj.players;
  if (Array.isArray(rawPlayers)) {
    rawPlayers.forEach((p, idx) => {
      const norm = normalizePlayer(`p_${idx}`, p);
      if (norm) players[norm.id] = norm;
    });
  } else if (rawPlayers && typeof rawPlayers === 'object') {
    for (const [key, val] of Object.entries(rawPlayers as Record<string, unknown>)) {
      const norm = normalizePlayer(key, val);
      if (norm) players[norm.id] = norm;
    }
  }

  const rawPhase = String(obj.phase ?? 'lobby') as RoomPhase;
  const phase: RoomPhase = VALID_PHASES.has(rawPhase) ? rawPhase : 'lobby';
  const revealStep = toSafeInt(obj.revealStep, 0, 0);
  const podiumStep = toSafeInt(obj.podiumStep, 0, 0);
  const revealOrder = toSafeArray<unknown>(obj.revealOrder)
    .map((x) => String(x))
    .filter((x) => x.length > 0);

  const createdAt = toSafeInt(obj.createdAt, Date.now(), 0);
  const updatedAt = toSafeInt(obj.updatedAt, createdAt, 0);
  const ceremonyRunId =
    typeof obj.ceremonyRunId === 'string' && obj.ceremonyRunId
      ? obj.ceremonyRunId
      : `run_${revealStep}_${podiumStep}`;

  return {
    code: typeof obj.code === 'string' && obj.code ? normalizeRoomCode(obj.code) : normalizeRoomCode(code),
    createdAt,
    updatedAt,
    phase,
    ceremonyRunId,
    revealStep,
    podiumStep,
    revealOrder,
    players,
  };
}

export function generateUnambiguousCode(length = 4): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function generatePlayerId(): string {
  const rand = generateUnambiguousCode(6).toLowerCase();
  return `p_${Date.now().toString(36)}_${rand}`;
}

export function generateCeremonyRunId(): string {
  return `cer_${Date.now().toString(36)}_${generateUnambiguousCode(4).toLowerCase()}`;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

/**
 * Almacenamiento aislado por código de sala (`perfect_life_room_<CODE>`).
 */
export function loadRoomSession(roomCode: string): StoredSession | null {
  const clean = normalizeRoomCode(roomCode);
  if (!clean) return null;
  try {
    const raw = localStorage.getItem(`${ROOM_STORAGE_PREFIX}${clean}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed.localRoom) {
      parsed.localRoom = normalizeRoom(clean, parsed.localRoom) ?? undefined;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function loadActiveSession(): StoredSession | null {
  try {
    const activeCode = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!activeCode) return null;
    return loadRoomSession(activeCode);
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      return;
    }
    const clean = normalizeRoomCode(session.roomCode);
    if (!clean) return;
    localStorage.setItem(`${ROOM_STORAGE_PREFIX}${clean}`, JSON.stringify(session));
    localStorage.setItem(ACTIVE_SESSION_KEY, clean);
  } catch {
    // Ignorar errores de cuota o modo privado estricto
  }
}

export function clearRoomSession(roomCode?: string): void {
  try {
    const target = roomCode ? normalizeRoomCode(roomCode) : localStorage.getItem(ACTIVE_SESSION_KEY);
    if (target) {
      localStorage.removeItem(`${ROOM_STORAGE_PREFIX}${target}`);
    }
    localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function createEmptyRoom(code: string): RoomDocument {
  const now = Date.now();
  return {
    code: normalizeRoomCode(code),
    createdAt: now,
    updatedAt: now,
    phase: 'lobby',
    ceremonyRunId: '',
    revealStep: 0,
    podiumStep: 0,
    revealOrder: [],
    players: {},
  };
}

/**
 * Capa de persistencia en tiempo real sobre Firebase Realtime Database (REST + SSE + polling)
 * con `cache: 'no-store'`, escrituras atómicas por jugador y normalización defensiva.
 */
export class RoomStore {
  private pollTimer: number | null = null;
  private eventSource: EventSource | null = null;

  public isOnlineAvailable(): boolean {
    return isOnlineRoomsConfigured();
  }

  public async createOnlineRoom(): Promise<RoomDocument> {
    if (!isOnlineRoomsConfigured()) {
      throw new Error('ONLINE_NOT_CONFIGURED');
    }

    let code = '';
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = generateUnambiguousCode(4);
      const checkRes = await fetch(
        `${FIREBASE_DATABASE_URL}/rooms/${candidate}/createdAt.json`,
        { cache: 'no-store' },
      );
      if (!checkRes.ok) {
        throw new Error(`Error de red al comprobar la sala (${checkRes.status})`);
      }
      const existing = await checkRes.json();
      if (existing === null) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      throw new Error('No se pudo reservar un código libre. Inténtalo de nuevo.');
    }

    const room = createEmptyRoom(code);
    const putRes = await fetch(`${FIREBASE_DATABASE_URL}/rooms/${code}.json`, {
      method: 'PUT',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(room),
    });
    if (!putRes.ok) {
      throw new Error(`No se pudo crear la sala (${putRes.status})`);
    }
    return room;
  }

  public async fetchOnlineRoom(code: string): Promise<RoomDocument | null> {
    if (!isOnlineRoomsConfigured()) return null;
    const clean = normalizeRoomCode(code);
    if (clean.length !== 4) return null;
    const res = await fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}.json`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`No se pudo conectar con la sala (${res.status})`);
    }
    const data = await res.json();
    return normalizeRoom(clean, data);
  }

  public async upsertPlayerOnline(code: string, player: PlayerEntryInput): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(
      `${FIREBASE_DATABASE_URL}/rooms/${clean}/players/${encodeURIComponent(player.id)}.json`,
      {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(player),
      },
    );
    if (!res.ok) {
      throw new Error(`No se pudieron guardar los datos (${res.status})`);
    }
    void fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}/updatedAt.json`, {
      method: 'PUT',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Date.now()),
    }).catch(() => {});
  }

  public async deletePlayerOnline(code: string, playerId: string): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(
      `${FIREBASE_DATABASE_URL}/rooms/${clean}/players/${encodeURIComponent(playerId)}.json`,
      { method: 'DELETE', cache: 'no-store' },
    );
    if (!res.ok) {
      throw new Error(`No se pudo eliminar al jugador (${res.status})`);
    }
  }

  public async updateRoomPhaseOnline(
    code: string,
    patch: {
      phase?: RoomPhase;
      ceremonyRunId?: string;
      revealStep?: number;
      podiumStep?: number;
      revealOrder?: string[];
      players?: Record<string, PlayerEntryInput>;
    },
  ): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}.json`, {
      method: 'PATCH',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...patch, updatedAt: Date.now() }),
    });
    if (!res.ok) {
      throw new Error(`No se pudo actualizar el estado de la sala (${res.status})`);
    }
  }

  /**
   * Suscripción en tiempo real separando estrictamente los errores de red/Firebase
   * de cualquier error en el callback de UI (`onUpdate`).
   */
  public subscribeOnlineRoom(
    code: string,
    onUpdate: (room: RoomDocument) => void,
    onNetworkError?: (err: Error) => void,
  ): () => void {
    this.unsubscribe();
    const clean = normalizeRoomCode(code);
    let active = true;

    const pull = async () => {
      if (!active) return;
      let room: RoomDocument | null = null;
      try {
        room = await this.fetchOnlineRoom(clean);
      } catch (err) {
        if (active && onNetworkError) {
          onNetworkError(err instanceof Error ? err : new Error(String(err)));
        }
        return;
      }

      if (active && room) {
        try {
          onUpdate(room);
        } catch (uiErr) {
          // Nunca mezclar un error de UI con "Problema de conexión con Firebase"
          console.error('[Perfect Life] Error interno al procesar estado de sala:', uiErr);
        }
      }
    };

    if (typeof EventSource !== 'undefined') {
      try {
        const es = new EventSource(`${FIREBASE_DATABASE_URL}/rooms/${clean}.json`);
        this.eventSource = es;
        es.addEventListener('put', () => {
          void pull();
        });
        es.addEventListener('patch', () => {
          void pull();
        });
      } catch {
        // Fallback silencioso a polling
      }
    }

    this.pollTimer = window.setInterval(() => {
      void pull();
    }, 2500);

    return () => {
      active = false;
      this.unsubscribe();
    };
  }

  public unsubscribe(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
