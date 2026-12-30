import { FIREBASE_DATABASE_URL, isOnlineRoomsConfigured } from './firebaseConfig';
import type { PlayerEntryInput, RoomDocument, RoomPhase, StoredSession } from './types';

// Alfabeto de 4 caracteres sin ambigüedades (excluye O, 0, I, 1)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_STORAGE_KEY = 'perfect_life_score_session_v1';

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

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignorar errores de cuota o modo privado estricto
  }
}

export function createEmptyRoom(code: string): RoomDocument {
  const now = Date.now();
  return {
    code,
    createdAt: now,
    updatedAt: now,
    phase: 'lobby',
    revealStep: 0,
    podiumStep: 0,
    revealOrder: [],
    players: {},
  };
}

function normalizeRoomDocument(code: string, raw: unknown): RoomDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<RoomDocument>;
  if (!obj.createdAt) return null;
  return {
    code: obj.code ?? code,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt ?? obj.createdAt,
    phase: obj.phase ?? 'lobby',
    revealStep: typeof obj.revealStep === 'number' ? obj.revealStep : 0,
    podiumStep: typeof obj.podiumStep === 'number' ? obj.podiumStep : 0,
    revealOrder: Array.isArray(obj.revealOrder) ? obj.revealOrder : [],
    players: obj.players && typeof obj.players === 'object' ? obj.players : {},
  };
}

/**
 * Capa de persistencia en tiempo real sobre Firebase Realtime Database (REST + polling rápido)
 * con escrituras atómicas por clave individual de jugador (`rooms/{code}/players/{playerId}`).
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

    // Buscar un código de 4 caracteres sin colisión en la base de datos
    let code = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateUnambiguousCode(4);
      const checkRes = await fetch(
        `${FIREBASE_DATABASE_URL}/rooms/${candidate}/createdAt.json`,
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
    const res = await fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}.json`);
    if (!res.ok) {
      throw new Error(`No se pudo conectar con la sala (${res.status})`);
    }
    const data = await res.json();
    return normalizeRoomDocument(clean, data);
  }

  /**
   * Escritura atómica bajo clave individual de jugador:
   * dos jugadores pulsando Guardar a la vez nunca se sobrescriben.
   */
  public async upsertPlayerOnline(code: string, player: PlayerEntryInput): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(
      `${FIREBASE_DATABASE_URL}/rooms/${clean}/players/${encodeURIComponent(player.id)}.json`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(player),
      },
    );
    if (!res.ok) {
      throw new Error(`No se pudieron guardar los datos (${res.status})`);
    }
    // Actualizar marca temporal sin tocar otros jugadores
    void fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}/updatedAt.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Date.now()),
    }).catch(() => {});
  }

  public async deletePlayerOnline(code: string, playerId: string): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(
      `${FIREBASE_DATABASE_URL}/rooms/${clean}/players/${encodeURIComponent(playerId)}.json`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      throw new Error(`No se pudo eliminar al jugador (${res.status})`);
    }
  }

  public async updateRoomPhaseOnline(
    code: string,
    patch: {
      phase?: RoomPhase;
      revealStep?: number;
      podiumStep?: number;
      revealOrder?: string[];
      players?: Record<string, PlayerEntryInput>;
    },
  ): Promise<void> {
    const clean = normalizeRoomCode(code);
    const res = await fetch(`${FIREBASE_DATABASE_URL}/rooms/${clean}.json`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...patch, updatedAt: Date.now() }),
    });
    if (!res.ok) {
      throw new Error(`No se pudo actualizar el estado de la sala (${res.status})`);
    }
  }

  public subscribeOnlineRoom(
    code: string,
    onUpdate: (room: RoomDocument) => void,
    onError?: (err: Error) => void,
  ): () => void {
    this.unsubscribe();
    const clean = normalizeRoomCode(code);
    let active = true;

    const pull = async () => {
      if (!active) return;
      try {
        const room = await this.fetchOnlineRoom(clean);
        if (active && room) onUpdate(room);
      } catch (err) {
        if (active && onError) onError(err instanceof Error ? err : new Error(String(err)));
      }
    };

    // Firebase Realtime Database soporta SSE nativo en GET .json con Accept: text/event-stream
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

    // Polling de respaldo cada 2.5 s para redes móviles inestables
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
