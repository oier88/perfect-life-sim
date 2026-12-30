import '../styles/tokens.css';
import './styles.css';

import confetti from 'canvas-confetti';
import qrcode from 'qrcode-generator';
import type { GameData, NormalResourceKey, Resources } from '../engine/types';
import type { CardTextsData } from '../engine/interactive/types';
import { getCardArtUrl } from '../ui/art';
import {
  applyValidatedPensionMoves,
  computeBaseRevealOrder,
  computeFinalAwards,
  formatNumberEs,
  formatSummaryText,
  MAX_HITOS,
  MAX_PENSION_MOVES,
  resourceFullName,
  scoreAndRankPlayers,
  scoreSingleEntry,
} from './calc';
import {
  createEmptyRoom,
  generatePlayerId,
  generateUnambiguousCode,
  loadStoredSession,
  normalizeRoomCode,
  RoomStore,
  saveStoredSession,
} from './roomStore';
import { sound } from './sound';
import {
  ICON_ARROW_RIGHT,
  ICON_CHECK,
  ICON_CLOSE,
  ICON_COPY,
  ICON_EDIT,
  ICON_INFO,
  ICON_LOCK,
  ICON_MINUS,
  ICON_MOON,
  ICON_PLUS,
  ICON_QR,
  ICON_SUN,
  ICON_TRASH,
  ICON_TROPHY,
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
const store = new RoomStore();

let gameData: GameData | null = null;
let cardTexts: CardTextsData | null = null;

let view: ViewMode = 'home';
let sessionMode: 'online' | 'local' = 'local';
let role: 'host' | 'guest' = 'host';
let room: RoomDocument | null = null;
let myPlayerId: string | undefined;
let joinCodeInput = '';
let statusError: string | null = null;
let statusBusy = false;
let spoilerPlayerName = '';
let breakdownModalPlayerId: string | null = null;
let formDraft: FormDraft = createBlankDraft('local');
let unsubscribeOnline: (() => void) | null = null;
let toastTimer: number | null = null;
let lastAnimatedRevealStep = -1;
let lastAnimatedPodiumStep = -1;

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

function preloadSecretDreamArt(data: GameData): void {
  for (const dream of data.secret_dreams) {
    const img = new Image();
    img.decoding = 'async';
    img.src = getCardArtUrl(dream.id);
  }
}

function getRoomPlayersList(r: RoomDocument | null): PlayerEntryInput[] {
  if (!r) return [];
  return Object.values(r.players).sort((a, b) => a.submittedAt - b.submittedAt);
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

function startOnlineSubscription(code: string): void {
  if (unsubscribeOnline) {
    unsubscribeOnline();
    unsubscribeOnline = null;
  }
  unsubscribeOnline = store.subscribeOnlineRoom(code, (updated) => {
    const prevPhase = room?.phase;
    const prevRevealStep = room?.revealStep ?? 0;
    const prevPodiumStep = room?.podiumStep ?? 0;
    room = updated;
    persistSession();

    if (updated.phase !== 'lobby') {
      view = 'reveal';
      if (updated.phase === 'revealing' && updated.revealStep !== prevRevealStep) {
        renderWithRevealEffects(prevPhase !== 'revealing' || updated.revealStep > prevRevealStep);
        return;
      }
      if (updated.phase === 'podium' && updated.podiumStep !== prevPodiumStep) {
        renderWithPodiumEffects();
        return;
      }
    } else if (role === 'guest' && view === 'reveal') {
      view = myPlayerId && updated.players[myPlayerId] ? 'guest_wait' : 'form';
    }
    render();
  });
}

async function handleCreateOnlineRoom(): Promise<void> {
  statusError = null;
  if (!store.isOnlineAvailable()) {
    handleStartLocalMode();
    return;
  }
  statusBusy = true;
  render();
  try {
    const created = await store.createOnlineRoom();
    sessionMode = 'online';
    role = 'host';
    room = created;
    myPlayerId = undefined;
    view = 'lobby';
    persistSession();
    startOnlineSubscription(created.code);
  } catch (err) {
    statusError =
      err instanceof Error
        ? `${err.message}. Puedes usar el modo 1 solo dispositivo sin conexión.`
        : 'No se pudo crear la sala online.';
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
  sessionMode = 'local';
  role = 'host';
  room = createEmptyRoom(generateUnambiguousCode(4));
  myPlayerId = undefined;
  statusError = null;
  view = 'lobby';
  persistSession();
  render();
}

async function handleJoinOnlineRoom(rawCode: string): Promise<void> {
  const code = normalizeRoomCode(rawCode);
  statusError = null;
  if (code.length !== 4) {
    statusError = 'Introduce un código de sala de 4 caracteres.';
    render();
    return;
  }
  if (!store.isOnlineAvailable()) {
    statusError =
      'Las salas online aún no están configuradas en este despliegue. Usa el modo 1 solo dispositivo.';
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
    sessionMode = 'online';
    role = 'guest';
    room = found;
    myPlayerId = myPlayerId && found.players[myPlayerId] ? myPlayerId : generatePlayerId();
    if (found.phase !== 'lobby') {
      view = 'reveal';
    } else if (found.players[myPlayerId]) {
      view = 'guest_wait';
    } else {
      formDraft = createBlankDraft('remote');
      formDraft.editingPlayerId = myPlayerId;
      view = 'form';
    }
    persistSession();
    startOnlineSubscription(found.code);
  } catch (err) {
    statusError = err instanceof Error ? err.message : 'Error al conectar con la sala.';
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
    name: player.name,
    characterId: player.characterId ?? '',
    resources: { ...player.resources },
    hitoIds: [...player.hitoIds],
    pensionMoves: player.pensionMoves.map((m) => ({ ...m })),
    pactStatus: player.pactStatus,
    dreamId: player.dreamId,
    pensionFrom: 'D',
    pensionTo: 'TL',
  };
  view = 'form';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function handleSaveForm(): Promise<void> {
  if (!room || !gameData) return;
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
  };

  statusError = null;
  if (sessionMode === 'online') {
    statusBusy = true;
    render();
    try {
      await store.upsertPlayerOnline(room.code, entry);
      room = {
        ...room,
        updatedAt: Date.now(),
        players: { ...room.players, [id]: entry },
      };
    } catch (err) {
      statusError = err instanceof Error ? err.message : 'No se pudieron guardar los datos.';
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
    // Pantalla anti-spoilers al añadir/editar un jugador en este dispositivo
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
      showToast(err instanceof Error ? err.message : 'Error al eliminar jugador');
      return;
    }
  }
  const nextPlayers = { ...room.players };
  delete nextPlayers[playerId];
  room = { ...room, updatedAt: Date.now(), players: nextPlayers };
  persistSession();
  render();
}

async function syncRoomPatch(patch: Partial<RoomDocument>): Promise<void> {
  if (!room) return;
  room = { ...room, ...patch, updatedAt: Date.now() };
  persistSession();
  if (sessionMode === 'online') {
    try {
      await store.updateRoomPhaseOnline(room.code, {
        phase: room.phase,
        revealStep: room.revealStep,
        podiumStep: room.podiumStep,
        revealOrder: room.revealOrder,
        ...(patch.players ? { players: patch.players } : {}),
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error al sincronizar con la sala');
    }
  }
}

async function handleStartReveal(): Promise<void> {
  if (!room || !gameData) return;
  const players = getRoomPlayersList(room);
  if (players.length < 2) return;
  const order = computeBaseRevealOrder(gameData, players);
  lastAnimatedRevealStep = -1;
  lastAnimatedPodiumStep = -1;
  view = 'reveal';
  await syncRoomPatch({
    phase: 'base_ranking',
    revealStep: 0,
    podiumStep: 0,
    revealOrder: order,
  });
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function handleAdvanceReveal(): Promise<void> {
  if (!room || !gameData) return;
  const totalPlayers = room.revealOrder.length || getRoomPlayersList(room).length;

  if (room.phase === 'base_ranking') {
    await syncRoomPatch({ phase: 'revealing', revealStep: 1 });
    renderWithRevealEffects(true);
    return;
  }

  if (room.phase === 'revealing') {
    if (room.revealStep < totalPlayers) {
      await syncRoomPatch({ phase: 'revealing', revealStep: room.revealStep + 1 });
      renderWithRevealEffects(true);
    } else {
      await syncRoomPatch({ phase: 'podium', podiumStep: 1 });
      renderWithPodiumEffects();
    }
    return;
  }

  if (room.phase === 'podium') {
    const maxPodiumSteps = totalPlayers >= 3 ? 3 : 2;
    if (room.podiumStep < maxPodiumSteps) {
      await syncRoomPatch({ phase: 'podium', podiumStep: room.podiumStep + 1 });
      renderWithPodiumEffects();
    }
  }
}

async function handleNewGame(keepRoom: boolean): Promise<void> {
  breakdownModalPlayerId = null;
  lastAnimatedRevealStep = -1;
  lastAnimatedPodiumStep = -1;
  if (keepRoom && room && role === 'host') {
    view = 'lobby';
    await syncRoomPatch({
      phase: 'lobby',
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
  room = null;
  myPlayerId = undefined;
  view = 'home';
  persistSession();
  render();
}

function captureRowPositions(): Map<string, number> {
  const map = new Map<string, number>();
  document.querySelectorAll<HTMLElement>('.rank-row[data-player-id]').forEach((el) => {
    const id = el.dataset.playerId;
    if (id) map.set(id, el.getBoundingClientRect().top);
  });
  return map;
}

function animateRowsFlip(prevTops: Map<string, number>): void {
  if (prefersReducedMotion() || prevTops.size === 0) return;
  document.querySelectorAll<HTMLElement>('.rank-row[data-player-id]').forEach((el) => {
    const id = el.dataset.playerId;
    if (!id || !prevTops.has(id)) return;
    const oldTop = prevTops.get(id)!;
    const newTop = el.getBoundingClientRect().top;
    const dy = oldTop - newTop;
    if (Math.abs(dy) < 2) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => {
      el.style.transition = 'transform 0.58s cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translateY(0)';
    });
  });
}

function animateScoreCounter(el: HTMLElement, fromVal: number, toVal: number): void {
  if (prefersReducedMotion() || fromVal === toVal) {
    el.textContent = String(toVal);
    return;
  }
  const duration = 680;
  const start = performance.now();
  let lastInt = fromVal;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = Math.round(fromVal + (toVal - fromVal) * eased);
    el.textContent = String(cur);
    if (cur !== lastInt) {
      lastInt = cur;
      sound.playTick();
    }
    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      el.textContent = String(toVal);
    }
  };
  requestAnimationFrame(step);
}

function renderWithRevealEffects(triggerFlip: boolean): void {
  const prevTops = captureRowPositions();
  render();
  animateRowsFlip(prevTops);

  if (!room || !gameData || room.phase !== 'revealing') return;
  if (triggerFlip && room.revealStep !== lastAnimatedRevealStep) {
    lastAnimatedRevealStep = room.revealStep;
    const currentId = room.revealOrder[room.revealStep - 1];
    const entry = currentId ? room.players[currentId] : undefined;
    if (!entry) return;
    const scored = scoreSingleEntry(gameData, entry, 0);

    const flipEl = document.querySelector<HTMLElement>('.flip-card');
    if (flipEl) {
      if (prefersReducedMotion()) {
        flipEl.classList.add('flipped');
      } else {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            flipEl.classList.add('flipped');
            sound.playFlip();
          });
        });
      }
    }

    const counterEl = document.querySelector<HTMLElement>('[data-animate-score]');
    if (counterEl) {
      animateScoreCounter(counterEl, scored.baseScore, scored.evaluation.totalScore);
    }

    window.setTimeout(() => {
      sound.playObjective(scored.evaluation.objectiveMet);
    }, 380);
  }
}

function renderWithPodiumEffects(): void {
  render();
  if (!room || room.phase !== 'podium') return;
  if (room.podiumStep === lastAnimatedPodiumStep) return;
  lastAnimatedPodiumStep = room.podiumStep;

  const totalPlayers = room.revealOrder.length || getRoomPlayersList(room).length;
  const maxSteps = totalPlayers >= 3 ? 3 : 2;
  const placeRevealed = (maxSteps - room.podiumStep + 1) as 1 | 2 | 3;
  sound.playPodium(placeRevealed);

  if (room.podiumStep >= maxSteps && !prefersReducedMotion()) {
    void confetti({
      particleCount: 70,
      spread: 62,
      origin: { y: 0.62 },
      colors: ['#d49a3a', '#34d399', '#60a5fa', '#a855f7', '#eef2f7'],
      disableForReducedMotion: true,
    });
  }
}

// ---------- Rendering ----------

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
  const onlineReady = store.isOnlineAvailable();
  return `
    <section class="hero-block">
      <div class="hero-eyebrow">${ICON_TROPHY} Recuento a los 65 años</div>
      <h1 class="hero-title">Perfect Life</h1>
      <p class="hero-desc">
        Introduce tus recursos, Hitos, Pactos y Sueño Secreto al acabar la Ronda 8 para revelar la clasificación final paso a paso.
      </p>
    </section>

    ${statusError ? `<div class="notice notice-danger">${escapeHtml(statusError)}</div>` : ''}

    <div class="home-grid">
      <div class="panel home-card">
        <div>
          <h2 class="panel-title">Crear sala (Anfitrión)</h2>
          <p class="panel-sub">
            ${
              onlineReady
                ? 'Genera un código de 4 letras y un QR para que cada jugador envíe su puntuación en secreto desde su móvil.'
                : 'Inicia una mesa de puntuación en este dispositivo (puedes pasar el móvil de mano en mano sin revelar Sueños Secretos).'
            }
          </p>
        </div>
        <button type="button" class="btn btn-primary btn-block" data-action="create-room" ${statusBusy ? 'disabled' : ''}>
          ${ICON_QR} ${onlineReady ? 'Crear sala con QR' : 'Empezar en este dispositivo'}
        </button>
      </div>

      <div class="panel home-card">
        <div>
          <h2 class="panel-title">Unirse a sala</h2>
          <p class="panel-sub">
            Introduce el código de 4 caracteres que aparece en la pantalla del anfitrión o escanea su código QR.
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

    ${
      onlineReady
        ? `
      <div class="offline-banner">
        <div>
          <strong>¿Sin cobertura o preferís usar un solo teléfono?</strong>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">
            El modo local funciona sin conexión y protege los Sueños Secretos entre jugadores.
          </div>
        </div>
        <button type="button" class="btn btn-sm" data-action="start-local">
          ${ICON_USERS} Modo 1 solo dispositivo
        </button>
      </div>
    `
        : ''
    }
  `;
}

function renderLobby(): string {
  if (!room || !gameData) return '';
  const players = getRoomPlayersList(room);
  const canReveal = players.length >= 2 && players.length <= 6;
  const shareUrl = `${getBasePageUrl()}?sala=${encodeURIComponent(room.code)}`;

  return `
    ${statusError ? `<div class="notice notice-danger">${escapeHtml(statusError)}</div>` : ''}

    ${
      sessionMode === 'online'
        ? `
      <div class="panel">
        <div class="room-banner">
          <div class="qr-box" aria-label="Código QR de la sala">${buildQrSvg(shareUrl)}</div>
          <div>
            <div class="pill pill-accent" style="margin-bottom:8px;">Sala multidispositivo activa</div>
            <div class="room-code-display">${escapeHtml(room.code)}</div>
            <p class="panel-sub" style="margin:8px 0 12px;">
              Cada jugador escanea el QR o introduce este código para cargar sus datos en secreto. También puedes añadir jugadores desde este mismo dispositivo.
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-sm" data-action="copy-link">
                ${ICON_COPY} Copiar enlace
              </button>
            </div>
          </div>
        </div>
      </div>
    `
        : `
      <div class="panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 class="panel-title">Mesa local (1 solo dispositivo)</h2>
            <p class="panel-sub" style="margin-bottom:0;">
              Añade entre 2 y 6 jugadores. Tras guardar cada ficha se oculta su Sueño Secreto para pasar el teléfono al siguiente.
            </p>
          </div>
        </div>
      </div>
    `
    }

    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <h2 class="panel-title" style="margin:0;">Jugadores listos (${players.length} / 6)</h2>
        ${
          players.length < 6
            ? `<button type="button" class="btn btn-sm" data-action="add-local-player">
                 ${ICON_PLUS} Añadir jugador en este dispositivo
               </button>`
            : `<span class="pill pill-ok">Mesa completa</span>`
        }
      </div>

      <div class="player-list">
        ${
          players.length === 0
            ? `<div class="notice" style="margin:6px 0 0;">
                 Todavía no hay jugadores registrados. Añade al menos 2 jugadores (máximo 6) para iniciar la revelación.
               </div>`
            : players
                .map((p) => {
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
                            <span class="pill pill-ok">${ICON_CHECK} Listo</span>
                            <span>${charObj ? escapeHtml(charObj.name) : 'Sin personaje'}</span>
                            <span>${ICON_LOCK} Sueño oculto</span>
                          </div>
                        </div>
                      </div>
                      <div class="player-row-actions">
                        <button type="button" class="icon-btn" data-action="edit-player" data-player-id="${escapeHtml(p.id)}" title="Editar ficha" aria-label="Editar">
                          ${ICON_EDIT}
                        </button>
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
        <button type="button" class="btn btn-primary" data-action="start-reveal" ${canReveal ? '' : 'disabled'}>
          ${ICON_TROPHY} Revelar resultados ${ICON_ARROW_RIGHT}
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

  const currentPlayerCount = room ? Object.keys(room.players).length : 0;
  const isLikelyTwoPlayers = currentPlayerCount <= 2;

  const { finalResources } = applyValidatedPensionMoves(
    formDraft.resources,
    formDraft.pensionMoves,
    hasPension,
  );
  const canAddMoreMoves = formDraft.pensionMoves.length < MAX_PENSION_MOVES;
  const normalKeys: NormalResourceKey[] = ['D', 'TL', 'SM'];

  return `
    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
        <div>
          <h2 class="panel-title" style="margin:0;">${formDraft.editingPlayerId && room?.players[formDraft.editingPlayerId] ? 'Editar puntuación' : 'Datos de final de partida'}</h2>
          <p class="panel-sub" style="margin:2px 0 0;">Introduce tus fichas exactas al finalizar la Ronda 8 (65 años).</p>
        </div>
        ${
          role === 'host'
            ? `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-form">Cancelar</button>`
            : ''
        }
      </div>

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
        <p class="form-hint">Se muestra en la revelación y el podio. Puedes dejarlo sin seleccionar.</p>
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

      <!-- 5. Pactos activos -->
      <div class="form-section">
        <div class="form-label">
          <span>Pactos activos al finalizar la partida</span>
        </div>
        <div class="pact-options">
          ${(
            [
              ['none', '0 Pactos activos'],
              ['lvl1', 'Al menos 1 Pacto activo de Nivel 1 (incluye Pactos en solitario)'],
              ['lvl2', 'Al menos 1 Pacto activo de Nivel 2'],
            ] as Array<[PactStatus, string]>
          )
            .map(
              ([val, label]) => `
              <button type="button" class="pact-option ${formDraft.pactStatus === val ? 'selected' : ''}" data-select-pact="${val}">
                <span>${label}</span>
                ${formDraft.pactStatus === val ? `<span class="pill pill-accent">${ICON_CHECK}</span>` : ''}
              </button>
            `,
            )
            .join('')}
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
        ${ICON_LOCK} Guardar datos en secreto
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
        El Sueño Secreto ya está protegido. Pasa el dispositivo al siguiente jugador o vuelve a la sala para iniciar la revelación.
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
  const count = room ? Object.keys(room.players).length : 0;
  return `
    <div class="panel spoiler-screen">
      <div class="spoiler-icon">${ICON_LOCK}</div>
      <h2 class="panel-title" style="margin:0;">Ficha enviada en secreto</h2>
      <p class="panel-sub" style="max-width:440px;margin:0;">
        ${me ? `Tus datos (${escapeHtml(me.name)}) ya están en la sala ${escapeHtml(room?.code ?? '')}.` : 'Tus datos ya están guardados.'}
        En cuanto el anfitrión pulse «Revelar resultados», esta pantalla se sincronizará automáticamente.
      </p>
      <div class="pill pill-accent">${count} ${count === 1 ? 'jugador listo' : 'jugadores listos'} en sala</div>
      ${
        me
          ? `<button type="button" class="btn btn-sm" style="margin-top:8px;" data-action="edit-my-guest">
               ${ICON_EDIT} Modificar mis datos
             </button>`
          : ''
      }
    </div>
  `;
}

function renderRevealStage(): string {
  if (!room || !gameData) return '';
  const allEntries = getRoomPlayersList(room);
  const finalRanked = scoreAndRankPlayers(gameData, allEntries);
  const byId = new Map<string, PlayerScoredResult>();
  for (const r of finalRanked) byId.set(r.entry.id, r);

  const revealOrder =
    room.revealOrder.length === allEntries.length
      ? room.revealOrder
      : computeBaseRevealOrder(gameData, allEntries);

  const revealedSet = new Set<string>();
  if (room.phase === 'revealing') {
    for (let i = 0; i < room.revealStep && i < revealOrder.length; i++) {
      revealedSet.add(revealOrder[i]);
    }
  } else if (room.phase === 'podium') {
    for (const id of revealOrder) revealedSet.add(id);
  }

  const currentRevealId =
    room.phase === 'revealing' && room.revealStep > 0
      ? revealOrder[room.revealStep - 1]
      : null;
  const currentReveal = currentRevealId ? byId.get(currentRevealId) ?? null : null;

  // Ordenar tabla en directo:
  // - En 'base_ranking': de menor a mayor según baseScore (orden de revelación)
  // - En 'revealing' y 'podium': de mayor a menor según puntuación visible actual
  const displayScoreOf = (r: PlayerScoredResult) =>
    revealedSet.has(r.entry.id) ? r.evaluation.totalScore : r.baseScore;

  const liveRows = [...finalRanked];
  if (room.phase === 'base_ranking') {
    liveRows.sort((a, b) => a.baseScore - b.baseScore || a.entry.name.localeCompare(b.entry.name, 'es'));
  } else if (room.phase === 'revealing') {
    liveRows.sort((a, b) => {
      const sa = displayScoreOf(a);
      const sb = displayScoreOf(b);
      if (sb !== sa) return sb - sa;
      return a.rank - b.rank;
    });
  } // en 'podium' ya viene en orden final exacto con desempates

  const maxVisibleScore = Math.max(10, ...liveRows.map((r) => displayScoreOf(r)));
  const isHost = role === 'host';
  const totalPlayers = revealOrder.length;
  const maxPodiumSteps = totalPlayers >= 3 ? 3 : 2;

  let nextButtonLabel = '';
  if (room.phase === 'base_ranking') {
    nextButtonLabel = 'Revelar primer Sueño Secreto';
  } else if (room.phase === 'revealing') {
    nextButtonLabel =
      room.revealStep < totalPlayers
        ? `Revelar siguiente (${room.revealStep}/${totalPlayers})`
        : 'Pasar al podio final';
  } else if (room.phase === 'podium' && room.podiumStep < maxPodiumSteps) {
    const nextPlace = maxPodiumSteps - room.podiumStep;
    nextButtonLabel =
      nextPlace === 1 ? 'Revelar 1.er puesto (Ganador)' : `Revelar ${nextPlace}.º puesto`;
  }

  const awards = room.phase === 'podium' && room.podiumStep >= maxPodiumSteps
    ? computeFinalAwards(finalRanked)
    : [];

  return `
    <div class="reveal-controls">
      <div>
        <div class="pill pill-accent">
          ${
            room.phase === 'base_ranking'
              ? 'Fase 1: Clasificación base (sin Sueños Secretos)'
              : room.phase === 'revealing'
                ? `Fase 2: Revelando Sueños Secretos (${room.revealStep} de ${totalPlayers})`
                : 'Fase 3: Podio final'
          }
        </div>
      </div>
      ${
        isHost && nextButtonLabel
          ? `<button type="button" class="btn btn-primary" data-action="advance-reveal">
               ${escapeHtml(nextButtonLabel)} ${ICON_ARROW_RIGHT}
             </button>`
          : !isHost && nextButtonLabel
            ? `<span class="pill">El anfitrión controla el avance</span>`
            : ''
      }
    </div>

    ${
      room.phase === 'revealing' && currentReveal
        ? renderSpotlight(currentReveal)
        : ''
    }

    ${
      room.phase === 'podium'
        ? renderPodiumSection(finalRanked, room.podiumStep, maxPodiumSteps, awards, isHost)
        : ''
    }

    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
        <h2 class="panel-title" style="margin:0;">
          ${room.phase === 'base_ranking' ? 'Clasificación base (del último al primero)' : 'Clasificación en directo'}
        </h2>
        <span class="pill">${totalPlayers} jugadores</span>
      </div>

      <div class="ranking-list">
        ${liveRows
          .map((r, idx) => {
            const isRevealed = revealedSet.has(r.entry.id);
            const scoreNow = displayScoreOf(r);
            const pct = Math.max(8, Math.round((scoreNow / maxVisibleScore) * 100));
            const posNum = room!.phase === 'podium' ? r.rank : room!.phase === 'base_ranking' ? liveRows.length - idx : idx + 1;
            const thumb = r.entry.characterId
              ? `<img class="avatar-thumb" src="${getCardArtUrl(r.entry.characterId)}" alt="${escapeHtml(r.characterName ?? '')}" />`
              : `<span class="avatar-placeholder">${escapeHtml(r.entry.name.slice(0, 1).toUpperCase())}</span>`;

            return `
              <div class="rank-row ${currentRevealId === r.entry.id ? 'active-reveal' : ''}" data-player-id="${escapeHtml(r.entry.id)}">
                <div class="rank-row-top">
                  <div class="rank-row-id">
                    <span class="rank-pos ${posNum === 1 && room!.phase !== 'base_ranking' ? 'pos-1' : ''}">${posNum}</span>
                    ${thumb}
                    <div class="player-row-meta">
                      <div class="player-row-name">${escapeHtml(r.entry.name)}</div>
                      <div class="player-row-sub">
                        ${
                          isRevealed
                            ? `<span class="pill pill-accent">${escapeHtml(r.dreamName)}</span>
                               ${
                                 r.evaluation.objectiveMet
                                   ? `<span class="pill pill-ok">Objetivo +${r.evaluation.objectiveBonusPoints}</span>`
                                   : `<span class="pill">Sin objetivo</span>`
                               }`
                            : `<span>${ICON_LOCK} Sueño Secreto boca abajo</span>`
                        }
                      </div>
                    </div>
                  </div>
                  <div class="rank-score-wrap">
                    <span class="rank-score-val">${scoreNow}</span>
                    ${
                      isRevealed
                        ? `<button type="button" class="btn btn-sm btn-ghost" data-open-breakdown="${escapeHtml(r.entry.id)}">
                             ${ICON_INFO} Desglose
                           </button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${pct}%;"></div>
                </div>
                <div class="rank-row-foot">
                  <span>Hitos: ${r.evaluation.hitosCount} · Salud Física: ${r.finalResources.SF} · Recursos normales: ${r.finalResources.D + r.finalResources.TL + r.finalResources.SM}</span>
                  ${
                    room!.phase === 'podium' && r.tieBreakReason
                      ? `<span class="pill pill-warn">${escapeHtml(r.tieBreakReason)}</span>`
                      : isRevealed
                        ? `<span>Base ${r.baseScore} -> Final ${r.evaluation.totalScore} (${r.dreamDeltaTotal >= 0 ? `+${r.dreamDeltaTotal}` : r.dreamDeltaTotal})</span>`
                        : `<span>Base sin Sueño Secreto</span>`
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderSpotlight(r: PlayerScoredResult): string {
  const objText = r.evaluation.objectiveMet
    ? `Objetivo cumplido (+${r.evaluation.objectiveBonusPoints} puntos)`
    : 'Objetivo no cumplido (0 puntos)';
  return `
    <div class="spotlight-wrap">
      <div class="flip-scene">
        <div class="flip-card">
          <div class="flip-face flip-back">
            <div class="flip-back-mark">PL</div>
            <div style="font-size:12px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;">Sueño Secreto</div>
          </div>
          <div class="flip-face flip-front">
            <img class="flip-front-art" src="${getCardArtUrl(r.entry.dreamId)}" alt="${escapeHtml(r.dreamName)}" />
            <div class="flip-front-caption">
              <div class="flip-front-name">${escapeHtml(r.dreamName)}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="spotlight-details">
        <div class="spotlight-player">
          ${
            r.entry.characterId
              ? `<img class="avatar-thumb" src="${getCardArtUrl(r.entry.characterId)}" alt="${escapeHtml(r.characterName ?? '')}" />`
              : `<span class="avatar-placeholder">${escapeHtml(r.entry.name.slice(0, 1).toUpperCase())}</span>`
          }
          <div>
            <div style="font-family:var(--font-display);font-weight:800;font-size:22px;line-height:1.1;">${escapeHtml(r.entry.name)}</div>
            <div style="font-size:13px;color:var(--text-muted);">${r.characterName ? escapeHtml(r.characterName) : 'Jugador'} · Sueño: <strong>${escapeHtml(r.dreamName)}</strong></div>
          </div>
        </div>

        <div class="spotlight-score-row">
          <span class="spotlight-score-num" data-animate-score="1">${r.evaluation.totalScore}</span>
          <span style="font-weight:800;font-size:15px;color:var(--text-muted);">puntos</span>
          <span class="spotlight-delta">(Base ${r.baseScore} ${r.dreamDeltaTotal >= 0 ? `+ ${r.dreamDeltaTotal}` : `- ${Math.abs(r.dreamDeltaTotal)}`})</span>
        </div>

        <div class="spotlight-facts">
          <span class="pill pill-accent">Multiplicador: +${formatNumberEs(r.multiplierDeltaExact)} puntos</span>
          <span class="pill ${r.evaluation.objectiveMet ? 'pill-ok' : ''}">${escapeHtml(objText)}</span>
          ${
            r.evaluation.sfPenaltyFinal > 0
              ? `<span class="pill pill-warn">Penalización Salud Física: -${r.evaluation.sfPenaltyFinal}</span>`
              : ''
          }
        </div>

        <div>
          <button type="button" class="btn btn-sm btn-ghost" data-open-breakdown="${escapeHtml(r.entry.id)}">
            ${ICON_INFO} Ver desglose exacto
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderPodiumSection(
  ranked: PlayerScoredResult[],
  podiumStep: number,
  maxSteps: number,
  awards: ReturnType<typeof computeFinalAwards>,
  isHost: boolean,
): string {
  const top1 = ranked[0];
  const top2 = ranked[1];
  const top3 = ranked[2];
  const isTwo = ranked.length < 3;

  // Orden de revelación: 3.º (step >= 1), 2.º (step >= 2), 1.º (step >= 3)
  // En 2 jugadores: 2.º (step >= 1), 1.º (step >= 2)
  const show3 = !isTwo && podiumStep >= 1;
  const show2 = isTwo ? podiumStep >= 1 : podiumStep >= 2;
  const show1 = podiumStep >= maxSteps;

  const winners = ranked.filter((r) => r.isWinner);
  const sharedWin = winners.length > 1;

  const renderCol = (r: PlayerScoredResult | undefined, place: 1 | 2 | 3, shown: boolean) => {
    if (!r) return '';
    const artUrl = r.entry.characterId ? getCardArtUrl(r.entry.characterId) : getCardArtUrl(r.entry.dreamId);
    return `
      <div class="podium-col place-${place} ${shown ? 'shown' : ''}">
        <div class="podium-card">
          <img class="podium-art" src="${artUrl}" alt="${escapeHtml(r.entry.name)}" />
          <div class="podium-name">${escapeHtml(r.entry.name)}</div>
          <div class="podium-dream">${escapeHtml(r.dreamName)}</div>
          <div class="podium-pts">${r.evaluation.totalScore}</div>
        </div>
        <div class="podium-pedestal">${place}.º</div>
      </div>
    `;
  };

  return `
    <div class="panel">
      <div style="text-align:center;">
        <h2 class="panel-title" style="margin:0;">
          ${
            show1
              ? sharedWin
                ? `Victoria compartida: ${winners.map((w) => escapeHtml(w.entry.name)).join(' y ')}`
                : `Victoria para ${escapeHtml(top1.entry.name)}`
              : 'Podio final'
          }
        </h2>
        ${
          show1 && top1.tieBreakReason
            ? `<div style="margin-top:8px;"><span class="pill pill-warn">${escapeHtml(top1.tieBreakReason)}</span></div>`
            : ''
        }
      </div>

      <div class="podium-stage ${isTwo ? 'two-players' : ''}">
        ${renderCol(top2, 2, show2)}
        ${renderCol(top1, 1, show1)}
        ${isTwo ? '' : renderCol(top3, 3, show3)}
      </div>

      ${
        show1 && awards.length > 0
          ? `
        <div style="margin-top:16px;">
          <div style="font-weight:800;font-size:13px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;">
            Menciones de la partida
          </div>
          <div class="awards-grid">
            ${awards
              .map(
                (a) => `
                <div class="award-card">
                  <div class="award-title">${escapeHtml(a.title)}</div>
                  <div class="award-player">${escapeHtml(a.playerName)}</div>
                  <div class="award-detail">${escapeHtml(a.detail)}</div>
                </div>
              `,
              )
              .join('')}
          </div>
        </div>
      `
          : ''
      }

      ${
        show1
          ? `
        <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:20px;">
          <button type="button" class="btn btn-primary" data-action="copy-summary">
            ${ICON_COPY} Copiar resumen
          </button>
          ${
            isHost
              ? `<button type="button" class="btn" data-action="new-game-keep">Nueva partida (misma sala)</button>`
              : ''
          }
          <button type="button" class="btn btn-ghost" data-action="new-game-home">Volver al inicio</button>
        </div>
      `
          : ''
      }
    </div>
  `;
}

function renderBreakdownModal(): string {
  if (!breakdownModalPlayerId || !room || !gameData) return '';
  const allEntries = getRoomPlayersList(room);
  const ranked = scoreAndRankPlayers(gameData, allEntries);
  const r = ranked.find((x) => x.entry.id === breakdownModalPlayerId);
  if (!r) return '';

  const ev = r.evaluation;
  const pensionNote =
    r.entry.pensionMoves.length > 0
      ? r.entry.pensionMoves
          .map((m) => `${resourceFullName(m.from)} -> ${resourceFullName(m.to)}`)
          .join(', ')
      : null;

  const eqNote = ev.lowestNormalKey
    ? ` (${resourceFullName(ev.lowestNormalKey)} x3)`
    : '';

  return `
    <div class="modal-backdrop" data-close-modal="1">
      <div class="modal-box" role="dialog" aria-modal="true" aria-label="Desglose de puntuación">
        <div class="modal-head">
          <div>
            <h3 class="panel-title" style="margin:0;">${escapeHtml(r.entry.name)}</h3>
            <div style="font-size:13px;color:var(--text-muted);">${escapeHtml(r.dreamName)}</div>
          </div>
          <button type="button" class="icon-btn" data-close-modal="1" aria-label="Cerrar">${ICON_CLOSE}</button>
        </div>

        ${
          pensionNote
            ? `<div class="notice notice-ok" style="margin-bottom:10px;">
                 Plan de pensiones privado: ${escapeHtml(pensionNote)}
               </div>`
            : ''
        }

        <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">
          Recursos finales: Dinero <strong>${r.finalResources.D}</strong> · Tiempo Libre <strong>${r.finalResources.TL}</strong> · Salud Mental <strong>${r.finalResources.SM}</strong> · Salud Física <strong>${r.finalResources.SF}</strong>
        </div>

        <table class="breakdown-table">
          <tbody>
            <tr>
              <td>Recursos con multiplicador${escapeHtml(eqNote)}</td>
              <td>${formatNumberEs(ev.resourceRawWeightedSum)}</td>
            </tr>
            <tr>
              <td>Hitos de Vida (${ev.hitosCount} Hitos, base ${ev.hitosBasePoints})</td>
              <td>${formatNumberEs(ev.hitosPointsFinal)}</td>
            </tr>
            ${
              ev.hogarBonusPoints > 0
                ? `<tr>
                     <td>Extra Hitos Hogar (${ev.hogarHitosCount} x +2)</td>
                     <td>+${ev.hogarBonusPoints}</td>
                   </tr>`
                : ''
            }
            <tr>
              <td>Objetivo de Sueño Secreto</td>
              <td>${ev.objectiveMet ? `+${ev.objectiveBonusPoints}` : '0'}</td>
            </tr>
            <tr>
              <td>Penalización Salud Física (umbral ${ev.sfThreshold})</td>
              <td>${ev.sfPenaltyFinal > 0 ? `-${ev.sfPenaltyFinal}` : '0'}</td>
            </tr>
            <tr>
              <td>Subtotal exacto</td>
              <td>${formatNumberEs(ev.totalExact)}</td>
            </tr>
            <tr class="breakdown-total">
              <td>Total final (redondeo único)</td>
              <td>${ev.totalScore} puntos</td>
            </tr>
          </tbody>
        </table>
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
  else if (view === 'reveal') bodyHtml = renderRevealStage();

  root.innerHTML = `
    <div class="score-shell">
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
    void handleStartReveal();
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

  root.querySelectorAll<HTMLElement>('[data-select-pact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      formDraft.pactStatus = btn.dataset.selectPact as PactStatus;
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

  // Reveal & Podium
  root.querySelector('[data-action="advance-reveal"]')?.addEventListener('click', () => {
    void handleAdvanceReveal();
  });
  root.querySelectorAll<HTMLElement>('[data-open-breakdown]').forEach((btn) => {
    btn.addEventListener('click', () => {
      breakdownModalPlayerId = btn.dataset.openBreakdown ?? null;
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
    const ranked = scoreAndRankPlayers(gameData, getRoomPlayersList(room));
    const awards = computeFinalAwards(ranked);
    const text = formatSummaryText(ranked, awards);
    void navigator.clipboard?.writeText(text).then(() => showToast('Resumen copiado al portapapeles'));
  });
  root.querySelector('[data-action="new-game-keep"]')?.addEventListener('click', () => {
    void handleNewGame(true);
  });
  root.querySelector('[data-action="new-game-home"]')?.addEventListener('click', () => {
    void handleNewGame(false);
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

  // Precargar en segundo plano las 12 ilustraciones de Sueños Secretos
  preloadSecretDreamArt(gameData);

  // Comprobar si llega con ?sala=XXXX desde QR
  const params = new URLSearchParams(window.location.search);
  const urlSala = params.get('sala');
  if (urlSala) {
    joinCodeInput = normalizeRoomCode(urlSala);
    const stored = loadStoredSession();
    if (stored && stored.mode === 'online' && stored.roomCode === joinCodeInput) {
      myPlayerId = stored.myPlayerId;
    }
    await handleJoinOnlineRoom(joinCodeInput);
    return;
  }

  // Recuperar sesión previa de localStorage si existía
  const stored = loadStoredSession();
  if (stored) {
    if (stored.mode === 'local' && stored.localRoom) {
      sessionMode = 'local';
      role = 'host';
      room = stored.localRoom;
      view = room.phase === 'lobby' ? 'lobby' : 'reveal';
      render();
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
          if (fetched.phase !== 'lobby') {
            view = 'reveal';
          } else if (role === 'guest') {
            view = myPlayerId && fetched.players[myPlayerId] ? 'guest_wait' : 'form';
          } else {
            view = 'lobby';
          }
          startOnlineSubscription(fetched.code);
          render();
          return;
        }
      } catch {
        // Si la sala expiró o no hay red, volver al inicio limpio
      }
    }
  }

  render();
}

void bootstrap();
