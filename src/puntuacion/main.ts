import '../styles/tokens.css';
import './styles.css';

import confetti from 'canvas-confetti';
import qrcode from 'qrcode-generator';
import type { GameData, NormalResourceKey, Resources } from '../engine/types';
import type { CardTextsData } from '../engine/interactive/types';
import { getCardArtUrl } from '../ui/art';
import {
  applyValidatedPensionMoves,
  buildBreakdownMatrix,
  buildOlympicCeremonyPlan,
  computeBaseRevealOrder,
  computeFinalAwards,
  formatSummaryText,
  MAX_HITOS,
  MAX_PENSION_MOVES,
  resourceFullName,
  scoreAndRankPlayers,
} from './calc';
import {
  clearRoomSession,
  createEmptyRoom,
  generateCeremonyRunId,
  generatePlayerId,
  generateUnambiguousCode,
  loadActiveSession,
  loadRoomSession,
  normalizeRoomCode,
  RoomStore,
  saveStoredSession,
  toSafeArray,
} from './roomStore';
import { shouldStartOrTransitionCeremony } from './ceremonySync';
import { sound } from './sound';
import {
  ICON_ARROW_RIGHT,
  ICON_CHECK,
  ICON_CLOSE,
  ICON_COPY,
  ICON_EDIT,
  ICON_INFO,
  ICON_LOCK,
  ICON_MEDAL_BRONZE,
  ICON_MEDAL_SILVER,
  ICON_MINUS,
  ICON_MOON,
  ICON_PLUS,
  ICON_QR,
  ICON_REPEAT,
  ICON_ROW_BASE,
  ICON_ROW_BONUS,
  ICON_ROW_DREAM,
  ICON_ROW_HITOS,
  ICON_ROW_SF,
  ICON_ROW_TOTAL,
  ICON_SUN,
  ICON_TRASH,
  ICON_TROPHY,
  ICON_TROPHY_GOLD,
  ICON_USERS,
  ICON_VOLUME_OFF,
  ICON_VOLUME_ON,
} from './icons';
import type {
  PactStatus,
  PensionMove,
  PlayerEntryInput,
  PlayerScoredResult,
  RoomDocument,
} from './types';

type ViewMode = 'home' | 'lobby' | 'form' | 'spoiler' | 'guest_wait' | 'reveal';

type CeremonySubStage =
  | 'base'
  | 'calculating'
  | 'out_of_podium'
  | 'podium_3_orbit'
  | 'podium_3_reveal'
  | 'duel_scores'
  | 'duel_spin'
  | 'done';

interface FormDraft {
  editingPlayerId: string | null;
  deviceOrigin: 'local' | 'remote';
  name: string;
  characterId: string;
  resources: Resources;
  hitoIds: string[];
  pensionMoves: PensionMove[];
  pactStatus: PactStatus;
  dreamId: string;
  pensionFrom: NormalResourceKey;
  pensionTo: NormalResourceKey;
}

const THEME_KEY = 'perfect_life_score_theme';
const CALCULATING_MESSAGES = [
  'Aplicando Sueños Secretos...',
  'Revisando la Salud Física a los 65...',
  'Ajustando cuentas con Hacienda...',
];

const store = new RoomStore();

let gameData: GameData | null = null;
let cardTexts: CardTextsData | null = null;

let view: ViewMode = 'home';
let sessionMode: 'online' | 'local' = 'online';
let role: 'host' | 'guest' = 'host';
let room: RoomDocument | null = null;
let myPlayerId: string | undefined;
let joinCodeInput = '';
let statusError: string | null = null;
let connectionWarning: string | null = null;
let statusBusy = false;
let spoilerPlayerName = '';
let breakdownModalPlayerId: string | null = null;
let formDraft: FormDraft = createBlankDraft('local');
let unsubscribeOnline: (() => void) | null = null;
let toastTimer: number | null = null;

// Estado local de la animación de ceremonia en 5 pasos
let ceremonyStage: CeremonySubStage = 'base';
let baseVisibleCount = 0;
let outVisibleCount = 0;
let calcMessageIndex = 0;
let slotIndex2 = 0;
let slotIndex1 = 1;
let slotTickCount = 0;
let ceremonyTimeouts: number[] = [];
let ceremonyIntervals: number[] = [];
let ceremonyRafs: number[] = [];
let activeCeremonySyncKey = '';
let ceremonyAutoStartedAt = 0;
let ceremonyAutoTotalMs = 0;

function createBlankDraft(origin: 'local' | 'remote'): FormDraft {
  return {
    editingPlayerId: null,
    deviceOrigin: origin,
    name: '',
    characterId: '',
    resources: { D: 3, TL: 3, SM: 3, SF: 8 },
    hitoIds: [],
    pensionMoves: [],
    pactStatus: 'none',
    dreamId: '',
    pensionFrom: 'D',
    pensionTo: 'TL',
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function clearCeremonyTimers(): void {
  for (const t of ceremonyTimeouts) window.clearTimeout(t);
  for (const iv of ceremonyIntervals) window.clearInterval(iv);
  for (const raf of ceremonyRafs) window.cancelAnimationFrame(raf);
  ceremonyTimeouts = [];
  ceremonyIntervals = [];
  ceremonyRafs = [];
}

function scheduleCeremony(fn: () => void, ms: number): void {
  const id = window.setTimeout(fn, ms);
  ceremonyTimeouts.push(id);
}

function animateRollUpSelector(selector: string, targetValue: number, durationMs = 360): void {
  if (prefersReducedMotion()) return;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  const start = performance.now();
  const fromVal = Math.max(0, Math.round(targetValue * 0.45));
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = String(Math.round(fromVal + (targetValue - fromVal) * eased));
    if (t < 1) {
      ceremonyRafs.push(window.requestAnimationFrame(step));
    } else {
      el.textContent = String(targetValue);
    }
  };
  ceremonyRafs.push(window.requestAnimationFrame(step));
}

function syncUrlRoomCode(code: string | null): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (code) {
      url.searchParams.set('sala', normalizeRoomCode(code));
    } else {
      url.searchParams.delete('sala');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // ignore
  }
}

function showToast(message: string): void {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  document.body.appendChild(el);
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.remove();
    toastTimer = null;
  }, 2400);
}

function getBasePageUrl(): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

function buildQrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function preloadArtAssets(data: GameData): void {
  for (const dream of data.secret_dreams) {
    const img = new Image();
    img.decoding = 'async';
    img.src = getCardArtUrl(dream.id);
  }
  for (const ch of data.characters) {
    const img = new Image();
    img.decoding = 'async';
    img.src = getCardArtUrl(ch.id);
  }
}

function getAllLobbyPlayers(r: RoomDocument | null): PlayerEntryInput[] {
  if (!r || !r.players || typeof r.players !== 'object') return [];
  return Object.values(r.players)
    .filter((p): p is PlayerEntryInput => Boolean(p && typeof p === 'object'))
    .sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));
}

function getReadyPlayers(r: RoomDocument | null): PlayerEntryInput[] {
  return getAllLobbyPlayers(r).filter((p) => p.status !== 'joining' && Boolean(p.dreamId));
}

function persistSession(): void {
  if (!room) {
    saveStoredSession(null);
    return;
  }
  saveStoredSession({
    mode: sessionMode,
    role,
    roomCode: room.code,
    myPlayerId,
    localRoom: sessionMode === 'local' ? room : undefined,
  });
}

function getTheme(): 'dark' | 'light' {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function setTheme(theme: 'dark' | 'light'): void {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

function revalidateDraftPension(): void {
  const hasPension = formDraft.hitoIds.includes('plan_pensiones');
  if (!hasPension) {
    formDraft.pensionMoves = [];
    return;
  }
  const { validMoves } = applyValidatedPensionMoves(
    formDraft.resources,
    formDraft.pensionMoves,
    true,
  );
  formDraft.pensionMoves = validMoves;
}

function togglePactOption(option: 'none' | 'lvl1' | 'lvl2'): void {
  if (option === 'none') {
    formDraft.pactStatus = 'none';
    return;
  }
  const has1 = formDraft.pactStatus === 'lvl1' || formDraft.pactStatus === 'both';
  const has2 = formDraft.pactStatus === 'lvl2' || formDraft.pactStatus === 'both';
  const next1 = option === 'lvl1' ? !has1 : has1;
  const next2 = option === 'lvl2' ? !has2 : has2;
  if (next1 && next2) formDraft.pactStatus = 'both';
  else if (next2) formDraft.pactStatus = 'lvl2';
  else if (next1) formDraft.pactStatus = 'lvl1';
  else formDraft.pactStatus = 'none';
}

function getPortraitUrl(r: PlayerScoredResult): string | null {
  if (r.entry.characterId) return getCardArtUrl(r.entry.characterId);
  return null;
}

function renderAvatarCircle(r: PlayerScoredResult, sizeClass = 'orbit-avatar'): string {
  const url = getPortraitUrl(r);
  if (url) {
    return `<img class="${sizeClass}" src="${url}" alt="${escapeHtml(r.entry.name)}" />`;
  }
  return `<div class="${sizeClass}">${escapeHtml(r.entry.name.slice(0, 1).toUpperCase())}</div>`;
}

// ---------- Ceremonia en 5 pasos (100dvh, orden inverso y sincronizada) ----------

function startStep1BaseRanking(playersCount: number): void {
  clearCeremonyTimers();
  ceremonyStage = 'base';
  ceremonyAutoStartedAt = 0;
  ceremonyAutoTotalMs = 0;
  if (prefersReducedMotion()) {
    baseVisibleCount = playersCount;
    render();
    return;
  }
  baseVisibleCount = 0;
  render();

  const ready = getReadyPlayers(room);
  const byBase = gameData
    ? scoreAndRankPlayers(gameData, ready).sort(
        (a, b) =>
          b.baseScore - a.baseScore ||
          b.evaluation.hitosCount - a.evaluation.hitosCount ||
          a.entry.name.localeCompare(b.entry.name, 'es'),
      )
    : [];

  // Rellena de ABAJO ARRIBA (ultimo puesto -> primero)
  for (let step = 1; step <= playersCount; step++) {
    scheduleCeremony(() => {
      baseVisibleCount = step;
      sound.playTick();
      render();
      const targetIdx = playersCount - step;
      const entry = byBase[targetIdx];
      if (entry) {
        animateRollUpSelector(`[data-base-score-idx="${targetIdx}"]`, entry.baseScore, 340);
      }
    }, step * 480);
  }
}

function fireWinnerConfetti(): void {
  if (prefersReducedMotion()) return;
  try {
    void confetti({
      particleCount: 85,
      spread: 70,
      origin: { y: 0.58 },
      colors: ['#e5a93c', '#fff0a8', '#34d399', '#60a5fa', '#cbd5e1'],
      disableForReducedMotion: true,
    });
  } catch {
    // ignore
  }
}

function startAutomaticCeremony(ranked: PlayerScoredResult[]): void {
  clearCeremonyTimers();
  const n = ranked.length;

  if (prefersReducedMotion() || n < 2) {
    ceremonyStage = 'done';
    render();
    return;
  }

  const plan = buildOlympicCeremonyPlan(ranked);
  const outGroupCount = plan.outOfPodiumGroups.length;
  const outStageMs = outGroupCount > 0 ? outGroupCount * 650 + 5500 : 0;
  const paso4Ms = plan.showThirdPedestal ? 4000 + 2500 : 0;
  const paso5Ms = 1500 + 5000;
  ceremonyAutoStartedAt = Date.now();
  ceremonyAutoTotalMs = 2800 + outStageMs + paso4Ms + paso5Ms;

  // Paso 2: Calculando resultados (~2,8 s)
  ceremonyStage = 'calculating';
  calcMessageIndex = 0;
  render();

  scheduleCeremony(() => {
    calcMessageIndex = 1;
    render();
  }, 920);

  scheduleCeremony(() => {
    calcMessageIndex = 2;
    render();
  }, 1860);

  const runPaso4And5 = () => {
    if (plan.showThirdPedestal) {
      // Paso 4: Podio expectante con orbitas durante 4 segundos completos (4000 ms)
      ceremonyStage = 'podium_3_orbit';
      render();

      scheduleCeremony(() => {
        ceremonyStage = 'podium_3_reveal';
        sound.playPodium(3);
        render();

        scheduleCeremony(() => {
          runPaso5Duel();
        }, 2500);
      }, 4000);
    } else {
      runPaso5Duel();
    }
  };

  const runPaso5Duel = () => {
    // Paso 5.1: Mostrar unicamente puntuaciones finales (1.o y 2.o, o solo 1.o compartido)
    ceremonyStage = 'duel_scores';
    slotIndex2 = 0;
    slotIndex1 = plan.hasSharedVictory ? 0 : 1;
    slotTickCount = 0;
    sound.playTick();
    render();

    if (plan.first[0]) {
      animateRollUpSelector('[data-duel-score="1"]', plan.first[0].evaluation.totalScore, 520);
    }
    if (plan.second[0]) {
      animateRollUpSelector('[data-duel-score="2"]', plan.second[0].evaluation.totalScore, 520);
    }

    scheduleCeremony(() => {
      // Paso 5.2: Efecto tragaperras (~5,0 s) con desaceleracion ease-out muy marcada
      ceremonyStage = 'duel_spin';
      render();

      const totalSteps = 26;
      const totalDurationMs = 5000;
      const weights: number[] = [];
      let sumW = 0;
      for (let i = 0; i < totalSteps; i++) {
        const t = i / (totalSteps - 1);
        const w = 0.2 + Math.pow(t, 2.85) * 5.2;
        weights.push(w);
        sumW += w;
      }

      const cycleLen = plan.hasSharedVictory ? Math.max(2, plan.first.length) : 2;
      let elapsed = 0;
      for (let step = 0; step < totalSteps; step++) {
        const stepDelay = Math.round((weights[step] / sumW) * totalDurationMs);
        elapsed += stepDelay;
        const progress = step / (totalSteps - 1);

        scheduleCeremony(() => {
          if (step < totalSteps - 1) {
            slotIndex2 = (slotIndex2 + 1) % 2;
            slotIndex1 = (slotIndex1 + 1) % cycleLen;
            slotTickCount += 1;
            sound.playSlotClick(progress);
            render();
          } else {
            // Paso 5.3: Detenerse de golpe y revelar todos los puestos del podio a la vez
            ceremonyStage = 'done';
            sound.playPodium(1);
            fireWinnerConfetti();
            render();
          }
        }, elapsed);
      }
    }, 1500);
  };

  scheduleCeremony(() => {
    if (outGroupCount > 0) {
      // Paso 3: Fuera del podio (grupos con puesto olimpico >= 4 de abajo arriba, luego pausa ~5,5 s)
      ceremonyStage = 'out_of_podium';
      outVisibleCount = 0;
      render();

      for (let step = 1; step <= outGroupCount; step++) {
        scheduleCeremony(() => {
          outVisibleCount = step;
          sound.playFlip();
          render();
        }, (step - 1) * 650 + 80);
      }

      const afterAllOutMs = (outGroupCount - 1) * 650 + 80 + 5500;
      scheduleCeremony(() => {
        runPaso4And5();
      }, afterAllOutMs);
    } else {
      runPaso4And5();
    }
  }, 2800);
}

function syncCeremonyStateFromRoom(updated: RoomDocument): void {
  if (!gameData) return;
  const ready = getReadyPlayers(updated);

  const { shouldTransition, nextSyncKey } = shouldStartOrTransitionCeremony(
    activeCeremonySyncKey,
    updated,
  );

  if (updated.phase === 'lobby') {
    if (shouldTransition) {
      clearCeremonyTimers();
      activeCeremonySyncKey = '';
    }
    return;
  }

  view = 'reveal';

  // Si llega un snapshot idéntico de polling/SSE con el mismo ceremonyRunId y fase,
  // NO re-renderizar ni reiniciar timers ni tragaperras.
  if (!shouldTransition) {
    return;
  }
  activeCeremonySyncKey = nextSyncKey;

  if (updated.phase === 'base_ranking') {
    startStep1BaseRanking(ready.length);
  } else if (updated.phase === 'revealing') {
    const ranked = scoreAndRankPlayers(gameData, ready);
    startAutomaticCeremony(ranked);
  } else if (updated.phase === 'podium') {
    clearCeremonyTimers();
    ceremonyStage = 'done';
    render();
  }
}

function handleVisibilityResume(): void {
  if (document.visibilityState !== 'visible') return;
  if (!room || !gameData) return;

  // Si el móvil volvió tras bloquearse durante la ceremonia automática y ya pasó el tiempo,
  // cerrar limpiamente al paso final sin quedarse colgado.
  if (view === 'reveal' && ceremonyStage !== 'done' && ceremonyStage !== 'base') {
    if (ceremonyAutoStartedAt > 0 && Date.now() - ceremonyAutoStartedAt >= ceremonyAutoTotalMs) {
      clearCeremonyTimers();
      ceremonyStage = 'done';
      render();
      return;
    }
  }

  if (sessionMode === 'online') {
    void store
      .fetchOnlineRoom(room.code)
      .then((fresh) => {
        if (!fresh) return;
        room = fresh;
        persistSession();
        if (fresh.phase !== 'lobby') {
          syncCeremonyStateFromRoom(fresh);
        } else if (view === 'lobby' || view === 'guest_wait') {
          render();
        }
      })
      .catch(() => {});
  }
}

// ---------- Conexión Online / Salas ----------

function startOnlineSubscription(code: string): void {
  if (unsubscribeOnline) {
    unsubscribeOnline();
    unsubscribeOnline = null;
  }
  unsubscribeOnline = store.subscribeOnlineRoom(
    code,
    (updated) => {
      connectionWarning = null;
      room = updated;
      persistSession();

      if (updated.phase !== 'lobby') {
        syncCeremonyStateFromRoom(updated);
        return;
      }

      if (role === 'guest' && view === 'reveal') {
        clearCeremonyTimers();
        activeCeremonySyncKey = '';
        const me = myPlayerId ? updated.players[myPlayerId] : undefined;
        view = me && me.status !== 'joining' ? 'guest_wait' : 'form';
      }
      // Si el usuario está rellenando el formulario, no interrumpir su escritura con re-renders
      if (view !== 'form') {
        render();
      }
    },
    (err) => {
      connectionWarning = `Problema de conexión con Firebase (${err.message}). Reintentando automáticamente...`;
      if (view !== 'form') {
        render();
      }
    },
  );
}

async function handleCreateOnlineRoom(): Promise<void> {
  statusError = null;
  connectionWarning = null;
  if (!store.isOnlineAvailable()) {
    statusError =
      'No hay URL de Firebase configurada. Usa el botón de modo 1 solo dispositivo si deseas jugar sin conexión.';
    render();
    return;
  }
  statusBusy = true;
  render();
  try {
    clearCeremonyTimers();
    activeCeremonySyncKey = '';
    clearRoomSession();
    const created = await store.createOnlineRoom();
    sessionMode = 'online';
    role = 'host';
    room = created;
    myPlayerId = undefined;
    view = 'lobby';
    syncUrlRoomCode(created.code);
    persistSession();
    startOnlineSubscription(created.code);
  } catch (err) {
    statusError =
      err instanceof Error
        ? `No se pudo conectar con Firebase para crear la sala: ${err.message}. Comprueba tu conexión o elige explícitamente el modo 1 solo dispositivo.`
        : 'No se pudo conectar con Firebase para crear la sala.';
  } finally {
    statusBusy = false;
    render();
  }
}

function handleStartLocalMode(): void {
  if (unsubscribeOnline) {
    unsubscribeOnline();
    unsubscribeOnline = null;
  }
  clearCeremonyTimers();
  activeCeremonySyncKey = '';
  clearRoomSession();
  sessionMode = 'local';
  role = 'host';
  room = createEmptyRoom(generateUnambiguousCode(4));
  myPlayerId = undefined;
  statusError = null;
  connectionWarning = null;
  view = 'lobby';
  syncUrlRoomCode(null);
  persistSession();
  render();
}

async function handleJoinOnlineRoom(rawCode: string): Promise<void> {
  const code = normalizeRoomCode(rawCode);
  statusError = null;
  connectionWarning = null;
  if (code.length !== 4) {
    statusError = 'Introduce un código de sala de 4 caracteres.';
    render();
    return;
  }
  if (!store.isOnlineAvailable()) {
    statusError = 'La conexión online con Firebase no está configurada.';
    render();
    return;
  }
  statusBusy = true;
  render();
  try {
    const found = await store.fetchOnlineRoom(code);
    if (!found) {
      statusError = `No existe ninguna sala activa con el código ${code}.`;
      return;
    }

    // Recuperar sesión aislada de esta sala concreta (si el usuario recargó con F5)
    const roomSession = loadRoomSession(code);
    const recoveredRole = roomSession?.mode === 'online' ? roomSession.role : 'guest';
    const recoveredPlayerId = roomSession?.mode === 'online' ? roomSession.myPlayerId : undefined;

    sessionMode = 'online';
    role = recoveredRole;
    room = found;
    syncUrlRoomCode(found.code);

    if (role === 'host') {
      myPlayerId = undefined;
      persistSession();
      startOnlineSubscription(found.code);
      if (found.phase !== 'lobby') {
        syncCeremonyStateFromRoom(found);
      } else {
        view = 'lobby';
      }
      return;
    }

    myPlayerId = recoveredPlayerId ?? generatePlayerId();

    if (found.phase !== 'lobby') {
      persistSession();
      startOnlineSubscription(found.code);
      syncCeremonyStateFromRoom(found);
      return;
    }

    const existingMe = found.players[myPlayerId];
    if (existingMe && existingMe.status !== 'joining') {
      view = 'guest_wait';
    } else {
      const stub: PlayerEntryInput = existingMe ?? {
        id: myPlayerId,
        name: 'Jugador conectándose...',
        resources: { D: 3, TL: 3, SM: 3, SF: 8 },
        hitoIds: [],
        pensionMoves: [],
        pactStatus: 'none',
        dreamId: '',
        submittedAt: Date.now(),
        deviceOrigin: 'remote',
        status: 'joining',
      };
      try {
        await store.upsertPlayerOnline(found.code, stub);
        found.players[myPlayerId] = stub;
      } catch {
        connectionWarning = 'Conectado a la sala con señal inestable. Asegúrate de guardar tu ficha.';
      }
      formDraft = createBlankDraft('remote');
      formDraft.editingPlayerId = myPlayerId;
      view = 'form';
    }
    persistSession();
    startOnlineSubscription(found.code);
  } catch (err) {
    statusError =
      err instanceof Error
        ? `No se pudo conectar con Firebase para unirte a la sala: ${err.message}.`
        : 'Error de conexión al unirte a la sala.';
  } finally {
    statusBusy = false;
    render();
  }
}

function openFormForNewLocalPlayer(): void {
  statusError = null;
  formDraft = createBlankDraft('local');
  view = 'form';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openFormForEdit(player: PlayerEntryInput): void {
  statusError = null;
  formDraft = {
    editingPlayerId: player.id,
    deviceOrigin: player.deviceOrigin,
    name: player.status === 'joining' ? '' : player.name,
    characterId: player.characterId ?? '',
    resources: { ...(player.resources ?? { D: 0, TL: 0, SM: 0, SF: 8 }) },
    hitoIds: toSafeArray<string>(player.hitoIds),
    pensionMoves: toSafeArray<PensionMove>(player.pensionMoves).map((m) => ({ ...m })),
    pactStatus: player.pactStatus ?? 'none',
    dreamId: player.dreamId ?? '',
    pensionFrom: 'D',
    pensionTo: 'TL',
  };
  view = 'form';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function handleSaveForm(): Promise<void> {
  if (!room || !gameData) return;
  if (room.phase !== 'lobby') {
    statusError = 'La ceremonia ya ha comenzado; no se pueden modificar las fichas.';
    render();
    return;
  }
  const trimmedName = formDraft.name.trim();
  if (!trimmedName) {
    statusError = 'Escribe el nombre del jugador antes de guardar.';
    render();
    return;
  }
  if (!formDraft.dreamId) {
    statusError = 'Selecciona tu Sueño Secreto antes de guardar.';
    render();
    return;
  }

  revalidateDraftPension();
  const id = formDraft.editingPlayerId ?? generatePlayerId();
  const entry: PlayerEntryInput = {
    id,
    name: trimmedName,
    characterId: formDraft.characterId || undefined,
    resources: {
      D: Math.max(0, Math.floor(formDraft.resources.D)),
      TL: Math.max(0, Math.floor(formDraft.resources.TL)),
      SM: Math.max(0, Math.floor(formDraft.resources.SM)),
      SF: Math.max(0, Math.min(10, Math.floor(formDraft.resources.SF))),
    },
    hitoIds: formDraft.hitoIds.slice(0, MAX_HITOS),
    pensionMoves: formDraft.hitoIds.includes('plan_pensiones')
      ? formDraft.pensionMoves.slice(0, MAX_PENSION_MOVES)
      : [],
    pactStatus: formDraft.pactStatus,
    dreamId: formDraft.dreamId,
    submittedAt: room.players[id]?.submittedAt ?? Date.now(),
    deviceOrigin: formDraft.deviceOrigin,
    status: 'ready',
  };

  statusError = null;
  if (sessionMode === 'online') {
    statusBusy = true;
    render();
    try {
      await store.upsertPlayerOnline(room.code, entry);
      connectionWarning = null;
      room = {
        ...room,
        updatedAt: Date.now(),
        players: { ...room.players, [id]: entry },
      };
    } catch (err) {
      statusError =
        err instanceof Error
          ? `No se pudo enviar tu ficha a Firebase: ${err.message}. Comprueba tu conexión e inténtalo de nuevo.`
          : 'No se pudo enviar tu ficha a la sala online.';
      statusBusy = false;
      render();
      return;
    } finally {
      statusBusy = false;
    }
  } else {
    room = {
      ...room,
      updatedAt: Date.now(),
      players: { ...room.players, [id]: entry },
    };
  }

  persistSession();

  if (role === 'guest') {
    myPlayerId = id;
    persistSession();
    view = 'guest_wait';
  } else {
    spoilerPlayerName = entry.name;
    view = 'spoiler';
  }
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function handleDeletePlayer(playerId: string): Promise<void> {
  if (!room) return;
  if (sessionMode === 'online') {
    try {
      await store.deletePlayerOnline(room.code, playerId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error al eliminar jugador en Firebase');
      return;
    }
  }
  const nextPlayers = { ...room.players };
  delete nextPlayers[playerId];
  room = { ...room, updatedAt: Date.now(), players: nextPlayers };
  persistSession();
  render();
}

async function syncRoomPatch(patch: Partial<RoomDocument>): Promise<boolean> {
  if (!room) return false;
  const nextRoom: RoomDocument = { ...room, ...patch, updatedAt: Date.now() };
  if (sessionMode === 'online') {
    try {
      await store.updateRoomPhaseOnline(room.code, {
        phase: nextRoom.phase,
        ceremonyRunId: nextRoom.ceremonyRunId,
        revealStep: nextRoom.revealStep,
        podiumStep: nextRoom.podiumStep,
        revealOrder: nextRoom.revealOrder,
        ...(patch.players ? { players: patch.players } : {}),
      });
      connectionWarning = null;
    } catch (err) {
      connectionWarning =
        err instanceof Error
          ? `Error de conexión con Firebase al sincronizar la ceremonia: ${err.message}.`
          : 'Error de conexión con Firebase al sincronizar la ceremonia.';
      render();
      return false;
    }
  }
  room = nextRoom;
  persistSession();
  return true;
}

async function handleStartCeremony(): Promise<void> {
  if (!room || !gameData) return;
  const ready = getReadyPlayers(room);
  if (ready.length < 2) return;
  const order = computeBaseRevealOrder(gameData, ready);
  const runId = generateCeremonyRunId();
  const ok = await syncRoomPatch({
    phase: 'base_ranking',
    ceremonyRunId: runId,
    revealStep: (room.revealStep || 0) + 1,
    podiumStep: 0,
    revealOrder: order,
  });
  if (ok && room) {
    syncCeremonyStateFromRoom(room);
  }
}

async function handleContinueFromBase(): Promise<void> {
  if (!room || !gameData) return;
  const ok = await syncRoomPatch({
    phase: 'revealing',
    ceremonyRunId: room.ceremonyRunId || generateCeremonyRunId(),
    revealStep: (room.revealStep || 0) + 1,
    podiumStep: 0,
  });
  if (ok && room) {
    syncCeremonyStateFromRoom(room);
  }
}

async function handleSkipCeremony(): Promise<void> {
  if (!room) return;
  if (role === 'host') {
    const ok = await syncRoomPatch({
      phase: 'podium',
      ceremonyRunId: room.ceremonyRunId || generateCeremonyRunId(),
      podiumStep: 1,
    });
    if (ok && room) {
      syncCeremonyStateFromRoom(room);
    }
  } else {
    clearCeremonyTimers();
    ceremonyStage = 'done';
    render();
  }
}

async function handleReplayCeremony(): Promise<void> {
  if (!room || !gameData) return;
  breakdownModalPlayerId = null;
  if (role === 'host') {
    await handleStartCeremony();
  } else {
    startStep1BaseRanking(getReadyPlayers(room).length);
  }
}

async function handleNewGame(keepRoom: boolean): Promise<void> {
  clearCeremonyTimers();
  activeCeremonySyncKey = '';
  breakdownModalPlayerId = null;
  connectionWarning = null;
  statusError = null;
  if (keepRoom && room && role === 'host') {
    view = 'lobby';
    await syncRoomPatch({
      phase: 'lobby',
      ceremonyRunId: '',
      revealStep: 0,
      podiumStep: 0,
      revealOrder: [],
      players: {},
    });
    render();
    return;
  }
  if (unsubscribeOnline) {
    unsubscribeOnline();
    unsubscribeOnline = null;
  }
  if (room) {
    clearRoomSession(room.code);
  } else {
    clearRoomSession();
  }
  room = null;
  myPlayerId = undefined;
  view = 'home';
  syncUrlRoomCode(null);
  render();
}

// ---------- Renderizado ----------

function renderHeader(): string {
  const isLight = getTheme() === 'light';
  const soundOn = sound.isEnabled();
  const roomPill =
    room && view !== 'home'
      ? `<span class="pill pill-accent">${sessionMode === 'online' ? `Sala ${escapeHtml(room.code)}` : 'Modo local'}</span>`
      : '';

  return `
    <header class="score-header">
      <button type="button" class="score-brand" data-action="go-home" title="Volver al inicio">
        <span class="score-brand-mark">PL</span>
        <span class="score-brand-text">
          <span class="score-brand-title">Perfect Life</span>
          <span class="score-brand-sub">Puntuación final</span>
        </span>
      </button>
      <div class="score-header-actions">
        ${roomPill}
        <button type="button" class="icon-btn ${soundOn ? 'active' : ''}" data-action="toggle-sound" aria-label="Alternar sonido" title="${soundOn ? 'Silenciar efectos' : 'Activar efectos de sonido'}">
          ${soundOn ? ICON_VOLUME_ON : ICON_VOLUME_OFF}
        </button>
        <button type="button" class="icon-btn" data-action="toggle-theme" aria-label="Cambiar tema claro u oscuro" title="${isLight ? 'Tema oscuro' : 'Tema claro'}">
          ${isLight ? ICON_MOON : ICON_SUN}
        </button>
      </div>
    </header>
  `;
}

function renderHome(): string {
  return `
    <section class="hero-block">
      <div class="hero-eyebrow">${ICON_TROPHY} Recuento a los 65 años</div>
      <h1 class="hero-title">Perfect Life</h1>
      <p class="hero-desc">
        Introduce tus recursos, Hitos, Pactos y Sueño Secreto al acabar la Ronda 8 para vivir la ceremonia de resultados en directo.
      </p>
    </section>

    ${statusError ? `<div class="notice notice-danger">${escapeHtml(statusError)}</div>` : ''}

    <div class="home-grid">
      <div class="panel home-card">
        <div>
          <h2 class="panel-title">Crear sala (Anfitrión)</h2>
          <p class="panel-sub">
            Genera un código de 4 letras y un QR dinámico para que cada jugador envíe su puntuación en secreto desde su móvil.
          </p>
        </div>
        <button type="button" class="btn btn-primary btn-block" data-action="create-room" ${statusBusy ? 'disabled' : ''}>
          ${ICON_QR} ${statusBusy ? 'Creando sala...' : 'Crear sala con QR'}
        </button>
      </div>

      <div class="panel home-card">
        <div>
          <h2 class="panel-title">Unirse a sala</h2>
          <p class="panel-sub">
            Introduce el código de 4 caracteres de la pantalla del anfitrión o escanea su código QR.
          </p>
        </div>
        <div class="join-row">
          <input
            type="text"
            class="code-input"
            id="join-code-input"
            maxlength="4"
            autocomplete="off"
            autocapitalize="characters"
            placeholder="ABCD"
            value="${escapeHtml(joinCodeInput)}"
          />
          <button type="button" class="btn btn-primary" data-action="join-room" ${statusBusy ? 'disabled' : ''}>
            Entrar ${ICON_ARROW_RIGHT}
          </button>
        </div>
      </div>
    </div>

    <div class="offline-banner">
      <div>
        <strong>¿Prefieres usar un solo dispositivo sin conexión?</strong>
        <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">
          El modo local protege los Sueños Secretos entre jugadores al pasar el teléfono.
        </div>
      </div>
      <button type="button" class="btn btn-sm" data-action="start-local">
        ${ICON_USERS} Modo 1 solo dispositivo
      </button>
    </div>
  `;
}

function renderLobby(): string {
  if (!room || !gameData) return '';
  const allPlayers = getAllLobbyPlayers(room);
  const readyPlayers = getReadyPlayers(room);
  const canStart = readyPlayers.length >= 2 && readyPlayers.length <= 6;
  const shareUrl = `${getBasePageUrl()}?sala=${encodeURIComponent(room.code)}`;

  return `
    ${connectionWarning ? `<div class="notice notice-danger">${escapeHtml(connectionWarning)}</div>` : ''}
    ${statusError ? `<div class="notice notice-danger">${escapeHtml(statusError)}</div>` : ''}

    ${
      sessionMode === 'online'
        ? `
      <div class="panel">
        <div class="room-banner">
          <div class="qr-box" aria-label="Código QR de la sala">${buildQrSvg(shareUrl)}</div>
          <div>
            <div class="pill pill-ok" style="margin-bottom:8px;">Sala online sincronizada</div>
            <div class="room-code-display">${escapeHtml(room.code)}</div>
            <p class="panel-sub" style="margin:8px 0 12px;">
              Escanea el QR o entra con este código para enviar tu puntuación en secreto. También puedes añadir jugadores desde este mismo dispositivo.
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-sm btn-primary" data-action="copy-link">
                ${ICON_COPY} Copiar enlace de invitación
              </button>
            </div>
          </div>
        </div>
      </div>
    `
        : `
      <div class="panel">
        <h2 class="panel-title">Mesa local (1 solo dispositivo)</h2>
        <p class="panel-sub" style="margin-bottom:0;">
          Añade entre 2 y 6 jugadores. Al guardar cada ficha se oculta su Sueño Secreto para pasar el dispositivo al siguiente.
        </p>
      </div>
    `
    }

    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <h2 class="panel-title" style="margin:0;">Jugadores listos (${readyPlayers.length} / 6)</h2>
        ${
          allPlayers.length < 6
            ? `<button type="button" class="btn btn-sm" data-action="add-local-player">
                 ${ICON_PLUS} Añadir jugador en este dispositivo
               </button>`
            : `<span class="pill pill-ok">Mesa completa</span>`
        }
      </div>

      ${
        allPlayers.length > readyPlayers.length
          ? `<div class="notice notice-warn" style="margin:12px 0 0;">
               ${allPlayers.length - readyPlayers.length} ${allPlayers.length - readyPlayers.length === 1 ? 'jugador conectado sigue escribiendo su ficha' : 'jugadores conectados siguen escribiendo su ficha'}. Puedes esperar o eliminar duplicados con el icono de papelera.
             </div>`
          : ''
      }

      <div class="player-list">
        ${
          allPlayers.length === 0
            ? `<div class="notice" style="margin:6px 0 0;">
                 Esperando jugadores... Comparte el QR o añade entre 2 y 6 jugadores para iniciar la ceremonia.
               </div>`
            : allPlayers
                .map((p) => {
                  const isReady = p.status !== 'joining' && Boolean(p.dreamId);
                  const charObj = p.characterId
                    ? gameData!.characters.find((c) => c.id === p.characterId)
                    : undefined;
                  const thumb = charObj
                    ? `<img class="avatar-thumb" src="${getCardArtUrl(charObj.id)}" alt="${escapeHtml(charObj.name)}" />`
                    : `<span class="avatar-placeholder">${escapeHtml(p.name.slice(0, 1).toUpperCase())}</span>`;
                  return `
                    <div class="player-row">
                      <div class="player-row-left">
                        ${thumb}
                        <div class="player-row-meta">
                          <div class="player-row-name">${escapeHtml(p.name)}</div>
                          <div class="player-row-sub">
                            ${
                              isReady
                                ? `<span class="pill pill-ok">${ICON_CHECK} Listo</span>
                                   <span>${charObj ? escapeHtml(charObj.name) : 'Sin personaje'}</span>
                                   <span>${ICON_LOCK} Sueño oculto</span>`
                                : `<span class="pill pill-warn">En sala · escribiendo ficha...</span>`
                            }
                          </div>
                        </div>
                      </div>
                      <div class="player-row-actions">
                        ${
                          isReady
                            ? `<button type="button" class="icon-btn" data-action="edit-player" data-player-id="${escapeHtml(p.id)}" title="Editar ficha" aria-label="Editar">
                                 ${ICON_EDIT}
                               </button>`
                            : ''
                        }
                        <button type="button" class="icon-btn" data-action="delete-player" data-player-id="${escapeHtml(p.id)}" title="Eliminar jugador" aria-label="Eliminar">
                          ${ICON_TRASH}
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join('')
        }
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;">
        <button type="button" class="btn btn-ghost btn-sm" data-action="leave-room">Salir de la mesa</button>
        <button type="button" class="btn btn-primary" data-action="start-reveal" ${canStart ? '' : 'disabled'}>
          ${ICON_TROPHY} Iniciar ceremonia ${ICON_ARROW_RIGHT}
        </button>
      </div>
    </div>
  `;
}

function renderForm(): string {
  if (!gameData || !cardTexts) return '';
  const hasPerro = formDraft.hitoIds.includes('perro_adoptado');
  const hasPension = formDraft.hitoIds.includes('plan_pensiones');
  const sfThreshold = hasPerro ? 7 : 8;
  const perroflautaWarn =
    formDraft.characterId === 'perroflauta' &&
    (formDraft.hitoIds.includes('fondo_indexado') || formDraft.hitoIds.includes('plan_pensiones'));

  const currentReadyCount = getReadyPlayers(room).length;
  const isLikelyTwoPlayers = currentReadyCount <= 2;

  const { finalResources } = applyValidatedPensionMoves(
    formDraft.resources,
    formDraft.pensionMoves,
    hasPension,
  );
  const canAddMoreMoves = formDraft.pensionMoves.length < MAX_PENSION_MOVES;
  const normalKeys: NormalResourceKey[] = ['D', 'TL', 'SM'];

  const isNone = formDraft.pactStatus === 'none';
  const hasLvl1 = formDraft.pactStatus === 'lvl1' || formDraft.pactStatus === 'both';
  const hasLvl2 = formDraft.pactStatus === 'lvl2' || formDraft.pactStatus === 'both';

  return `
    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
        <div>
          <h2 class="panel-title" style="margin:0;">${formDraft.editingPlayerId && room?.players[formDraft.editingPlayerId]?.status === 'ready' ? 'Editar puntuación' : 'Datos de final de partida'}</h2>
          <p class="panel-sub" style="margin:2px 0 0;">Introduce tus fichas exactas al finalizar la Ronda 8 (65 años).</p>
        </div>
        ${
          role === 'host'
            ? `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-form">Cancelar</button>`
            : ''
        }
      </div>

      ${connectionWarning ? `<div class="notice notice-danger">${escapeHtml(connectionWarning)}</div>` : ''}
      ${statusError ? `<div class="notice notice-danger">${escapeHtml(statusError)}</div>` : ''}
      ${
        perroflautaWarn
          ? `<div class="notice notice-warn">
               Aviso: La Perroflauta tiene prohibido comprar Fondo indexado y Plan de pensiones privado en las reglas. Comprueba tu selección antes de guardar.
             </div>`
          : ''
      }

      <!-- 1. Nombre -->
      <div class="form-section">
        <label class="form-label" for="player-name-input">
          <span>Nombre del jugador</span>
          <span class="pill">Obligatorio</span>
        </label>
        <input
          type="text"
          id="player-name-input"
          class="text-input"
          maxlength="28"
          placeholder="Tu nombre en la mesa"
          value="${escapeHtml(formDraft.name)}"
        />
      </div>

      <!-- 2. Personaje Público (opcional) -->
      <div class="form-section">
        <div class="form-label">
          <span>Personaje Público</span>
          <span class="pill">Opcional</span>
        </div>
        <p class="form-hint">Se muestra en la ceremonia y el podio. Puedes dejarlo sin seleccionar.</p>
        <div class="char-grid">
          <button type="button" class="select-tile ${formDraft.characterId === '' ? 'selected' : ''}" data-select-char="">
            <div class="tile-art" style="display:grid;place-items:center;color:var(--text-muted);font-weight:800;font-size:12px;">Sin elegir</div>
            <div class="tile-title">Ninguno</div>
          </button>
          ${gameData.characters
            .map(
              (c) => `
              <button type="button" class="select-tile ${formDraft.characterId === c.id ? 'selected' : ''}" data-select-char="${escapeHtml(c.id)}">
                <img class="tile-art" src="${getCardArtUrl(c.id)}" alt="${escapeHtml(c.name)}" loading="lazy" />
                <div class="tile-title">${escapeHtml(c.name)}</div>
              </button>
            `,
            )
            .join('')}
        </div>
      </div>

      <!-- 3. Recursos finales -->
      <div class="form-section">
        <div class="form-label">
          <span>Recursos finales (tras la Ronda 8)</span>
          <span class="pill">Editable con teclado o botones</span>
        </div>
        <div class="resources-grid">
          ${(['D', 'TL', 'SM', 'SF'] as const)
            .map((key) => {
              const val = formDraft.resources[key];
              const isSf = key === 'SF';
              const sfStatus = isSf
                ? val < sfThreshold
                  ? `<span class="pill pill-warn">Penalización: -${sfThreshold - val} (umbral ${sfThreshold})</span>`
                  : `<span class="pill pill-ok">Sin penalización (umbral ${sfThreshold})</span>`
                : `<span class="pill">Sin límite</span>`;
              return `
                <div class="res-card" data-res="${key}">
                  <div class="res-card-head">
                    <span class="res-name">${resourceFullName(key)}</span>
                    ${sfStatus}
                  </div>
                  <div class="stepper">
                    <button type="button" class="stepper-btn" data-res-step="${key}" data-delta="-1" ${val <= 0 ? 'disabled' : ''} aria-label="Restar ${resourceFullName(key)}">
                      ${ICON_MINUS}
                    </button>
                    <input
                      type="number"
                      inputmode="numeric"
                      min="0"
                      ${isSf ? 'max="10"' : ''}
                      class="stepper-input"
                      data-res-input="${key}"
                      value="${val}"
                      aria-label="${resourceFullName(key)}"
                    />
                    <button type="button" class="stepper-btn" data-res-step="${key}" data-delta="1" ${isSf && val >= 10 ? 'disabled' : ''} aria-label="Sumar ${resourceFullName(key)}">
                      ${ICON_PLUS}
                    </button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- 4. Hitos de Vida -->
      <div class="form-section">
        <div class="form-label">
          <span>Hitos de Vida comprados</span>
          <span class="pill ${formDraft.hitoIds.length === MAX_HITOS ? 'pill-accent' : ''}">${formDraft.hitoIds.length} / ${MAX_HITOS} máximo</span>
        </div>
        <div class="hito-grid">
          ${gameData.hitos
            .map((h) => {
              const selected = formDraft.hitoIds.includes(h.id);
              const disabled = !selected && formDraft.hitoIds.length >= MAX_HITOS;
              const isHogar = h.tags.includes('hogar');
              return `
                <button type="button" class="select-tile ${selected ? 'selected' : ''}" data-toggle-hito="${escapeHtml(h.id)}" ${disabled ? 'disabled' : ''}>
                  <img class="tile-art" src="${getCardArtUrl(h.id)}" alt="${escapeHtml(h.name)}" loading="lazy" />
                  <div class="tile-title">${escapeHtml(h.name)}</div>
                  <div class="tile-meta">
                    <span class="pill">${h.pts} puntos</span>
                    ${isHogar ? `<span class="pill pill-accent">Hogar</span>` : ''}
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>

        ${
          hasPension
            ? `
          <div class="pension-box">
            <div style="font-weight:800;font-size:14px;margin-bottom:4px;">
              Reajuste de jubilación (Plan de pensiones privado)
            </div>
            <p class="form-hint" style="margin-bottom:8px;">
              Mueve hasta 2 fichas entre Dinero, Tiempo Libre y Salud Mental (nunca Salud Física).
              Resultado tras reajuste: <strong>Dinero ${finalResources.D}</strong> · <strong>Tiempo Libre ${finalResources.TL}</strong> · <strong>Salud Mental ${finalResources.SM}</strong>.
            </p>
            ${
              formDraft.pensionMoves.length > 0
                ? `<div class="pension-moves-list">
                    ${formDraft.pensionMoves
                      .map(
                        (m, idx) => `
                        <button type="button" class="btn btn-sm" data-remove-pension="${idx}" title="Quitar movimiento">
                          ${resourceFullName(m.from)} -> ${resourceFullName(m.to)} ${ICON_CLOSE}
                        </button>
                      `,
                      )
                      .join('')}
                  </div>`
                : ''
            }
            ${
              canAddMoreMoves
                ? `<div class="pension-controls">
                    <select class="select-field" id="pension-from" aria-label="Mover desde">
                      ${normalKeys
                        .map(
                          (k) =>
                            `<option value="${k}" ${formDraft.pensionFrom === k ? 'selected' : ''}>Quitar 1 ${resourceFullName(k)} (disp. ${finalResources[k]})</option>`,
                        )
                        .join('')}
                    </select>
                    <select class="select-field" id="pension-to" aria-label="Mover hacia">
                      ${normalKeys
                        .map(
                          (k) =>
                            `<option value="${k}" ${formDraft.pensionTo === k ? 'selected' : ''}>Sumar 1 ${resourceFullName(k)}</option>`,
                        )
                        .join('')}
                    </select>
                    <button type="button" class="btn btn-sm btn-primary" data-action="add-pension-move">
                      Añadir movimiento (${formDraft.pensionMoves.length}/2)
                    </button>
                  </div>`
                : `<div class="pill pill-ok">2 de 2 movimientos aplicados</div>`
            }
          </div>
        `
            : ''
        }
      </div>

      <!-- 5. Pactos activos (selección múltiple para Nivel 1 y Nivel 2) -->
      <div class="form-section">
        <div class="form-label">
          <span>Pactos activos al finalizar la partida</span>
          <span class="pill">Puedes marcar Nivel 1 y Nivel 2 a la vez</span>
        </div>
        <div class="pact-options">
          <button type="button" class="pact-option ${isNone ? 'selected' : ''}" data-toggle-pact="none" aria-pressed="${isNone}">
            <span>0 Pactos activos</span>
            ${isNone ? `<span class="pill pill-accent">${ICON_CHECK}</span>` : ''}
          </button>
          <button type="button" class="pact-option ${hasLvl1 ? 'selected' : ''}" data-toggle-pact="lvl1" aria-pressed="${hasLvl1}">
            <span>Pacto activo de Nivel 1 (incluye Pactos en solitario)</span>
            ${hasLvl1 ? `<span class="pill pill-accent">${ICON_CHECK}</span>` : ''}
          </button>
          <button type="button" class="pact-option ${hasLvl2 ? 'selected' : ''}" data-toggle-pact="lvl2" aria-pressed="${hasLvl2}">
            <span>Pacto activo de Nivel 2</span>
            ${hasLvl2 ? `<span class="pill pill-accent">${ICON_CHECK}</span>` : ''}
          </button>
        </div>
      </div>

      <!-- 6. Sueño Secreto -->
      <div class="form-section">
        <div class="form-label">
          <span>Sueño Secreto</span>
          <span class="pill pill-accent">${ICON_LOCK} Se oculta al guardar</span>
        </div>
        ${
          isLikelyTwoPlayers
            ? `<p class="form-hint">En partidas de 2 jugadores no se juegan los Sueños marcados como «3+ jugadores» (Alma Libre y Compartir es vivir).</p>`
            : ''
        }
        <div class="dream-grid">
          ${gameData.secret_dreams
            .map((d) => {
              const selected = formDraft.dreamId === d.id;
              const isThreePlus = (d.min_players ?? 2) >= 3;
              const textEntry = cardTexts?.secret_dreams?.[d.id];
              return `
                <button type="button" class="select-tile ${selected ? 'selected' : ''}" data-select-dream="${escapeHtml(d.id)}">
                  <img class="tile-art" src="${getCardArtUrl(d.id)}" alt="${escapeHtml(d.name)}" loading="lazy" />
                  <div class="tile-title">${escapeHtml(d.name)}</div>
                  ${isThreePlus ? `<div class="tile-meta"><span class="pill pill-warn">3+ jugadores</span></div>` : ''}
                  <div class="dream-tile-mech">${escapeHtml(textEntry?.mechanic ?? '')}</div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <button type="button" class="btn btn-primary btn-block" data-action="save-form" ${statusBusy ? 'disabled' : ''}>
        ${ICON_LOCK} ${statusBusy ? 'Guardando...' : 'Guardar datos en secreto'}
      </button>
    </div>
  `;
}

function renderSpoilerScreen(): string {
  return `
    <div class="panel spoiler-screen">
      <div class="spoiler-icon">${ICON_CHECK}</div>
      <h2 class="panel-title" style="margin:0;">Datos de ${escapeHtml(spoilerPlayerName)} guardados</h2>
      <p class="panel-sub" style="max-width:420px;margin:0;">
        El Sueño Secreto ya está protegido. Pasa el dispositivo al siguiente jugador o vuelve a la sala para iniciar la ceremonia.
      </p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:8px;">
        <button type="button" class="btn btn-primary" data-action="back-to-lobby">
          Volver a la sala ${ICON_ARROW_RIGHT}
        </button>
      </div>
    </div>
  `;
}

function renderGuestWait(): string {
  const me = room && myPlayerId ? room.players[myPlayerId] : undefined;
  const readyCount = getReadyPlayers(room).length;
  return `
    ${connectionWarning ? `<div class="notice notice-danger">${escapeHtml(connectionWarning)}</div>` : ''}
    <div class="panel spoiler-screen">
      <div class="spoiler-icon">${ICON_LOCK}</div>
      <h2 class="panel-title" style="margin:0;">Puntuación lista y guardada</h2>
      <p class="panel-sub" style="max-width:440px;margin:0;">
        ${me ? `Tu ficha (${escapeHtml(me.name)}) está lista en la sala ${escapeHtml(room?.code ?? '')}.` : 'Tus datos ya están guardados.'}
        Cuando el anfitrión inicie la ceremonia, esta pantalla la reproducirá sincronizada automáticamente.
      </p>
      <div class="pill pill-ok">${readyCount} ${readyCount === 1 ? 'jugador listo' : 'jugadores listos'} en sala</div>
      ${
        me && room?.phase === 'lobby'
          ? `<button type="button" class="btn btn-sm" style="margin-top:8px;" data-action="edit-my-guest">
               ${ICON_EDIT} Editar y reenviar mi puntuación
             </button>`
          : ''
      }
    </div>
  `;
}

function renderCeremonyScreen(): string {
  if (!room || !gameData) return '';
  const ready = getReadyPlayers(room);
  const ranked = scoreAndRankPlayers(gameData, ready);
  const isHost = role === 'host';

  // Paso 1: Ranking base sin Sueños Secretos (aparece de ABAJO ARRIBA: ultimo -> primero)
  if (ceremonyStage === 'base') {
    const byBase = [...ranked].sort(
      (a, b) =>
        b.baseScore - a.baseScore ||
        b.evaluation.hitosCount - a.evaluation.hitosCount ||
        a.entry.name.localeCompare(b.entry.name, 'es'),
    );
    const total = byBase.length;

    return `
      <div class="ceremony-stage">
        <div class="ceremony-head">
          <div class="pill pill-accent">Paso 1 · Clasificación provisional</div>
          <h2 class="ceremony-title">Ranking base (sin Sueños Secretos)</h2>
          <p class="ceremony-sub">Recursos + Hitos − Penalización de Salud Física antes de revelar los Sueños</p>
        </div>

        <div class="ceremony-body">
          ${connectionWarning ? `<div class="notice notice-danger" style="width:100%;max-width:560px;">${escapeHtml(connectionWarning)}</div>` : ''}
          <div class="base-rank-list">
            ${byBase
              .map((r, idx) => {
                // Ultimo (idx = total - 1) sale primero, hasta idx = 0 (1.o)
                const isShown = idx >= total - baseVisibleCount;
                return `
                  <div class="base-rank-row ${isShown ? 'visible' : ''}">
                    <div class="base-rank-left">
                      <span class="rank-pos ${idx === 0 ? 'pos-1' : ''}">${idx + 1}.º</span>
                      <span class="base-rank-name">${escapeHtml(r.entry.name)}</span>
                    </div>
                    <span class="base-rank-score" data-base-score-idx="${idx}">${r.baseScore}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="ceremony-footer">
          ${
            isHost
              ? `<button type="button" class="btn btn-primary" data-action="continue-ceremony">
                   Continuar ${ICON_ARROW_RIGHT}
                 </button>`
              : `<span class="pill">Esperando a que el anfitrión pulse Continuar...</span>`
          }
          <button type="button" class="link-skip" data-action="skip-ceremony">Saltar animaciones</button>
        </div>
      </div>
    `;
  }

  // Paso 2: Calculando resultados (avatares orbitando en círculos + mensajes con humor)
  if (ceremonyStage === 'calculating') {
    const msg = CALCULATING_MESSAGES[calcMessageIndex % CALCULATING_MESSAGES.length];
    return `
      <div class="ceremony-stage">
        <div class="ceremony-head">
          <div class="pill pill-accent">Paso 2 · Calculando resultados</div>
          <h2 class="ceremony-title">Haciendo recuento final</h2>
        </div>

        <div class="ceremony-body">
          <div class="orbit-stage">
            <div class="orbit-ring"></div>
            ${ranked
              .map((r, idx) => {
                const angle = Math.round((360 / ranked.length) * idx);
                return `
                  <div class="orbit-avatar-wrap" style="--start-angle:${angle}deg; --orbit-radius:92px;">
                    ${renderAvatarCircle(r)}
                  </div>
                `;
              })
              .join('')}
          </div>
          <div class="orbit-center-msg">${escapeHtml(msg)}</div>
        </div>

        <div class="ceremony-footer">
          <button type="button" class="link-skip" data-action="skip-ceremony">Saltar animaciones</button>
        </div>
      </div>
    `;
  }

  // Paso 3: Fuera del podio (puesto olimpico >= 4) — aparece de abajo arriba (6.o -> 5.o -> 4.o)
  if (ceremonyStage === 'out_of_podium') {
    const plan = buildOlympicCeremonyPlan(ranked);
    const groups = plan.outOfPodiumGroups;
    const totalOut = groups.length;
    return `
      <div class="ceremony-stage">
        <div class="ceremony-head">
          <div class="pill pill-accent">Paso 3 · Fuera del podio</div>
          <h2 class="ceremony-title">Se quedan a las puertas</h2>
          <p class="ceremony-sub">Así terminan los puestos fuera del podio tras aplicar los Sueños Secretos</p>
        </div>

        <div class="ceremony-body">
          <div class="out-podium-list">
            ${groups
              .map((grp, idx) => {
                const isShown = idx >= totalOut - outVisibleCount;
                const firstP = grp.players[0];
                if (!grp.isTie) {
                  return `
                    <div class="out-podium-card ${isShown ? 'visible' : ''}">
                      <div class="player-row-left">
                        <span class="rank-pos">${grp.rank}.º</span>
                        ${
                          getPortraitUrl(firstP)
                            ? `<img class="avatar-thumb" src="${getPortraitUrl(firstP)!}" alt="${escapeHtml(firstP.entry.name)}" />`
                            : `<span class="avatar-placeholder">${escapeHtml(firstP.entry.name.slice(0, 1).toUpperCase())}</span>`
                        }
                        <div class="player-row-meta">
                          <div class="player-row-name">${escapeHtml(firstP.entry.name)}</div>
                          <div class="player-row-sub">
                            ${firstP.characterName ? `<span>${escapeHtml(firstP.characterName)}</span>` : ''}
                            <span class="pill pill-accent">${escapeHtml(firstP.dreamName)}</span>
                          </div>
                        </div>
                      </div>
                      <div class="base-rank-score ${isShown ? 'score-pop' : ''}">${firstP.evaluation.totalScore}</div>
                    </div>
                  `;
                }

                // Grupo empatado absoluto fuera del podio (ej. "4.o · Empate")
                return `
                  <div class="out-podium-card ${isShown ? 'visible' : ''}" style="flex-direction:column;align-items:stretch;gap:4px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                      <div style="display:flex;align-items:center;gap:8px;">
                        <span class="rank-pos">${grp.rank}.º</span>
                        <span class="pill pill-warn">${grp.rank}.º · Empate (${grp.players.length})</span>
                      </div>
                      <div class="base-rank-score ${isShown ? 'score-pop' : ''}">${firstP.evaluation.totalScore}</div>
                    </div>
                    <div class="out-tie-members">
                      ${grp.players
                        .map(
                          (p) => `
                          <span class="out-tie-chip">
                            ${
                              getPortraitUrl(p)
                                ? `<img src="${getPortraitUrl(p)!}" alt="${escapeHtml(p.entry.name)}" />`
                                : `<span class="mini-init">${escapeHtml(p.entry.name.slice(0, 1).toUpperCase())}</span>`
                            }
                            <span>${escapeHtml(p.entry.name)}</span>
                            <span style="color:var(--text-muted);font-weight:600;">· ${escapeHtml(p.dreamName)}</span>
                          </span>
                        `,
                        )
                        .join('')}
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="ceremony-footer">
          <button type="button" class="link-skip" data-action="skip-ceremony">Saltar animaciones</button>
        </div>
      </div>
    `;
  }

  // Pasos 4 y 5: Podio olimpico de gala 3D (con soporte de grupos empatados y saltos olimpicos)
  const plan = buildOlympicCeremonyPlan(ranked);
  const firstGroup = plan.first;
  const secondGroup = plan.second;
  const thirdGroup = plan.third;
  const firstLead = firstGroup[0];
  const secondLead = secondGroup[0];
  const thirdLead = thirdGroup[0];
  const podiumPlayers = [...firstGroup, ...secondGroup, ...thirdGroup];

  const show3 = plan.showThirdPedestal && ceremonyStage !== 'podium_3_orbit';
  const showDuelScores =
    ceremonyStage === 'duel_scores' || ceremonyStage === 'duel_spin' || ceremonyStage === 'done';
  const isSpinning = ceremonyStage === 'duel_spin';
  const isDone = ceremonyStage === 'done';

  const sharedWin = plan.hasSharedVictory;
  const margin =
    firstLead && secondLead ? firstLead.evaluation.totalScore - secondLead.evaluation.totalScore : 0;
  const byMinimalMargin =
    isDone && !sharedWin && !firstLead?.tieBreakReason && margin >= 1 && margin <= 2;

  let headPill = 'Podio final';
  let headTitle = 'Perfect Life';
  let noteLine = '';

  if (ceremonyStage === 'podium_3_orbit') {
    headPill = 'Paso 4 · Tercer puesto';
    headTitle = '¿Quién sube al tercer escalón?';
  } else if (ceremonyStage === 'podium_3_reveal' && thirdLead) {
    headPill = thirdGroup.length > 1 ? 'Paso 4 · 3.º puesto (Empate)' : 'Paso 4 · Tercer puesto';
    headTitle =
      thirdGroup.length > 1
        ? `3.º puesto compartido: ${thirdGroup.map((p) => p.entry.name).join(' y ')}`
        : `3.º puesto: ${thirdLead.entry.name}`;
    noteLine =
      thirdGroup.length > 1
        ? `Empate absoluto por el bronce con ${thirdLead.evaluation.totalScore} puntos.`
        : `Enhorabuena, ${thirdLead.entry.name}: bronce merecido con ${thirdLead.dreamName}.`;
  } else if (ceremonyStage === 'duel_scores') {
    headPill = sharedWin ? 'Paso 5 · Desenlace final' : 'Paso 5 · Duelo final';
    headTitle = sharedWin ? 'Puntuación máxima alcanzada' : 'Dos puntuaciones, un campeón';
    noteLine = sharedWin
      ? 'Preparando la revelación de la cima del podio...'
      : 'Preparando el desenlace entre el 1.º y el 2.º puesto...';
  } else if (ceremonyStage === 'duel_spin') {
    headPill = 'Paso 5 · Duelo final';
    headTitle = '¿Quién se lleva la vida perfecta?';
  } else if (isDone && firstLead) {
    headPill = 'Resultado final';
    headTitle = sharedWin
      ? `Victoria compartida: ${firstGroup.map((w) => w.entry.name).join(' y ')}`
      : `Victoria para ${firstLead.entry.name}`;
    if (sharedWin) {
      noteLine = 'Empate absoluto en puntos y en los 3 criterios de desempate.';
    } else if (firstLead.tieBreakReason) {
      noteLine = firstLead.tieBreakReason;
    } else if (firstLead.evaluation.objectiveMet) {
      noteLine = `Cumplió ${firstLead.dreamName} (+${firstLead.evaluation.objectiveBonusPoints} puntos).`;
    }
  }

  const renderSinglePortrait = (target: PlayerScoredResult) => {
    const url = getPortraitUrl(target);
    if (url) return `<img src="${url}" alt="${escapeHtml(target.entry.name)}" />`;
    return `<span class="slot-placeholder">${escapeHtml(target.entry.name.slice(0, 1).toUpperCase())}</span>`;
  };

  const renderGroupMiniGrid = (group: PlayerScoredResult[], spinningCls = '') => {
    const shown = group.slice(0, 4);
    return `
      <div class="tie-avatar-grid ${spinningCls}">
        ${shown
          .map((p) => {
            const url = getPortraitUrl(p);
            return url
              ? `<img class="tie-avatar-mini" src="${url}" alt="${escapeHtml(p.entry.name)}" />`
              : `<span class="tie-avatar-mini">${escapeHtml(p.entry.name.slice(0, 1).toUpperCase())}</span>`;
          })
          .join('')}
      </div>
    `;
  };

  const renderDuelCol = (place: 1 | 2, group: PlayerScoredResult[], slotIdx: number) => {
    const lead = group[0];
    if (!lead) return '';
    const hidden = !showDuelScores;
    const isGroupTie = group.length > 1;
    const pulseClass = isSpinning && slotTickCount > 0 ? 'tick-pulse' : '';

    // En Paso 5 tragaperras:
    // - Si hay victoria compartida en 1.o: cicla entre los co-campeones
    // - Si 1.o solo vs 2.o (individual o grupo empatado): alterna entre 1.o y el bloque de 2.o
    const showingFirstBlock = sharedWin ? true : slotIdx % 2 === 0;
    const spinCoChamp = sharedWin ? firstGroup[slotIdx % firstGroup.length] : firstLead;

    let mediaHtml = '';
    let nameHtml = '???';
    let dreamHtml = 'Sueño Secreto';

    if (ceremonyStage === 'duel_scores') {
      mediaHtml = `<div class="slot-window"><span class="slot-placeholder">?</span></div>`;
    } else if (isSpinning) {
      if (sharedWin) {
        mediaHtml = `<div class="slot-window spinning ${pulseClass}">${renderSinglePortrait(spinCoChamp)}</div>`;
        nameHtml = escapeHtml(spinCoChamp.entry.name);
      } else if (showingFirstBlock) {
        mediaHtml = `<div class="slot-window spinning ${pulseClass}">${renderSinglePortrait(firstLead)}</div>`;
        nameHtml = escapeHtml(firstLead.entry.name);
      } else if (secondGroup.length > 1) {
        mediaHtml = renderGroupMiniGrid(secondGroup, `spinning ${pulseClass}`);
        nameHtml = `Empate (${secondGroup.length})`;
      } else if (secondLead) {
        mediaHtml = `<div class="slot-window spinning ${pulseClass}">${renderSinglePortrait(secondLead)}</div>`;
        nameHtml = escapeHtml(secondLead.entry.name);
      }
    } else if (isDone) {
      mediaHtml = isGroupTie
        ? renderGroupMiniGrid(group)
        : `<div class="slot-window">${renderSinglePortrait(lead)}</div>`;
      nameHtml = isGroupTie
        ? escapeHtml(group.map((p) => p.entry.name).join(' · '))
        : escapeHtml(lead.entry.name);
      dreamHtml = isGroupTie
        ? 'Empate absoluto'
        : escapeHtml(lead.dreamName);
    }

    const awardHeader =
      isDone && place === 1
        ? `<div class="cpod-award-badge">
             <span class="trophy-shimmer">${ICON_TROPHY_GOLD}</span>
             <span class="champion-pill">${sharedWin ? 'CAMPEONES · Victoria compartida' : 'CAMPEÓN'}</span>
           </div>`
        : isDone && place === 2
          ? `<div class="cpod-award-badge">
               ${ICON_MEDAL_SILVER}
               ${isGroupTie ? `<span class="pill pill-warn">Empate</span>` : ''}
             </div>`
          : '';

    return `
      <div class="cpod-col place-${place} ${hidden ? 'hidden-slot' : ''}">
        <div class="cpod-card ${isDone ? 'revealed' : ''}">
          ${
            hidden
              ? `<div class="slot-window"><span class="slot-placeholder">?</span></div>
                 <div class="cpod-name">Finalista</div>`
              : `
                ${awardHeader}
                ${mediaHtml}
                <div class="cpod-score ${ceremonyStage === 'duel_scores' || isDone ? 'score-pop' : ''}" data-duel-score="${place}">${lead.evaluation.totalScore}</div>
                <div class="${isGroupTie && isDone ? 'tie-names-compact' : 'cpod-name'}">${nameHtml}</div>
                <div class="cpod-dream">${dreamHtml}</div>
              `
          }
        </div>
        <div class="cpod-pedestal"><span class="cpod-pedestal-num">${place}</span></div>
      </div>
    `;
  };

  const renderThirdCol = () => {
    if (!plan.showThirdPedestal || !thirdLead) return '';
    const isTie3 = thirdGroup.length > 1;
    return `
      <div class="cpod-col place-3 ${show3 ? '' : 'hidden-slot'}">
        <div class="cpod-card ${show3 ? 'revealed' : ''}">
          ${
            show3
              ? `
                <div class="cpod-award-badge">
                  ${ICON_MEDAL_BRONZE}
                  ${isTie3 ? `<span class="pill pill-warn">Empate</span>` : ''}
                </div>
                ${isTie3 ? renderGroupMiniGrid(thirdGroup) : `<div class="slot-window">${renderSinglePortrait(thirdLead)}</div>`}
                <div class="cpod-score score-pop">${thirdLead.evaluation.totalScore}</div>
                <div class="${isTie3 ? 'tie-names-compact' : 'cpod-name'}">${escapeHtml(isTie3 ? thirdGroup.map((p) => p.entry.name).join(' · ') : thirdLead.entry.name)}</div>
                <div class="cpod-dream">${isTie3 ? 'Empate absoluto' : escapeHtml(thirdLead.dreamName)}</div>
              `
              : `<div class="slot-window"><span class="slot-placeholder">?</span></div>
                 <div class="cpod-name">3.º puesto</div>`
          }
        </div>
        <div class="cpod-pedestal"><span class="cpod-pedestal-num">3</span></div>
      </div>
    `;
  };

  const visiblePedestals =
    1 + (plan.showSecondPedestal ? 1 : 0) + (plan.showThirdPedestal ? 1 : 0);
  const podiumGridClass =
    visiblePedestals === 1
      ? 'one-pedestal'
      : visiblePedestals === 2
        ? 'two-players'
        : '';

  return `
    <div class="ceremony-stage">
      <div class="ceremony-head">
        <div style="display:flex;justify-content:center;gap:6px;flex-wrap:wrap;">
          <span class="pill pill-accent">${escapeHtml(headPill)}</span>
          ${byMinimalMargin ? `<span class="pill pill-warn">Por la mínima</span>` : ''}
        </div>
        <h2 class="ceremony-title">${escapeHtml(headTitle)}</h2>
      </div>

      <div class="ceremony-body">
        <div class="ceremony-podium-wrap">
          <div class="podium-spotlights ${isDone ? 'active' : ''}"></div>

          ${
            ceremonyStage === 'podium_3_orbit'
              ? `
            <div class="podium-orbit-overlay">
              <div class="orbit-stage" style="width:220px;height:220px;">
                <div class="orbit-ring"></div>
                ${podiumPlayers
                  .map((r, idx) => {
                    const angle = Math.round((360 / podiumPlayers.length) * idx);
                    return `
                      <div class="orbit-avatar-wrap" style="--start-angle:${angle}deg; --orbit-radius:74px;">
                        ${renderAvatarCircle(r)}
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <div class="ceremony-podium ${podiumGridClass}">
            ${plan.showSecondPedestal ? renderDuelCol(2, secondGroup, slotIndex2) : ''}
            ${renderDuelCol(1, firstGroup, slotIndex1)}
            ${renderThirdCol()}
          </div>
          <div class="podium-platform-base" aria-hidden="true"></div>

          <div class="ceremony-banner-note">${escapeHtml(noteLine)}</div>
        </div>
      </div>

      <div class="ceremony-footer">
        ${
          isDone
            ? `
          <div class="ceremony-footer-row">
            <button type="button" class="btn btn-sm btn-primary" data-action="open-breakdown-all">
              ${ICON_INFO} Ver desglose completo
            </button>
            <button type="button" class="btn btn-sm" data-action="replay-ceremony">
              ${ICON_REPEAT} Repetir ceremonia
            </button>
            <button type="button" class="btn btn-sm" data-action="copy-summary">
              ${ICON_COPY} Copiar resumen
            </button>
            <button type="button" class="btn btn-sm btn-ghost" data-action="new-game-choose">
              Nueva partida
            </button>
          </div>
        `
            : `<button type="button" class="link-skip" data-action="skip-ceremony">Saltar animaciones</button>`
        }
      </div>
    </div>
  `;
}

function renderBreakdownModal(): string {
  if (!breakdownModalPlayerId || !room || !gameData) return '';
  const ready = getReadyPlayers(room);
  const ranked = scoreAndRankPlayers(gameData, ready);
  const selected = ranked.find((x) => x.entry.id === breakdownModalPlayerId) ?? ranked[0];
  if (!selected) return '';

  const matrix = buildBreakdownMatrix(ranked);
  const rowIcons: Record<string, string> = {
    base: ICON_ROW_BASE,
    dream: ICON_ROW_DREAM,
    hitos: ICON_ROW_HITOS,
    bonus: ICON_ROW_BONUS,
    sf: ICON_ROW_SF,
    total: ICON_ROW_TOTAL,
  };

  const hitoNames = toSafeArray<string>(selected.entry.hitoIds)
    .map((id) => gameData!.hitos.find((h) => h.id === id)?.name ?? id)
    .filter(Boolean);

  const safeMoves = toSafeArray<PensionMove>(selected.entry.pensionMoves);
  const pensionNote =
    safeMoves.length > 0
      ? `Plan pensiones: ${safeMoves.map((m) => `${resourceFullName(m.from)} -> ${resourceFullName(m.to)}`).join(', ')}`
      : '';

  return `
    <div class="modal-backdrop" data-close-modal="1">
      <div class="modal-box matrix-modal" role="dialog" aria-modal="true" aria-label="Desglose comparativo completo">
        <div class="modal-head">
          <div>
            <h3 class="panel-title" style="margin:0;font-size:17px;">Desglose comparativo</h3>
            <div style="font-size:11.5px;color:var(--text-muted);">Toca cualquier jugador para ver sus detalles abajo</div>
          </div>
          <button type="button" class="icon-btn" data-close-modal="1" aria-label="Cerrar">${ICON_CLOSE}</button>
        </div>

        <div class="matrix-table-wrap">
          <table class="matrix-table">
            <thead>
              <tr>
                <th></th>
                ${ranked
                  .map((p) => {
                    const isSel = p.entry.id === selected.entry.id;
                    const url = getPortraitUrl(p);
                    return `
                      <th>
                        <button type="button" class="matrix-col-btn ${isSel ? 'selected' : ''}" data-select-breakdown="${escapeHtml(p.entry.id)}">
                          ${
                            url
                              ? `<img class="matrix-col-avatar" src="${url}" alt="${escapeHtml(p.entry.name)}" />`
                              : `<span class="matrix-col-avatar">${escapeHtml(p.entry.name.slice(0, 1).toUpperCase())}</span>`
                          }
                          <span class="matrix-col-name">${escapeHtml(p.entry.name)}</span>
                          <span class="matrix-col-rank">${p.rank}.º</span>
                        </button>
                      </th>
                    `;
                  })
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${matrix
                .map(
                  (row) => `
                  <tr class="${row.key === 'total' ? 'matrix-row-total' : ''}">
                    <td>
                      <span class="matrix-row-label">${rowIcons[row.key] ?? ''} ${escapeHtml(row.label)}</span>
                    </td>
                    ${row.values
                      .map((cell) => {
                        const isSel = cell.playerId === selected.entry.id;
                        return `
                          <td class="matrix-cell ${isSel ? 'col-selected' : ''} ${cell.isLeader ? 'leader' : ''}" data-select-breakdown="${escapeHtml(cell.playerId)}">
                            ${escapeHtml(cell.display)}
                          </td>
                        `;
                      })
                      .join('')}
                  </tr>
                `,
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <div class="matrix-detail-footer">
          <div class="matrix-detail-top">
            <div>
              <strong>${selected.rank}.º · ${escapeHtml(selected.entry.name)}</strong>
              ${selected.characterName ? `<span style="color:var(--text-muted);"> (${escapeHtml(selected.characterName)})</span>` : ''}
            </div>
            <span class="pill pill-accent">${escapeHtml(selected.dreamName)}</span>
          </div>
          <div class="matrix-detail-hitos">
            Hitos (${hitoNames.length}): ${hitoNames.length > 0 ? escapeHtml(hitoNames.join(', ')) : 'Ninguno'}${pensionNote ? ` · ${escapeHtml(pensionNote)}` : ''}
          </div>
          ${
            selected.tieBreakReason
              ? `<div><span class="pill pill-warn">${escapeHtml(selected.tieBreakReason)}</span></div>`
              : `<div style="color:var(--text-muted);">Recursos finales: Dinero ${selected.finalResources.D} · Tiempo Libre ${selected.finalResources.TL} · Salud Mental ${selected.finalResources.SM} · Salud Física ${selected.finalResources.SF}</div>`
          }
        </div>
      </div>
    </div>
  `;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  if (!gameData || !cardTexts) {
    root.innerHTML = `
      <div class="score-shell">
        ${renderHeader()}
        <main class="score-main">
          <div class="panel" style="text-align:center;padding:36px 20px;">
            Cargando datos de Perfect Life...
          </div>
        </main>
      </div>
    `;
    return;
  }

  let bodyHtml = '';
  if (view === 'home') bodyHtml = renderHome();
  else if (view === 'lobby') bodyHtml = renderLobby();
  else if (view === 'form') bodyHtml = renderForm();
  else if (view === 'spoiler') bodyHtml = renderSpoilerScreen();
  else if (view === 'guest_wait') bodyHtml = renderGuestWait();
  else if (view === 'reveal') bodyHtml = renderCeremonyScreen();

  const isCeremony = view === 'reveal';

  root.innerHTML = `
    <div class="score-shell ${isCeremony ? 'ceremony-mode' : ''}">
      ${renderHeader()}
      <main class="score-main">
        ${bodyHtml}
      </main>
      ${renderBreakdownModal()}
    </div>
  `;

  bindEvents(root);
}

function bindEvents(root: HTMLElement): void {
  root.querySelector('[data-action="toggle-theme"]')?.addEventListener('click', () => {
    setTheme(getTheme() === 'light' ? 'dark' : 'light');
    render();
  });

  root.querySelector('[data-action="toggle-sound"]')?.addEventListener('click', () => {
    const enabled = sound.toggle();
    showToast(enabled ? 'Sonido activado' : 'Sonido silenciado');
    render();
  });

  root.querySelector('[data-action="go-home"]')?.addEventListener('click', () => {
    if (view === 'home') return;
    if (room && view !== 'lobby' && role === 'host') {
      clearCeremonyTimers();
      view = 'lobby';
      render();
      return;
    }
    void handleNewGame(false);
  });

  // Home
  root.querySelector('[data-action="create-room"]')?.addEventListener('click', () => {
    void handleCreateOnlineRoom();
  });
  root.querySelector('[data-action="start-local"]')?.addEventListener('click', () => {
    handleStartLocalMode();
  });
  const joinInput = root.querySelector<HTMLInputElement>('#join-code-input');
  joinInput?.addEventListener('input', () => {
    joinCodeInput = normalizeRoomCode(joinInput.value);
    joinInput.value = joinCodeInput;
  });
  joinInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void handleJoinOnlineRoom(joinCodeInput);
  });
  root.querySelector('[data-action="join-room"]')?.addEventListener('click', () => {
    void handleJoinOnlineRoom(joinCodeInput);
  });

  // Lobby
  root.querySelector('[data-action="copy-link"]')?.addEventListener('click', () => {
    if (!room) return;
    const url = `${getBasePageUrl()}?sala=${encodeURIComponent(room.code)}`;
    void navigator.clipboard?.writeText(url).then(() => showToast('Enlace de la sala copiado'));
  });
  root.querySelector('[data-action="add-local-player"]')?.addEventListener('click', () => {
    openFormForNewLocalPlayer();
  });
  root.querySelector('[data-action="leave-room"]')?.addEventListener('click', () => {
    void handleNewGame(false);
  });
  root.querySelector('[data-action="start-reveal"]')?.addEventListener('click', () => {
    void handleStartCeremony();
  });
  root.querySelectorAll<HTMLElement>('[data-action="edit-player"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.playerId;
      if (id && room?.players[id]) openFormForEdit(room.players[id]);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-action="delete-player"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.playerId;
      if (id) void handleDeletePlayer(id);
    });
  });

  // Form
  root.querySelector('[data-action="cancel-form"]')?.addEventListener('click', () => {
    statusError = null;
    view = 'lobby';
    render();
  });
  const nameInput = root.querySelector<HTMLInputElement>('#player-name-input');
  nameInput?.addEventListener('input', () => {
    formDraft.name = nameInput.value;
  });

  root.querySelectorAll<HTMLElement>('[data-select-char]').forEach((btn) => {
    btn.addEventListener('click', () => {
      formDraft.characterId = btn.dataset.selectChar ?? '';
      render();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-res-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.resStep as keyof Resources;
      const delta = Number(btn.dataset.delta ?? 0);
      const next = formDraft.resources[key] + delta;
      formDraft.resources[key] =
        key === 'SF' ? Math.max(0, Math.min(10, next)) : Math.max(0, next);
      revalidateDraftPension();
      render();
    });
  });

  root.querySelectorAll<HTMLInputElement>('[data-res-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const key = inp.dataset.resInput as keyof Resources;
      const parsed = Number.parseInt(inp.value, 10);
      const safe = Number.isFinite(parsed) ? parsed : 0;
      formDraft.resources[key] =
        key === 'SF' ? Math.max(0, Math.min(10, safe)) : Math.max(0, safe);
      revalidateDraftPension();
      render();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-toggle-hito]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.toggleHito!;
      if (formDraft.hitoIds.includes(id)) {
        formDraft.hitoIds = formDraft.hitoIds.filter((x) => x !== id);
      } else if (formDraft.hitoIds.length < MAX_HITOS) {
        formDraft.hitoIds = [...formDraft.hitoIds, id];
      }
      revalidateDraftPension();
      render();
    });
  });

  const penFrom = root.querySelector<HTMLSelectElement>('#pension-from');
  const penTo = root.querySelector<HTMLSelectElement>('#pension-to');
  penFrom?.addEventListener('change', () => {
    formDraft.pensionFrom = penFrom.value as NormalResourceKey;
  });
  penTo?.addEventListener('change', () => {
    formDraft.pensionTo = penTo.value as NormalResourceKey;
  });
  root.querySelector('[data-action="add-pension-move"]')?.addEventListener('click', () => {
    if (formDraft.pensionFrom === formDraft.pensionTo) {
      showToast('Elige dos recursos distintos');
      return;
    }
    const nextMoves: PensionMove[] = [
      ...formDraft.pensionMoves,
      { from: formDraft.pensionFrom, to: formDraft.pensionTo },
    ];
    const { validMoves } = applyValidatedPensionMoves(formDraft.resources, nextMoves, true);
    if (validMoves.length === formDraft.pensionMoves.length) {
      showToast(`No tienes fichas suficientes de ${resourceFullName(formDraft.pensionFrom)}`);
      return;
    }
    formDraft.pensionMoves = validMoves;
    render();
  });
  root.querySelectorAll<HTMLElement>('[data-remove-pension]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removePension ?? -1);
      if (idx >= 0) {
        formDraft.pensionMoves = formDraft.pensionMoves.filter((_, i) => i !== idx);
        revalidateDraftPension();
        render();
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-toggle-pact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const opt = btn.dataset.togglePact as 'none' | 'lvl1' | 'lvl2';
      togglePactOption(opt);
      render();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-select-dream]').forEach((btn) => {
    btn.addEventListener('click', () => {
      formDraft.dreamId = btn.dataset.selectDream ?? '';
      render();
    });
  });

  root.querySelector('[data-action="save-form"]')?.addEventListener('click', () => {
    void handleSaveForm();
  });

  // Spoiler & Guest Wait
  root.querySelector('[data-action="back-to-lobby"]')?.addEventListener('click', () => {
    view = 'lobby';
    render();
  });
  root.querySelector('[data-action="edit-my-guest"]')?.addEventListener('click', () => {
    if (room && myPlayerId && room.players[myPlayerId]) {
      openFormForEdit(room.players[myPlayerId]);
    }
  });

  // Ceremony
  root.querySelector('[data-action="continue-ceremony"]')?.addEventListener('click', () => {
    void handleContinueFromBase();
  });
  root.querySelector('[data-action="skip-ceremony"]')?.addEventListener('click', () => {
    void handleSkipCeremony();
  });
  root.querySelector('[data-action="replay-ceremony"]')?.addEventListener('click', () => {
    void handleReplayCeremony();
  });
  root.querySelector('[data-action="open-breakdown-all"]')?.addEventListener('click', () => {
    if (!room || !gameData) return;
    const ranked = scoreAndRankPlayers(gameData, getReadyPlayers(room));
    if (ranked[0]) {
      breakdownModalPlayerId = ranked[0].entry.id;
      render();
    }
  });
  root.querySelectorAll<HTMLElement>('[data-select-breakdown]').forEach((btn) => {
    btn.addEventListener('click', () => {
      breakdownModalPlayerId = btn.dataset.selectBreakdown ?? null;
      render();
    });
  });
  root.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target === el || el.tagName === 'BUTTON') {
        breakdownModalPlayerId = null;
        render();
      }
    });
  });
  root.querySelector('[data-action="copy-summary"]')?.addEventListener('click', () => {
    if (!room || !gameData) return;
    const ranked = scoreAndRankPlayers(gameData, getReadyPlayers(room));
    const awards = computeFinalAwards(ranked);
    const text = formatSummaryText(ranked, awards);
    void navigator.clipboard?.writeText(text).then(() => showToast('Resumen copiado al portapapeles'));
  });
  root.querySelector('[data-action="new-game-choose"]')?.addEventListener('click', () => {
    void handleNewGame(role === 'host');
  });
}

async function bootstrap(): Promise<void> {
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }
  } catch {
    // ignore
  }

  render();

  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  const [dataRes, textsRes] = await Promise.all([
    fetch(`${prefix}perfect_life_v1.3.3.json`),
    fetch(`${prefix}card_texts_v1.3.3.json`),
  ]);
  gameData = (await dataRes.json()) as GameData;
  cardTexts = (await textsRes.json()) as CardTextsData;

  preloadArtAssets(gameData);

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityResume);
  }

  // Comprobar si llega con ?sala=XXXX desde QR o recarga F5
  const params = new URLSearchParams(window.location.search);
  const urlSala = params.get('sala');
  if (urlSala) {
    joinCodeInput = normalizeRoomCode(urlSala);
    const activePrev = loadActiveSession();
    if (activePrev && activePrev.roomCode !== joinCodeInput) {
      clearRoomSession();
    }
    const storedForRoom = loadRoomSession(joinCodeInput);
    if (storedForRoom && storedForRoom.mode === 'online') {
      myPlayerId = storedForRoom.myPlayerId;
    }
    await handleJoinOnlineRoom(joinCodeInput);
    return;
  }

  // Recuperar sesión activa previa de localStorage si existía
  const stored = loadActiveSession();
  if (stored) {
    if (stored.mode === 'local' && stored.localRoom) {
      sessionMode = 'local';
      role = 'host';
      room = stored.localRoom;
      if (room.phase === 'lobby') {
        view = 'lobby';
        render();
      } else {
        syncCeremonyStateFromRoom(room);
      }
      return;
    }
    if (stored.mode === 'online' && stored.roomCode && store.isOnlineAvailable()) {
      try {
        const fetched = await store.fetchOnlineRoom(stored.roomCode);
        if (fetched) {
          sessionMode = 'online';
          role = stored.role;
          myPlayerId = stored.myPlayerId;
          room = fetched;
          syncUrlRoomCode(fetched.code);
          startOnlineSubscription(fetched.code);
          if (fetched.phase !== 'lobby') {
            syncCeremonyStateFromRoom(fetched);
          } else if (role === 'guest') {
            const me = myPlayerId ? fetched.players[myPlayerId] : undefined;
            view = me && me.status !== 'joining' ? 'guest_wait' : 'form';
            render();
          } else {
            view = 'lobby';
            render();
          }
          return;
        }
      } catch {
        statusError =
          'No se pudo reconectar con tu sala anterior en Firebase. Puedes volver a entrar con el código o crear una sala nueva.';
      }
    }
  }

  render();
}

void bootstrap();
