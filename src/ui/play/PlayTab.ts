import type { CardInstance, GameData, HitoDef, PlayerState, ResourceKey } from '../../engine/types';
import { getHandLimit } from '../../engine/resources';
import { evaluatePlayerScore, getPlayerSfThreshold } from '../../engine/scoring';
import { InteractiveGameSession, SessionAbortedError } from '../../engine/interactive/session';
import {
  generateFreshSeed,
  getComboCompatibleUids,
  isValidComboSelection,
} from '../../engine/interactive/helpers';
import type {
  CardTextsData,
  DecisionController,
  DecisionRequest,
  DecisionResponseMap,
  GameSpeed,
  InteractiveSessionSnapshot,
} from '../../engine/interactive/types';
import {
  GuestRoomClient,
  HostRoomManager,
  generateQrSvg,
  normalizeRoomCode,
  type LobbyState,
} from '../../net/multiplayer';
import { buildSpaceFullDescription, renderAgeBar, renderPerimeterBoard } from './BoardView';
import {
  escapeHtml,
  renderCostPills,
  renderPawnDot,
  renderPlayerHitosBadges,
  renderPlayerPactsCompact,
  renderPlayingCard,
  renderResourcePills,
} from './CardView';
import {
  bindInlineDecisionEvents,
  isModalDecision,
  mountDecisionModal,
  renderInlineDecisionPanel,
} from './DecisionModal';
import {
  BOARD_SPACE_FLAVORS,
  getBoardSpaceArtUrl,
  getCardArtUrl,
  POSITIVE_SYSTEM_EVENT_IDS,
} from '../art';
import { svgEye, svgHogar, svgZoom } from './icons';

export type PlayScreen = 'home' | 'solo_setup' | 'host_lobby' | 'join_room' | 'playing';
export type MobileTab = 'table' | 'hand' | 'rivals' | 'log';

export interface PlayShellCallbacks {
  theme: 'light' | 'dark';
  versionLabel: string;
  onToggleTheme: () => void;
  onOpenSimulator: () => void;
}

export interface PlayTabState {
  screen: PlayScreen;
  // Solo setup
  playerCount: number;
  selectedCharacterId: string;
  seed: string;
  seedManuallyEdited: boolean;
  speed: GameSpeed;
  // Multiplayer Host/Guest
  mpRole: 'solo' | 'host' | 'guest';
  hostName: string;
  hostManager: HostRoomManager | null;
  hostReady: boolean;
  hostError: string | null;
  guestClient: GuestRoomClient | null;
  guestName: string;
  guestCharacterId: string;
  joinRoomCode: string;
  joinStatus: 'idle' | 'connecting' | 'connected';
  joinError: string | null;
  lobbyState: LobbyState | null;
  copyFeedback: boolean;
  // Active game
  session: InteractiveGameSession | null;
  snapshot: InteractiveSessionSnapshot | null;
  pendingResolve: ((value: unknown) => void) | null;
  // UI toggles & modals
  dreamVisible: boolean;
  estimatorVisible: boolean;
  selectedCardUids: string[];
  discardMode: boolean;
  zoomCard: CardInstance | null;
  inspectRivalId: number | null;
  inspectHitoId: string | null;
  inspectSpaceNum: number | null;
  inspectEventId: string | null;
  inspectPactId: string | null;
  inspectOwnChar: boolean;
  inspectOwnDream: boolean;
  showHostPlayersModal: boolean;
  logDrawerOpen: boolean;
  lastSeenLogCount: number;
  mobileTab: MobileTab;
  errorMessage: string | null;
}

export function createInitialPlayState(): PlayTabState {
  return {
    screen: 'home',
    playerCount: 4,
    selectedCharacterId: '',
    seed: generateFreshSeed(),
    seedManuallyEdited: false,
    speed: 'normal',
    mpRole: 'solo',
    hostName: 'Anfitrión',
    hostManager: null,
    hostReady: false,
    hostError: null,
    guestClient: null,
    guestName: '',
    guestCharacterId: '',
    joinRoomCode: '',
    joinStatus: 'idle',
    joinError: null,
    lobbyState: null,
    copyFeedback: false,
    session: null,
    snapshot: null,
    pendingResolve: null,
    dreamVisible: true,
    estimatorVisible: true,
    selectedCardUids: [],
    discardMode: false,
    zoomCard: null,
    inspectRivalId: null,
    inspectHitoId: null,
    inspectSpaceNum: null,
    inspectEventId: null,
    inspectPactId: null,
    inspectOwnChar: false,
    inspectOwnDream: false,
    showHostPlayersModal: false,
    logDrawerOpen: false,
    lastSeenLogCount: 0,
    mobileTab: 'table',
    errorMessage: null,
  };
}

export function abortActivePlaySession(playState: PlayTabState): void {
  if (playState.session) {
    playState.session.abort();
    playState.session = null;
  }
  if (playState.hostManager) {
    playState.hostManager.destroy();
    playState.hostManager = null;
  }
  if (playState.guestClient) {
    playState.guestClient.destroy();
    playState.guestClient = null;
  }
  playState.snapshot = null;
  playState.pendingResolve = null;
  playState.selectedCardUids = [];
  playState.discardMode = false;
  playState.zoomCard = null;
  playState.inspectRivalId = null;
  playState.inspectHitoId = null;
  playState.inspectOwnChar = false;
  playState.showHostPlayersModal = false;
  playState.logDrawerOpen = false;
  playState.lobbyState = null;
  playState.joinStatus = 'idle';
  playState.mpRole = 'solo';
  playState.errorMessage = null;
}

let activeKeydownHandler: ((e: KeyboardEvent) => void) | null = null;
function clearKeydownHandler(): void {
  if (activeKeydownHandler) {
    window.removeEventListener('keydown', activeKeydownHandler);
    activeKeydownHandler = null;
  }
}

function resolveDecision(playState: PlayTabState, value: unknown): void {
  playState.selectedCardUids = [];
  playState.discardMode = false;
  if (playState.mpRole === 'guest' && playState.guestClient) {
    playState.guestClient.sendDecisionResponse(value);
    return;
  }
  const fn = playState.pendingResolve;
  playState.pendingResolve = null;
  if (fn) fn(value);
}

function getHandCount(snapshot: InteractiveSessionSnapshot, p: PlayerState): number {
  return snapshot.playerHandCounts?.[p.id] ?? p.hand.length;
}

function renderUtilityBar(
  shell: PlayShellCallbacks,
  leftContent?: string,
): string {
  return `
    <header class="home-utility-bar">
      <div class="home-brand-mark">
        <span class="brand-monogram">PL</span>
        <span>Perfect Life</span>
        <span class="badge">${escapeHtml(shell.versionLabel)}</span>
        ${leftContent ?? ''}
      </div>
      <div class="utility-links">
        <button type="button" class="btn-ghost" id="btn-play-theme">
          Tema: ${shell.theme === 'dark' ? 'Oscuro' : 'Claro'}
        </button>
        <button type="button" class="btn-ghost" id="btn-open-simulator">
          Simulador
        </button>
      </div>
    </header>
  `;
}

function bindUtilityBar(container: HTMLElement, shell: PlayShellCallbacks): void {
  container.querySelector<HTMLButtonElement>('#btn-play-theme')?.addEventListener('click', () => {
    shell.onToggleTheme();
  });
  container.querySelector<HTMLButtonElement>('#btn-open-simulator')?.addEventListener('click', () => {
    shell.onOpenSimulator();
  });
}

function renderSvgHomeIcon(kind: 'solo' | 'host' | 'join'): string {
  if (kind === 'solo') {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/></svg>`;
  }
  if (kind === 'host') {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
  }
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>`;
}

export function renderPlayTab(
  container: HTMLElement,
  data: GameData,
  texts: CardTextsData | null,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
): void {
  clearKeydownHandler();

  const rerender = () => renderPlayTab(container, data, texts, playState, shell);

  if (playState.screen === 'home') {
    renderHomeScreen(container, playState, shell, rerender);
    return;
  }

  if (playState.screen === 'solo_setup') {
    renderSoloSetupScreen(container, data, texts, playState, shell, rerender);
    return;
  }

  if (playState.screen === 'host_lobby') {
    renderHostLobbyScreen(container, data, texts, playState, shell, rerender);
    return;
  }

  if (playState.screen === 'join_room') {
    renderJoinRoomScreen(container, data, texts, playState, shell, rerender);
    return;
  }

  if (!playState.snapshot) {
    container.innerHTML = `
      ${renderUtilityBar(shell)}
      <div class="setup-shell">
        <div class="panel-surface" style="text-align:center;">
          <p style="margin:0 0 12px;">Preparando mesa de juego...</p>
          <button type="button" class="btn" id="btn-back-home">Volver al inicio</button>
        </div>
      </div>
    `;
    bindUtilityBar(container, shell);
    container.querySelector('#btn-back-home')?.addEventListener('click', () => {
      abortActivePlaySession(playState);
      playState.screen = 'home';
      rerender();
    });
    return;
  }

  renderActiveTabletop(container, data, texts, playState, shell, rerender);
}

/* ============================================================================
 * 1. HOME SCREEN
 * ============================================================================ */
function renderHomeScreen(
  container: HTMLElement,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
  rerender: () => void,
): void {
  container.innerHTML = `
    ${renderUtilityBar(shell)}
    <section class="home-hero">
      <div class="home-eyebrow">Juego de mesa estratégico · 2 a 6 jugadores</div>
      <h1 class="home-title">Perfect Life</h1>
      <p class="home-subtitle">
        Ocho etapas de los 25 a los 65 años. Gestiona Dinero, Tiempo Libre, Salud Mental y Salud Física,
        negocia Pactos, esquiva Perrerías y cumple tu Sueño Secreto antes de jubilarte.
      </p>

      ${playState.errorMessage ? `<div class="alert alert-danger" style="max-width:560px; margin-bottom:20px;">${escapeHtml(playState.errorMessage)}</div>` : ''}

      <div class="home-actions-grid">
        <button type="button" class="home-action-card featured" id="btn-home-solo">
          <span class="home-action-icon">${renderSvgHomeIcon('solo')}</span>
          <div class="home-action-title">Jugar contra bots</div>
          <div class="home-action-desc">
            Partida local inmediata de 2 a 6 jugadores contra IA racional. 100% offline y con control de ritmo paso a paso.
          </div>
          <div class="home-action-cta">Configurar partida local &rarr;</div>
        </button>

        <button type="button" class="home-action-card" id="btn-home-host">
          <span class="home-action-icon">${renderSvgHomeIcon('host')}</span>
          <div class="home-action-title">Crear sala multijugador</div>
          <div class="home-action-desc">
            Abre una mesa entre dispositivos con código corto y código QR. Combina amigos humanos y bots en la misma partida.
          </div>
          <div class="home-action-cta">Abrir nueva sala &rarr;</div>
        </button>

        <button type="button" class="home-action-card" id="btn-home-join">
          <span class="home-action-icon">${renderSvgHomeIcon('join')}</span>
          <div class="home-action-title">Unirse a una sala</div>
          <div class="home-action-desc">
            Introduce el código de 4 caracteres de un anfitrión o escanea su QR desde tu móvil para jugar con tu mano privada.
          </div>
          <div class="home-action-cta">Entrar con código &rarr;</div>
        </button>
      </div>
    </section>
  `;

  bindUtilityBar(container, shell);

  container.querySelector('#btn-home-solo')!.addEventListener('click', () => {
    playState.errorMessage = null;
    playState.mpRole = 'solo';
    playState.seed = generateFreshSeed();
    playState.seedManuallyEdited = false;
    playState.screen = 'solo_setup';
    rerender();
  });

  container.querySelector('#btn-home-host')!.addEventListener('click', () => {
    abortActivePlaySession(playState);
    playState.mpRole = 'host';
    playState.hostReady = false;
    playState.hostError = null;
    const manager = new HostRoomManager(
      playState.hostName,
      playState.playerCount,
      playState.speed,
      (lobby) => {
        playState.lobbyState = lobby;
        rerender();
      },
      (status) => {
        playState.hostReady = status.ready;
        playState.hostError = status.error ?? null;
        rerender();
      },
    );
    playState.hostManager = manager;
    playState.lobbyState = manager.getLobby();
    manager.open();
    playState.screen = 'host_lobby';
    rerender();
  });

  container.querySelector('#btn-home-join')!.addEventListener('click', () => {
    playState.errorMessage = null;
    playState.joinError = null;
    playState.joinStatus = 'idle';
    playState.mpRole = 'guest';
    playState.screen = 'join_room';
    rerender();
  });
}

/* ============================================================================
 * 2. SOLO SETUP SCREEN (100% OFFLINE)
 * ============================================================================ */
function renderSoloSetupScreen(
  container: HTMLElement,
  data: GameData,
  texts: CardTextsData | null,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
  rerender: () => void,
): void {
  const minP = data.meta.players.min;
  const maxP = data.meta.players.max;
  const countOptions: number[] = [];
  for (let n = minP; n <= maxP; n++) countOptions.push(n);

  container.innerHTML = `
    ${renderUtilityBar(shell)}
    <div class="setup-shell">
      <div class="panel-surface">
        <div class="panel-header-row">
          <div>
            <h2 class="panel-title">Partida contra bots</h2>
            <p style="margin:4px 0 0; font-size:13px; color:var(--text-muted);">
              Juega en local sin conexión. Tras pulsar Iniciar elegirás tu Sueño Secreto entre 2 opciones.
            </p>
          </div>
          <button type="button" class="btn-ghost" id="btn-solo-back">&larr; Volver</button>
        </div>

        <div class="setup-grid">
          <div class="form-group">
            <label for="play-player-count">Jugadores en mesa</label>
            <select id="play-player-count" class="select">
              ${countOptions
                .map(
                  (n) =>
                    `<option value="${n}" ${playState.playerCount === n ? 'selected' : ''}>${n} jugadores (tú + ${n - 1} ${n - 1 === 1 ? 'bot' : 'bots'})</option>`,
                )
                .join('')}
            </select>
          </div>

          <div class="form-group">
            <label for="play-speed">Ritmo de los bots</label>
            <select id="play-speed" class="select">
              <option value="step" ${playState.speed === 'step' ? 'selected' : ''}>Paso a paso (manual)</option>
              <option value="slow" ${playState.speed === 'slow' ? 'selected' : ''}>Lento (1,8 s / paso)</option>
              <option value="normal" ${playState.speed === 'normal' ? 'selected' : ''}>Normal (1,1 s / paso)</option>
              <option value="fast" ${playState.speed === 'fast' ? 'selected' : ''}>Rápido (0,45 s / paso)</option>
            </select>
          </div>

          <div class="form-group">
            <label for="play-seed">Semilla aleatoria</label>
            <input id="play-seed" class="input" type="text" value="${escapeHtml(playState.seed)}" />
          </div>
        </div>

        <div style="margin-top:18px;">
          <div style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted);">
            Personaje (aleatorio o manual)
          </div>
          <div class="char-grid">
            <button type="button" class="char-option ${playState.selectedCharacterId === '' ? 'selected' : ''}" data-char-id="">
              <strong>Aleatorio</strong>
              <div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">El juego sortea tu Personaje al empezar.</div>
            </button>
            ${data.characters
              .map((c) => {
                const entry = texts?.characters?.[c.id];
                return `
                  <button type="button" class="char-option ${playState.selectedCharacterId === c.id ? 'selected' : ''}" data-char-id="${escapeHtml(c.id)}">
                    <img src="${getCardArtUrl(c.id)}" alt="${escapeHtml(c.name)}" loading="lazy" style="width:100%; aspect-ratio:16/9; object-fit:cover; object-position:center 18%; border-radius:6px; margin-bottom:6px; display:block;" />
                    <strong class="editorial-title">${escapeHtml(c.name)}</strong>
                    <div style="font-size:11px; color:var(--text-muted); margin-top:4px; line-height:1.3;">${escapeHtml(entry?.mechanic ?? '')}</div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <div style="margin-top:20px; display:flex; align-items:center; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn btn-primary" id="btn-start-solo" style="padding:10px 22px; font-size:14px;">
            Iniciar partida
          </button>
        </div>
      </div>
    </div>
  `;

  bindUtilityBar(container, shell);

  container.querySelector('#btn-solo-back')!.addEventListener('click', () => {
    playState.screen = 'home';
    rerender();
  });

  container.querySelector<HTMLSelectElement>('#play-player-count')!.addEventListener('change', (ev) => {
    playState.playerCount = Number((ev.target as HTMLSelectElement).value);
  });

  container.querySelector<HTMLSelectElement>('#play-speed')!.addEventListener('change', (ev) => {
    playState.speed = (ev.target as HTMLSelectElement).value as GameSpeed;
  });

  container.querySelector<HTMLInputElement>('#play-seed')!.addEventListener('input', (ev) => {
    playState.seed = (ev.target as HTMLInputElement).value;
    playState.seedManuallyEdited = true;
  });

  container.querySelectorAll<HTMLButtonElement>('[data-char-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playState.selectedCharacterId = btn.dataset.charId ?? '';
      rerender();
    });
  });

  container.querySelector('#btn-start-solo')!.addEventListener('click', () => {
    startSoloGame(data, playState, rerender);
  });
}

function startSoloGame(
  data: GameData,
  playState: PlayTabState,
  rerender: () => void,
): void {
  const prevCount = playState.playerCount;
  const prevChar = playState.selectedCharacterId;
  const prevSpeed = playState.speed;
  const prevSeed = playState.seedManuallyEdited && playState.seed.trim()
    ? playState.seed.trim()
    : generateFreshSeed();

  abortActivePlaySession(playState);
  playState.mpRole = 'solo';
  playState.playerCount = prevCount;
  playState.selectedCharacterId = prevChar;
  playState.speed = prevSpeed;
  playState.seed = prevSeed;
  playState.seedManuallyEdited = false;
  playState.screen = 'playing';

  const controller: DecisionController = {
    request: <K extends DecisionRequest['kind']>(
      _req: Extract<DecisionRequest, { kind: K }>,
    ): Promise<DecisionResponseMap[K]> => {
      return new Promise<DecisionResponseMap[K]>((resolve) => {
        playState.pendingResolve = (val) => resolve(val as DecisionResponseMap[K]);
      });
    },
  };

  const session = new InteractiveGameSession(
    data,
    {
      playerCount: prevCount,
      seed: prevSeed,
      humanCharacterId: prevChar || undefined,
      humanPlayerId: 0,
      speed: prevSpeed,
    },
    controller,
    (snapshot) => {
      playState.snapshot = snapshot;
      if (playState.logDrawerOpen) {
        playState.lastSeenLogCount = snapshot.logs.length;
      }
      rerender();
    },
  );

  playState.session = session;
  void session.run().catch((err) => {
    if (err instanceof SessionAbortedError) return;
    playState.errorMessage = err instanceof Error ? err.message : String(err);
    rerender();
  });
}

/* ============================================================================
 * 3. HOST MULTIPLAYER LOBBY SCREEN
 * ============================================================================ */
function renderHostLobbyScreen(
  container: HTMLElement,
  data: GameData,
  texts: CardTextsData | null,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
  rerender: () => void,
): void {
  const manager = playState.hostManager;
  const lobby = playState.lobbyState;
  if (!manager || !lobby) {
    playState.screen = 'home';
    rerender();
    return;
  }

  const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(lobby.roomCode)}`;
  const qrSvg = generateQrSvg(shareUrl);
  const hostSlot = lobby.slots[0];
  const minP = data.meta.players.min;
  const maxP = data.meta.players.max;
  const countOptions: number[] = [];
  for (let n = minP; n <= maxP; n++) countOptions.push(n);

  const charMap = new Map(data.characters.map((c) => [c.id, c.name]));

  container.innerHTML = `
    ${renderUtilityBar(shell)}
    <div class="lobby-shell">
      <div class="panel-surface">
        <div class="panel-header-row">
          <div>
            <h2 class="panel-title">Sala multijugador (Anfitrión)</h2>
            <p style="margin:4px 0 0; font-size:13px; color:var(--text-muted);">
              Comparte el código o el QR con tus amigos. Las plazas libres se rellenarán automáticamente con bots al empezar.
            </p>
          </div>
          <button type="button" class="btn-ghost" id="btn-host-cancel">Cerrar sala</button>
        </div>

        ${playState.hostError ? `<div class="alert alert-danger" style="margin-bottom:14px;">${escapeHtml(playState.hostError)}</div>` : ''}

        <div class="lobby-grid">
          <div style="display:flex; flex-direction:column; gap:14px;">
            <div class="setup-grid">
              <div class="form-group">
                <label for="host-name">Tu nombre en mesa</label>
                <input id="host-name" class="input" type="text" maxlength="20" value="${escapeHtml(hostSlot.name)}" />
              </div>
              <div class="form-group">
                <label for="host-player-count">Total de jugadores</label>
                <select id="host-player-count" class="select">
                  ${countOptions
                    .map((n) => `<option value="${n}" ${lobby.playerCount === n ? 'selected' : ''}>${n} jugadores</option>`)
                    .join('')}
                </select>
              </div>
              <div class="form-group">
                <label for="host-char">Tu Personaje</label>
                <select id="host-char" class="select">
                  <option value="" ${!hostSlot.characterId ? 'selected' : ''}>Aleatorio</option>
                  ${data.characters
                    .map(
                      (c) =>
                        `<option value="${escapeHtml(c.id)}" ${hostSlot.characterId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
                    )
                    .join('')}
                </select>
              </div>
              <div class="form-group">
                <label for="host-speed">Ritmo de bots</label>
                <select id="host-speed" class="select">
                  <option value="slow" ${lobby.speed === 'slow' ? 'selected' : ''}>Lento (1,8 s)</option>
                  <option value="normal" ${lobby.speed === 'normal' ? 'selected' : ''}>Normal (1,1 s)</option>
                  <option value="fast" ${lobby.speed === 'fast' ? 'selected' : ''}>Rápido (0,45 s)</option>
                  <option value="step" ${lobby.speed === 'step' ? 'selected' : ''}>Paso a paso</option>
                </select>
              </div>
            </div>

            <div>
              <div style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted); margin-bottom:8px;">
                Asientos de la mesa (${lobby.slots.filter((s) => s.kind !== 'bot').length} humanos · ${lobby.slots.filter((s) => s.kind === 'bot').length} bots)
              </div>
              <div class="lobby-slots-list">
                ${lobby.slots
                  .map((s) => {
                    const roleBadge =
                      s.kind === 'host'
                        ? '<span class="badge badge-accent">Anfitrión</span>'
                        : s.kind === 'guest'
                          ? `<span class="badge ${s.connected ? 'badge-ok' : 'badge-warn'}">${s.connected ? 'Conectado' : 'Desconectado'}</span>`
                          : '<span class="badge">Bot automático</span>';
                    const dotCls = s.kind === 'bot' ? 'bot' : s.connected ? 'online' : 'offline';
                    const charTxt = s.characterId ? charMap.get(s.characterId) ?? s.characterId : 'Aleatorio';
                    return `
                      <div class="lobby-slot-row ${s.kind !== 'bot' ? 'slot-human' : ''}">
                        <div style="display:flex; align-items:center; gap:9px;">
                          <span class="status-dot ${dotCls}"></span>
                          ${renderPawnDot(s.seatId)}
                          <div>
                            <div style="font-weight:700; font-size:13px;">${escapeHtml(s.name)}</div>
                            <div style="font-size:11px; color:var(--text-muted);">Personaje: ${escapeHtml(charTxt)}</div>
                          </div>
                        </div>
                        ${roleBadge}
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>

            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-top:4px;">
              <span style="font-size:12px; color:var(--text-muted);">
                ${playState.hostReady ? 'Sala abierta y lista para recibir invitados.' : 'Conectando señalización WebRTC...'}
              </span>
              <button type="button" class="btn btn-primary" id="btn-host-start" style="padding:10px 22px; font-size:14px;">
                Iniciar partida
              </button>
            </div>
          </div>

          <aside class="room-code-box">
            <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--text-muted);">
              Código de sala
            </div>
            <div class="room-code-value">${escapeHtml(lobby.roomCode)}</div>
            <div class="qr-frame" aria-label="Código QR de invitación">${qrSvg}</div>
            <button type="button" class="btn btn-sm" id="btn-copy-room-link" style="width:100%;">
              ${playState.copyFeedback ? 'Enlace copiado' : 'Copiar enlace directo'}
            </button>
            <div style="font-size:11px; color:var(--text-subtle); word-break:break-all; line-height:1.35;">
              Escanea desde el móvil o comparte el enlace con ?room=${escapeHtml(lobby.roomCode)}
            </div>
          </aside>
        </div>
      </div>
    </div>
  `;

  bindUtilityBar(container, shell);

  container.querySelector('#btn-host-cancel')!.addEventListener('click', () => {
    abortActivePlaySession(playState);
    playState.screen = 'home';
    rerender();
  });

  container.querySelector<HTMLInputElement>('#host-name')!.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLInputElement).value.trim() || 'Anfitrión';
    playState.hostName = val;
    manager.updateHostProfile(val, hostSlot.characterId);
  });

  container.querySelector<HTMLSelectElement>('#host-player-count')!.addEventListener('change', (ev) => {
    const n = Number((ev.target as HTMLSelectElement).value);
    playState.playerCount = n;
    manager.setPlayerCount(n);
  });

  container.querySelector<HTMLSelectElement>('#host-char')!.addEventListener('change', (ev) => {
    const cid = (ev.target as HTMLSelectElement).value || undefined;
    manager.updateHostProfile(hostSlot.name, cid);
  });

  container.querySelector<HTMLSelectElement>('#host-speed')!.addEventListener('change', (ev) => {
    const sp = (ev.target as HTMLSelectElement).value as GameSpeed;
    playState.speed = sp;
    manager.setSpeed(sp);
  });

  container.querySelector('#btn-copy-room-link')!.addEventListener('click', () => {
    void navigator.clipboard?.writeText(shareUrl);
    playState.copyFeedback = true;
    rerender();
    setTimeout(() => {
      playState.copyFeedback = false;
      if (playState.screen === 'host_lobby') rerender();
    }, 1800);
  });

  container.querySelector('#btn-host-start')!.addEventListener('click', () => {
    playState.screen = 'playing';
    const localController: DecisionController = {
      request: <K extends DecisionRequest['kind']>(
        _req: Extract<DecisionRequest, { kind: K }>,
      ): Promise<DecisionResponseMap[K]> => {
        return new Promise<DecisionResponseMap[K]>((resolve) => {
          playState.pendingResolve = (val) => resolve(val as DecisionResponseMap[K]);
        });
      },
    };
    const seed = `sala-${lobby.roomCode}-${Date.now()}`;
    void manager
      .startGame(data, seed, localController, (hostSnapshot) => {
        playState.snapshot = hostSnapshot;
        if (playState.logDrawerOpen) {
          playState.lastSeenLogCount = hostSnapshot.logs.length;
        }
        rerender();
      })
      .catch((err) => {
        playState.errorMessage = err instanceof Error ? err.message : String(err);
        rerender();
      });
    // Expose host session reference for step button / speed
    playState.session = manager.getSession();
    rerender();
  });

  // Unused texts param silence if needed
  void texts;
}

/* ============================================================================
 * 4. GUEST JOIN & WAITING LOBBY SCREEN
 * ============================================================================ */
function renderJoinRoomScreen(
  container: HTMLElement,
  data: GameData,
  _texts: CardTextsData | null,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
  rerender: () => void,
): void {
  const charMap = new Map(data.characters.map((c) => [c.id, c.name]));

  if (playState.joinStatus === 'connected' && playState.lobbyState) {
    const lobby = playState.lobbyState;
    container.innerHTML = `
      ${renderUtilityBar(shell)}
      <div class="lobby-shell">
        <div class="panel-surface">
          <div class="panel-header-row">
            <div>
              <h2 class="panel-title">Sala ${escapeHtml(lobby.roomCode)}</h2>
              <p style="margin:4px 0 0; font-size:13px; color:var(--text-muted);">
                Conectado como <strong>${escapeHtml(playState.guestName)}</strong>. Esperando a que el anfitrión inicie la partida.
              </p>
            </div>
            <button type="button" class="btn-ghost" id="btn-guest-leave">Salir de la sala</button>
          </div>

          <div class="setup-grid" style="margin-bottom:16px;">
            <div class="form-group">
              <label for="guest-char-lobby">Tu Personaje</label>
              <select id="guest-char-lobby" class="select">
                <option value="" ${!playState.guestCharacterId ? 'selected' : ''}>Aleatorio</option>
                ${data.characters
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.id)}" ${playState.guestCharacterId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="lobby-slots-list">
            ${lobby.slots
              .map((s) => {
                const charTxt = s.characterId ? charMap.get(s.characterId) ?? s.characterId : 'Aleatorio';
                const dotCls = s.kind === 'bot' ? 'bot' : s.connected ? 'online' : 'offline';
                return `
                  <div class="lobby-slot-row ${s.kind !== 'bot' ? 'slot-human' : ''}">
                    <div style="display:flex; align-items:center; gap:9px;">
                      <span class="status-dot ${dotCls}"></span>
                      ${renderPawnDot(s.seatId)}
                      <div>
                        <div style="font-weight:700; font-size:13px;">${escapeHtml(s.name)}</div>
                        <div style="font-size:11px; color:var(--text-muted);">Personaje: ${escapeHtml(charTxt)}</div>
                      </div>
                    </div>
                    <span class="badge">${s.kind === 'host' ? 'Anfitrión' : s.kind === 'guest' ? 'Jugador' : 'Bot'}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    bindUtilityBar(container, shell);

    container.querySelector('#btn-guest-leave')!.addEventListener('click', () => {
      abortActivePlaySession(playState);
      playState.screen = 'home';
      rerender();
    });

    container.querySelector<HTMLSelectElement>('#guest-char-lobby')!.addEventListener('change', (ev) => {
      const cid = (ev.target as HTMLSelectElement).value;
      playState.guestCharacterId = cid;
      playState.guestClient?.updateProfile(playState.guestName, cid || undefined);
    });
    return;
  }

  container.innerHTML = `
    ${renderUtilityBar(shell)}
    <div class="setup-shell" style="max-width:560px;">
      <div class="panel-surface">
        <div class="panel-header-row">
          <div>
            <h2 class="panel-title">Unirse a una sala</h2>
            <p style="margin:4px 0 0; font-size:13px; color:var(--text-muted);">
              Introduce el código del anfitrión. Si perdiste conexión, usa el mismo nombre para recuperar tu asiento.
            </p>
          </div>
          <button type="button" class="btn-ghost" id="btn-join-back">&larr; Volver</button>
        </div>

        ${playState.joinError ? `<div class="alert alert-danger" style="margin-bottom:14px;">${escapeHtml(playState.joinError)}</div>` : ''}

        <div style="display:flex; flex-direction:column; gap:14px;">
          <div class="form-group">
            <label for="join-code">Código de sala (ej. PL-7K4M)</label>
            <input id="join-code" class="input" type="text" placeholder="PL-XXXX" value="${escapeHtml(playState.joinRoomCode)}" style="font-family:var(--font-mono); font-size:16px; text-transform:uppercase; letter-spacing:0.08em;" />
          </div>

          <div class="form-group">
            <label for="join-name">Tu nombre</label>
            <input id="join-name" class="input" type="text" maxlength="20" placeholder="Ej. Laura" value="${escapeHtml(playState.guestName)}" />
          </div>

          <div class="form-group">
            <label for="join-char">Personaje preferido (opcional)</label>
            <select id="join-char" class="select">
              <option value="" ${!playState.guestCharacterId ? 'selected' : ''}>Aleatorio</option>
              ${data.characters
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${playState.guestCharacterId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
                )
                .join('')}
            </select>
          </div>

          <button type="button" class="btn btn-primary" id="btn-join-connect" ${playState.joinStatus === 'connecting' ? 'disabled' : ''} style="padding:10px 18px; font-size:14px;">
            ${playState.joinStatus === 'connecting' ? 'Conectando a la sala...' : 'Entrar en la sala'}
          </button>
        </div>
      </div>
    </div>
  `;

  bindUtilityBar(container, shell);

  container.querySelector('#btn-join-back')!.addEventListener('click', () => {
    abortActivePlaySession(playState);
    playState.screen = 'home';
    rerender();
  });

  container.querySelector<HTMLInputElement>('#join-code')!.addEventListener('input', (ev) => {
    playState.joinRoomCode = (ev.target as HTMLInputElement).value;
  });

  container.querySelector<HTMLInputElement>('#join-name')!.addEventListener('input', (ev) => {
    playState.guestName = (ev.target as HTMLInputElement).value;
  });

  container.querySelector<HTMLSelectElement>('#join-char')!.addEventListener('change', (ev) => {
    playState.guestCharacterId = (ev.target as HTMLSelectElement).value;
  });

  container.querySelector('#btn-join-connect')!.addEventListener('click', () => {
    const code = normalizeRoomCode(playState.joinRoomCode);
    const name = playState.guestName.trim();
    if (!code || code.length < 4) {
      playState.joinError = 'Introduce un código de sala válido (ej. PL-7K4M).';
      rerender();
      return;
    }
    if (!name) {
      playState.joinError = 'Escribe tu nombre para identificarte en la mesa.';
      rerender();
      return;
    }

    playState.joinRoomCode = code;
    playState.joinError = null;
    playState.joinStatus = 'connecting';
    rerender();

    if (playState.guestClient) {
      playState.guestClient.destroy();
    }

    const client = new GuestRoomClient(data, {
      onConnected: (_seatId, lobby) => {
        playState.joinStatus = 'connected';
        playState.lobbyState = lobby;
        playState.joinError = null;
        rerender();
      },
      onLobbyChange: (lobby) => {
        playState.lobbyState = lobby;
        rerender();
      },
      onSnapshot: (snapshot) => {
        playState.snapshot = snapshot;
        playState.screen = 'playing';
        if (playState.logDrawerOpen) {
          playState.lastSeenLogCount = snapshot.logs.length;
        }
        rerender();
      },
      onError: (msg) => {
        playState.joinStatus = 'idle';
        playState.joinError = msg;
        rerender();
      },
      onDisconnected: (reason) => {
        playState.joinStatus = 'idle';
        playState.joinError = reason;
        if (playState.screen === 'playing') {
          playState.screen = 'join_room';
        }
        rerender();
      },
    });

    playState.guestClient = client;
    client.connect(code, name, playState.guestCharacterId || undefined);
  });
}

/* ============================================================================
 * 5. ACTIVE TABLETOP SCREEN
 * ============================================================================ */
function renderActiveTabletop(
  container: HTMLElement,
  data: GameData,
  texts: CardTextsData | null,
  playState: PlayTabState,
  shell: PlayShellCallbacks,
  rerender: () => void,
): void {
  const snapshot = playState.snapshot!;
  const { state, pendingDecision, activePlayerId, waitingForStep } = snapshot;
  const human = state.players.find((p) => p.id === snapshot.humanPlayerId) ?? state.players[0];
  const rivals = state.players.filter((p) => p.id !== human.id);
  const sfThresh = getPlayerSfThreshold(state, human);
  const handLimit = getHandLimit(state, human);

  const isCardPhase = pendingDecision?.kind === 'card_phase';
  const discardRatio = isCardPhase ? pendingDecision.discardRatio : 2;
  const unreadLogs = Math.max(0, snapshot.logs.length - playState.lastSeenLogCount);

  // Live score estimator using real engine scoring
  const liveScore =
    snapshot.phase !== 'draft' && human.dream.id !== '__hidden__'
      ? evaluatePlayerScore(state, human, human.resources, state.pacts)
      : null;

  const isHost = playState.mpRole === 'host' && playState.hostManager !== null;
  const isGuest = playState.mpRole === 'guest';
  const roomBadge =
    playState.lobbyState?.roomCode
      ? `<span class="badge badge-accent" style="font-family:var(--font-mono);">Sala ${escapeHtml(playState.lobbyState.roomCode)}</span>`
      : '';

  const showWaitingBanner =
    snapshot.phase !== 'finished' &&
    snapshot.waitingForPlayerLabel !== null &&
    pendingDecision === null;

  // Compact Rivals Strip
  const rivalsHtml = rivals
    .map((r) => {
      const rThresh = getPlayerSfThreshold(state, r);
      const isTurn = activePlayerId === r.id;
      const pactsCount = state.pacts.filter((p) => p.members.includes(r.id)).length;
      const hCount = getHandCount(snapshot, r);
      return `
        <button type="button" class="rival-card ${isTurn ? 'active-turn' : ''}" data-inspect-rival="${r.id}">
          <div class="rival-header">
            <div class="rival-name-row">
              <img class="char-avatar-sm" src="${getCardArtUrl(r.character.id)}" alt="${escapeHtml(r.character.name)}" loading="lazy" />
              ${renderPawnDot(r.id, undefined, isTurn)}
              <div style="min-width:0;">
                <div style="font-weight:700; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(r.label)}</div>
                <div class="rival-char-sub">${escapeHtml(r.character.name)}</div>
              </div>
            </div>
            ${isTurn ? '<span class="badge badge-accent">Turno</span>' : ''}
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:4px;">
            ${renderResourcePills(r.resources, rThresh)}
          </div>
          <div class="rival-meta-row tabular-nums">
            <span>Mano: <strong>${hCount}</strong></span>
            <span>Hitos: <strong>${r.hitos.length}/${data.config.max_hitos_per_player ?? 4}</strong></span>
            <span>Pactos: <strong>${pactsCount}</strong></span>
          </div>
        </button>
      `;
    })
    .join('');

  // Hand & Card Phase logic
  const selectedCards = playState.selectedCardUids
    .map((uid) => human.hand.find((c) => c.uid === uid))
    .filter((c): c is CardInstance => Boolean(c));

  const firstSelected = selectedCards[0] ?? null;
  const comboCompatibleSet =
    isCardPhase && !playState.discardMode && firstSelected
      ? getComboCompatibleUids(state, human, firstSelected)
      : new Set<string>();

  let cardPhaseBarHtml = '';
  if (isCardPhase) {
    const canPlaySingle = !playState.discardMode && selectedCards.length === 1;
    const canPlayCombo =
      !playState.discardMode && isValidComboSelection(state, human, selectedCards);
    const canConfirmDiscard = playState.discardMode && selectedCards.length === discardRatio;

    const coachWarning =
      human.character.id === 'coach_linkedin'
        ? `<span class="badge badge-warn">Coach: pasar te cuesta -1 Salud Mental</span>`
        : '';

    cardPhaseBarHtml = `
      <div class="decision-bar">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <div>
            <strong style="font-size:14px;">Tu Fase de Cartas</strong>
            <span style="font-size:12px; color:var(--text-muted); margin-left:8px;">
              ${
                playState.discardMode
                  ? `Selecciona ${discardRatio} ${discardRatio === 1 ? 'carta' : 'cartas'} para descartar y robar 1.`
                  : 'Selecciona 1 carta para jugar, o 2–3 cartas jugables del mismo bloque/color (Oportunidades, Perrerías, etc.) para un Combo.'
              }
            </span>
          </div>
          ${coachWarning}
        </div>
        <div class="action-buttons" style="display:flex; flex-wrap:wrap; gap:8px;">
          ${
            !playState.discardMode
              ? `
                <button type="button" class="btn btn-primary" id="btn-cp-play-single" ${canPlaySingle ? '' : 'disabled'}>
                  Jugar carta seleccionada
                </button>
                <button type="button" class="btn btn-primary" id="btn-cp-play-combo" ${canPlayCombo ? '' : 'disabled'}>
                  Jugar Combo (${selectedCards.length} cartas${selectedCards.length === 3 ? ' +1 robo' : ''})
                </button>
                <button type="button" class="btn" id="btn-cp-discard-mode" ${human.hand.length >= discardRatio ? '' : 'disabled'}>
                  Descartar ${discardRatio}:1 para robar
                </button>
              `
              : `
                <button type="button" class="btn btn-primary" id="btn-cp-confirm-discard" ${canConfirmDiscard ? '' : 'disabled'}>
                  Confirmar descarte (${selectedCards.length}/${discardRatio})
                </button>
                <button type="button" class="btn" id="btn-cp-cancel-discard">Cancelar descarte</button>
              `
          }
          ${
            pendingDecision.canUseHuerto
              ? `<button type="button" class="btn" id="btn-cp-huerto" ${selectedCards.length === 1 ? '' : 'disabled'}>Huerto urbano (descarta 1 -> +1 SF)</button>`
              : ''
          }
          ${
            pendingDecision.canUseCriptobro
              ? `<button type="button" class="btn" id="btn-cp-criptobro">Usar El Criptobro</button>`
              : ''
          }
          <button type="button" class="btn" id="btn-cp-pass">Pasar</button>
        </div>
      </div>
    `;
  }

  const inlineDecisionHtml =
    pendingDecision && !isModalDecision(pendingDecision) && pendingDecision.kind !== 'card_phase'
      ? `<div class="decision-bar">${renderInlineDecisionPanel(pendingDecision, texts)}</div>`
      : '';

  const dreamEntry = texts?.secret_dreams?.[human.dream.id];
  const humanHandHtml =
    human.hand.length > 0
      ? human.hand
          .map((c) => {
            const isSel = playState.selectedCardUids.includes(c.uid);
            const isCompat = comboCompatibleSet.has(c.uid);
            const isDimmed =
              isCardPhase &&
              !playState.discardMode &&
              selectedCards.length >= 1 &&
              !isSel &&
              !isCompat;
            return renderPlayingCard(c, texts, {
              selectable: isCardPhase,
              selected: isSel,
              comboCompatible: isCompat,
              unplayable: isDimmed,
              showZoom: true,
            });
          })
          .join('')
      : '<div style="font-size:12.5px; color:var(--text-muted);">No tienes cartas en la mano.</div>';

  const finalScoresHtml =
    snapshot.phase === 'finished' && snapshot.finalScores
      ? renderFinalScorePanel(snapshot, texts)
      : '';

  const activeSpeed = playState.session?.speed ?? playState.speed;

  // Mobile tab visibility classes
  const clsTable = playState.mobileTab === 'table' ? '' : 'mobile-section-hidden';
  const clsHand = playState.mobileTab === 'hand' ? '' : 'mobile-section-hidden';
  const clsRivals = playState.mobileTab === 'rivals' ? '' : 'mobile-section-hidden';

  container.innerHTML = `
    <header class="table-topbar">
      <div class="topbar-left">
        <button type="button" class="btn-ghost" id="btn-exit-table" title="Volver al inicio">&larr; Inicio</button>
        ${renderAgeBar(state)}
        ${roomBadge}
      </div>

      <div class="topbar-right">
        ${
          !isGuest
            ? `
              <div class="speed-control-group" role="group" aria-label="Velocidad de bots">
                <button type="button" class="speed-btn ${activeSpeed === 'step' ? 'active' : ''}" data-set-speed="step">Paso a paso</button>
                <button type="button" class="speed-btn ${activeSpeed === 'slow' ? 'active' : ''}" data-set-speed="slow">Lento</button>
                <button type="button" class="speed-btn ${activeSpeed === 'normal' ? 'active' : ''}" data-set-speed="normal">Normal</button>
                <button type="button" class="speed-btn ${activeSpeed === 'fast' ? 'active' : ''}" data-set-speed="fast">Rápido</button>
              </div>
            `
            : ''
        }
        ${
          isHost
            ? `<button type="button" class="btn-ghost" id="btn-host-manage-players">Sala / Bots</button>`
            : ''
        }
        <button type="button" class="btn-ghost" id="btn-toggle-log-drawer">
          Registro
          ${unreadLogs > 0 && !playState.logDrawerOpen ? `<span class="log-unread-badge">${unreadLogs}</span>` : ''}
        </button>
        <button type="button" class="btn-ghost" id="btn-play-theme">
          ${shell.theme === 'dark' ? 'Oscuro' : 'Claro'}
        </button>
        <button type="button" class="btn-ghost" id="btn-open-simulator">Simulador</button>
      </div>
    </header>

    ${
      showWaitingBanner
        ? `
          <div class="waiting-banner">
            <span class="pulse-dot"></span>
            <span>Esperando decisión de <strong>${escapeHtml(snapshot.waitingForPlayerLabel!)}</strong>...</span>
          </div>
        `
        : ''
    }

    <div class="tabletop-container">
      ${playState.errorMessage ? `<div class="alert alert-danger">${escapeHtml(playState.errorMessage)}</div>` : ''}
      ${finalScoresHtml}
      ${inlineDecisionHtml}
      ${
        isCardPhase && playState.mobileTab !== 'hand'
          ? `
            <div class="decision-bar mobile-only-bar" style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
              <strong style="font-size:13px;">Es tu Fase de Cartas</strong>
              <button type="button" class="btn btn-primary btn-sm" id="btn-mobile-goto-hand">Ir a Mi Mano (${human.hand.length})</button>
            </div>
          `
          : ''
      }

      <section class="rivals-strip ${clsRivals}" aria-label="Rivales">
        ${rivalsHtml}
      </section>

      <section class="${clsTable}" style="display:flex; flex-direction:column; gap:12px;">
        ${renderPerimeterBoard(snapshot, texts)}
      </section>

      <section class="${clsHand}" style="display:flex; flex-direction:column; gap:12px;">
        ${cardPhaseBarHtml}

        <div class="human-area">
          <div class="human-panel">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
              <div style="display:flex; align-items:center; gap:8px;">
                <img class="char-avatar-md" src="${getCardArtUrl(human.character.id)}" alt="${escapeHtml(human.character.name)}" loading="lazy" />
                ${renderPawnDot(human.id, undefined, activePlayerId === human.id)}
                <div>
                  <div style="font-weight:700; font-size:14px;">${escapeHtml(human.label)}</div>
                  <div class="editorial-title" style="font-size:12.5px; color:var(--text-muted);">${escapeHtml(human.character.name)}</div>
                </div>
              </div>
              <button type="button" class="btn-ghost" id="btn-inspect-own-char" style="padding:4px 8px; font-size:11px;">${svgZoom(12)} Ficha</button>
            </div>

            <div class="human-res-grid">
              ${renderHumanResTile('D', 'Dinero', human.resources.D, false)}
              ${renderHumanResTile('TL', 'Tiempo Libre', human.resources.TL, false)}
              ${renderHumanResTile('SM', 'Salud Mental', human.resources.SM, false)}
              ${renderHumanResTile('SF', `Salud Física (/${sfThresh})`, human.resources.SF, human.resources.SF < sfThresh)}
            </div>

            <div style="border-top:1px solid var(--border); padding-top:8px;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px;">
                <span style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted);">Sueño Secreto</span>
                <div style="display:flex; gap:4px;">
                  ${
                    playState.dreamVisible
                      ? `<button type="button" class="btn-ghost" id="btn-inspect-own-dream" style="padding:2px 6px; font-size:11px;" title="Ampliar Sueño Secreto">${svgZoom(12)}</button>`
                      : ''
                  }
                  <button type="button" class="btn-ghost" id="btn-toggle-dream" style="padding:2px 7px; font-size:11px;">
                    ${svgEye(playState.dreamVisible, 12)} ${playState.dreamVisible ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
              </div>
              ${
                playState.dreamVisible
                  ? `
                    <div class="dream-mini-row">
                      <img class="dream-mini-thumb" src="${getCardArtUrl(human.dream.id)}" alt="${escapeHtml(human.dream.name)}" loading="lazy" />
                      <div style="min-width:0; flex:1;">
                        <div class="editorial-title" style="font-weight:700; font-size:13.5px;">${escapeHtml(human.dream.name)}</div>
                        <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px; line-height:1.35;">${escapeHtml(dreamEntry?.mechanic ?? '')}</div>
                      </div>
                    </div>
                  `
                  : `<div style="font-size:11.5px; color:var(--text-subtle);">Oculto para mantener la privacidad en pantalla.</div>`
              }
            </div>

            ${
              liveScore
                ? `
                  <div class="score-estimator-box">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                      <span style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted);">Estimación actual</span>
                      <button type="button" class="btn-ghost" id="btn-toggle-estimator" style="padding:2px 7px; font-size:11px;">
                        ${playState.estimatorVisible ? 'Ocultar' : 'Mostrar'}
                      </button>
                    </div>
                    ${
                      playState.estimatorVisible
                        ? `
                          <div style="display:flex; align-items:baseline; justify-content:space-between; gap:8px;">
                            <strong class="tabular-nums" style="font-size:20px; color:var(--accent);">${liveScore.totalScore} puntos</strong>
                            <span class="badge ${liveScore.objectiveMet ? 'badge-ok' : ''}">
                              ${liveScore.objectiveMet ? `Objetivo +${liveScore.objectiveBonusPoints}` : 'Objetivo pendiente'}
                            </span>
                          </div>
                          <div class="tabular-nums" style="font-size:11px; color:var(--text-muted);">
                            Recursos: ${liveScore.resourcePoints} · Hitos: ${liveScore.hitosPointsFinal} · Penalización Salud Física: ${liveScore.sfPenaltyFinal > 0 ? `-${liveScore.sfPenaltyFinal}` : '0'}
                          </div>
                        `
                        : `<div style="font-size:11px; color:var(--text-subtle);">Oculto (sin pistas).</div>`
                    }
                  </div>
                `
                : ''
            }

            <div style="border-top:1px solid var(--border); padding-top:8px;">
              <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted); margin-bottom:4px;">
                Tus Hitos (${human.hitos.length}/${data.config.max_hitos_per_player ?? 4})
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:4px;">
                ${renderPlayerHitosBadges(human, texts)}
              </div>
            </div>

            <div style="border-top:1px solid var(--border); padding-top:8px;">
              <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-muted); margin-bottom:4px;">
                Tus Pactos
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:4px;">
                ${renderPlayerPactsCompact(state, human)}
              </div>
            </div>
          </div>

          <div class="hand-panel">
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <strong style="font-size:14px;">Tu Mano</strong>
              <span class="badge tabular-nums">${human.hand.length}/${handLimit} cartas</span>
            </div>
            <div class="hand-cards-row">
              ${humanHandHtml}
            </div>
          </div>
        </div>
      </section>
    </div>

    ${playState.logDrawerOpen ? renderLogDrawer(snapshot) : ''}
    ${playState.zoomCard ? renderZoomCardModal(playState.zoomCard, texts) : ''}
    ${playState.inspectRivalId !== null ? renderRivalDetailModal(snapshot, playState.inspectRivalId, texts) : ''}
    ${playState.inspectHitoId !== null ? renderHitoDetailModal(data, playState.inspectHitoId, texts) : ''}
    ${playState.inspectSpaceNum !== null ? renderSpaceDetailModal(data, playState.inspectSpaceNum) : ''}
    ${playState.inspectEventId !== null ? renderEventDetailModal(data, playState.inspectEventId, texts) : ''}
    ${playState.inspectPactId !== null ? renderPactDetailModal(data, playState.inspectPactId, texts) : ''}
    ${playState.inspectOwnChar ? renderOwnCharacterModal(human, texts) : ''}
    ${playState.inspectOwnDream ? renderOwnDreamModal(human, texts) : ''}
    ${playState.showHostPlayersModal && isHost ? renderHostPlayersModal(playState.lobbyState!) : ''}
    <div id="play-modal-host"></div>

    <nav class="mobile-bottom-nav" aria-label="Navegación móvil">
      <button type="button" class="mobile-nav-btn ${playState.mobileTab === 'table' ? 'active' : ''}" data-mobile-tab="table">Mesa</button>
      <button type="button" class="mobile-nav-btn ${playState.mobileTab === 'hand' ? 'active' : ''}" data-mobile-tab="hand">Mi Mano (${human.hand.length})</button>
      <button type="button" class="mobile-nav-btn ${playState.mobileTab === 'rivals' ? 'active' : ''}" data-mobile-tab="rivals">Rivales</button>
      <button type="button" class="mobile-nav-btn ${playState.logDrawerOpen ? 'active' : ''}" data-mobile-tab="log">
        Log ${unreadLogs > 0 ? `(${unreadLogs})` : ''}
      </button>
    </nav>
  `;

  bindUtilityBar(container, shell);

  // Top bar actions
  container.querySelector('#btn-exit-table')!.addEventListener('click', () => {
    abortActivePlaySession(playState);
    playState.screen = 'home';
    rerender();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-set-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sp = btn.dataset.setSpeed as GameSpeed;
      playState.speed = sp;
      playState.session?.setSpeed(sp);
      playState.hostManager?.setSpeed(sp);
      rerender();
    });
  });

  container.querySelector('#btn-host-manage-players')?.addEventListener('click', () => {
    playState.showHostPlayersModal = true;
    rerender();
  });

  container.querySelector('#btn-toggle-log-drawer')!.addEventListener('click', () => {
    playState.logDrawerOpen = !playState.logDrawerOpen;
    if (playState.logDrawerOpen) {
      playState.lastSeenLogCount = snapshot.logs.length;
    }
    rerender();
  });

  // Mobile bottom nav
  container.querySelectorAll<HTMLButtonElement>('[data-mobile-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.mobileTab as MobileTab;
      if (tab === 'log') {
        playState.logDrawerOpen = true;
        playState.lastSeenLogCount = snapshot.logs.length;
      } else {
        playState.mobileTab = tab;
        playState.logDrawerOpen = false;
      }
      rerender();
    });
  });

  // Step-by-step button & Spacebar
  const stepBtn = container.querySelector<HTMLButtonElement>('#btn-next-step');
  if (stepBtn && waitingForStep) {
    stepBtn.addEventListener('click', () => {
      playState.session?.advanceStep();
    });
  }
  if (waitingForStep && !pendingDecision && !playState.zoomCard && playState.inspectRivalId === null) {
    activeKeydownHandler = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        playState.session?.advanceStep();
      }
    };
    window.addEventListener('keydown', activeKeydownHandler);
  }

  // Human panel toggles
  container.querySelector('#btn-toggle-dream')?.addEventListener('click', () => {
    playState.dreamVisible = !playState.dreamVisible;
    rerender();
  });

  container.querySelector('#btn-toggle-estimator')?.addEventListener('click', () => {
    playState.estimatorVisible = !playState.estimatorVisible;
    rerender();
  });

  container.querySelector('#btn-inspect-own-char')?.addEventListener('click', () => {
    playState.inspectOwnChar = true;
    rerender();
  });
  container.querySelector('#btn-inspect-own-dream')?.addEventListener('click', () => {
    playState.inspectOwnDream = true;
    rerender();
  });

  // Rival card inspection
  container.querySelectorAll<HTMLElement>('[data-inspect-rival]').forEach((el) => {
    el.addEventListener('click', () => {
      playState.inspectRivalId = Number(el.dataset.inspectRival);
      rerender();
    });
  });

  // Showcase Hito inspection
  container.querySelectorAll<HTMLElement>('[data-inspect-hito]').forEach((el) => {
    el.addEventListener('click', () => {
      playState.inspectHitoId = el.dataset.inspectHito ?? null;
      rerender();
    });
  });

  // Board space inspection
  container.querySelectorAll<HTMLElement>('[data-inspect-space]').forEach((el) => {
    el.addEventListener('click', () => {
      playState.inspectSpaceNum = Number(el.dataset.inspectSpace);
      rerender();
    });
  });

  // System Event inspection
  container.querySelectorAll<HTMLElement>('[data-inspect-event]').forEach((el) => {
    el.addEventListener('click', () => {
      playState.inspectEventId = el.dataset.inspectEvent ?? null;
      rerender();
    });
  });

  // Pact card inspection
  container.querySelectorAll<HTMLElement>('[data-inspect-pact]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      playState.inspectPactId = el.dataset.inspectPact ?? null;
      rerender();
    });
  });

  // Mobile quick jump to Hand during Card Phase
  container.querySelector('#btn-mobile-goto-hand')?.addEventListener('click', () => {
    playState.mobileTab = 'hand';
    playState.logDrawerOpen = false;
    rerender();
  });

  // Card zoom
  container.querySelectorAll<HTMLButtonElement>('[data-zoom-uid]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const uid = btn.dataset.zoomUid!;
      const found = human.hand.find((c) => c.uid === uid) ?? null;
      playState.zoomCard = found;
      rerender();
    });
  });

  // Close overlays/drawers
  container.querySelector('#btn-close-log-drawer')?.addEventListener('click', () => {
    playState.logDrawerOpen = false;
    rerender();
  });
  container.querySelector('#log-drawer-backdrop')?.addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) {
      playState.logDrawerOpen = false;
      rerender();
    }
  });
  container.querySelectorAll('[data-close-overlay]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      if (el.hasAttribute('data-backdrop') && ev.target !== ev.currentTarget) return;
      playState.zoomCard = null;
      playState.inspectRivalId = null;
      playState.inspectHitoId = null;
      playState.inspectSpaceNum = null;
      playState.inspectEventId = null;
      playState.inspectPactId = null;
      playState.inspectOwnChar = false;
      playState.inspectOwnDream = false;
      playState.showHostPlayersModal = false;
      rerender();
    });
  });

  // Host "Ceder a Bot" buttons inside players modal
  container.querySelectorAll<HTMLButtonElement>('[data-ceder-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const seatId = Number(btn.dataset.cederBot);
      playState.hostManager?.cederABot(seatId);
      playState.showHostPlayersModal = false;
      rerender();
    });
  });

  // Restart / return after game finished
  container.querySelector('#btn-play-again')?.addEventListener('click', () => {
    abortActivePlaySession(playState);
    playState.screen = 'home';
    rerender();
  });

  // Inline decision events
  if (pendingDecision && !isModalDecision(pendingDecision) && pendingDecision.kind !== 'card_phase') {
    bindInlineDecisionEvents(container, pendingDecision, (answer) => {
      resolveDecision(playState, answer);
    });
  }

  // Card phase interactions
  if (isCardPhase) {
    container.querySelectorAll<HTMLElement>('.hand-cards-row [data-card-uid]').forEach((el) => {
      el.addEventListener('click', () => {
        const uid = el.dataset.cardUid!;
        const idx = playState.selectedCardUids.indexOf(uid);
        if (idx >= 0) {
          playState.selectedCardUids.splice(idx, 1);
        } else {
          if (playState.discardMode) {
            if (playState.selectedCardUids.length < discardRatio) {
              playState.selectedCardUids.push(uid);
            }
          } else {
            const card = human.hand.find((c) => c.uid === uid);
            if (!card) return;
            if (playState.selectedCardUids.length === 0) {
              playState.selectedCardUids = [uid];
            } else {
              const first = human.hand.find((c) => c.uid === playState.selectedCardUids[0]);
              const compat = first ? getComboCompatibleUids(state, human, first) : new Set<string>();
              if (first && compat.has(card.uid) && playState.selectedCardUids.length < 3) {
                playState.selectedCardUids.push(uid);
              } else {
                playState.selectedCardUids = [uid];
              }
            }
          }
        }
        rerender();
      });
    });

    container.querySelector('#btn-cp-play-single')?.addEventListener('click', () => {
      if (playState.selectedCardUids.length === 1) {
        resolveDecision(playState, { kind: 'play_single', cardUid: playState.selectedCardUids[0] });
      }
    });

    container.querySelector('#btn-cp-play-combo')?.addEventListener('click', () => {
      if (playState.selectedCardUids.length === 2 || playState.selectedCardUids.length === 3) {
        resolveDecision(playState, { kind: 'play_combo', cardUids: [...playState.selectedCardUids] });
      }
    });

    container.querySelector('#btn-cp-discard-mode')?.addEventListener('click', () => {
      playState.discardMode = true;
      playState.selectedCardUids = [];
      rerender();
    });

    container.querySelector('#btn-cp-cancel-discard')?.addEventListener('click', () => {
      playState.discardMode = false;
      playState.selectedCardUids = [];
      rerender();
    });

    container.querySelector('#btn-cp-confirm-discard')?.addEventListener('click', () => {
      if (playState.selectedCardUids.length === discardRatio) {
        resolveDecision(playState, { kind: 'discard_draw', cardUids: [...playState.selectedCardUids] });
      }
    });

    container.querySelector('#btn-cp-huerto')?.addEventListener('click', () => {
      if (playState.selectedCardUids.length === 1) {
        resolveDecision(playState, { kind: 'use_huerto', cardUid: playState.selectedCardUids[0] });
      }
    });

    container.querySelector('#btn-cp-criptobro')?.addEventListener('click', () => {
      resolveDecision(playState, { kind: 'use_criptobro' });
    });

    container.querySelector('#btn-cp-pass')?.addEventListener('click', () => {
      resolveDecision(playState, { kind: 'pass' });
    });
  }

  // Modal decisions (draft, market, board, reactions, etc.)
  if (pendingDecision && isModalDecision(pendingDecision)) {
    const modalHost = container.querySelector<HTMLElement>('#play-modal-host');
    if (modalHost) {
      mountDecisionModal(
        modalHost,
        state,
        pendingDecision,
        texts,
        (answer) => {
          resolveDecision(playState, answer);
        },
        snapshot.playerHandCounts,
      );
    }
  }
}

/* ============================================================================
 * HELPER RENDERERS (DRAWER, DETAIL MODALS, FINAL SCORE)
 * ============================================================================ */
function renderHumanResTile(key: ResourceKey, label: string, val: number, warn: boolean): string {
  return `
    <div class="human-res-tile res-${key} ${warn ? 'sf-warn' : ''}">
      <span class="res-label">${escapeHtml(label)}</span>
      <span class="res-val">${val}</span>
    </div>
  `;
}

function renderLogDrawer(snapshot: InteractiveSessionSnapshot): string {
  const entries = [...snapshot.logs].reverse().slice(0, 140);
  return `
    <div class="log-drawer-backdrop" id="log-drawer-backdrop">
      <aside class="log-drawer" aria-label="Registro de la partida">
        <div class="log-drawer-header">
          <div>
            <strong style="font-size:14px;">Registro cronológico</strong>
            <span class="badge tabular-nums" style="margin-left:6px;">${snapshot.logs.length}</span>
          </div>
          <button type="button" class="btn-ghost" id="btn-close-log-drawer">Cerrar</button>
        </div>
        <div class="log-drawer-body">
          ${entries
            .map(
              (e) => `
              <div class="play-log-entry ph-${escapeHtml(e.phase)}">
                <div style="display:flex; justify-content:space-between; gap:6px; font-size:10.5px; color:var(--text-subtle);">
                  <span>R${e.round} (${e.age} años) · ${escapeHtml(e.actorLabel)}</span>
                  <strong>${escapeHtml(e.action)}</strong>
                </div>
                <div style="margin-top:2px;">${escapeHtml(e.detail)}</div>
              </div>
            `,
            )
            .join('')}
        </div>
      </aside>
    </div>
  `;
}

function renderZoomCardModal(card: CardInstance, texts: CardTextsData | null): string {
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card card-zoom-modal">
        ${renderPlayingCard(card, texts, { selectable: false, showZoom: false })}
        <div style="padding:12px 16px; display:flex; justify-content:flex-end; border-top:1px solid var(--border);">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderRivalDetailModal(
  snapshot: InteractiveSessionSnapshot,
  rivalId: number,
  texts: CardTextsData | null,
): string {
  const rival = snapshot.state.players.find((p) => p.id === rivalId);
  if (!rival) return '';
  const charEntry = texts?.characters?.[rival.character.id];
  const rThresh = getPlayerSfThreshold(snapshot.state, rival);
  const hCount = getHandCount(snapshot, rival);

  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:540px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
          <div style="display:flex; align-items:center; gap:9px;">
            ${renderPawnDot(rival.id)}
            <div>
              <h3 style="margin:0; font-size:17px;">${escapeHtml(rival.label)}</h3>
              <div style="font-size:12.5px; color:var(--text-muted);">${escapeHtml(rival.character.name)}</div>
            </div>
          </div>
          <span class="badge tabular-nums">Mano: ${hCount} cartas</span>
        </div>

        ${charEntry ? `<div class="modal-card-context"><div style="font-size:12px; line-height:1.45;">${escapeHtml(charEntry.mechanic)}</div></div>` : ''}

        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px;">
          ${renderResourcePills(rival.resources, rThresh)}
        </div>

        <div style="margin-bottom:14px;">
          <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:6px;">
            Hitos comprados (${rival.hitos.length}/${snapshot.state.data.config.max_hitos_per_player ?? 4})
          </div>
          ${
            rival.hitos.length > 0
              ? `<div style="display:flex; flex-direction:column; gap:6px;">
                  ${rival.hitos
                    .map((h) => {
                      const entry = texts?.hitos?.[h.id];
                      const isHogar = h.tags.includes('hogar');
                      return `
                        <button type="button" class="owned-hito-chip" data-inspect-hito="${escapeHtml(h.id)}">
                          <div style="display:flex; justify-content:space-between; gap:8px; width:100%;">
                            <strong style="font-size:12.5px;">${escapeHtml(h.name)}</strong>
                            <span style="display:inline-flex; gap:4px; align-items:center;">
                              ${isHogar ? '<span class="badge badge-ok">Hogar</span>' : ''}
                              <span class="badge badge-accent">+${h.pts} pts</span>
                            </span>
                          </div>
                          ${entry ? `<div style="font-size:11.5px; color:var(--text-muted); margin-top:3px; text-align:left;">${escapeHtml(entry.mechanic)}</div>` : ''}
                        </button>
                      `;
                    })
                    .join('')}
                </div>`
              : `<div style="font-size:12px; color:var(--text-subtle);">Aún no ha comprado Hitos.</div>`
          }
        </div>

        <div>
          <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:6px;">Pactos activos</div>
          <div style="display:flex; flex-wrap:wrap; gap:5px;">
            ${renderPlayerPactsCompact(snapshot.state, rival)}
          </div>
        </div>

        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderHitoDetailModal(
  data: GameData,
  hitoId: string,
  texts: CardTextsData | null,
): string {
  const hito: HitoDef | undefined = data.hitos.find((h) => h.id === hitoId);
  if (!hito) return '';
  const entry = texts?.hitos?.[hito.id];
  const isHogar = hito.tags.some((t) => t.toLowerCase() === 'hogar');

  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:460px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
          <h3 class="editorial-title" style="margin:0; font-size:19px;">${escapeHtml(hito.name)}</h3>
          <span style="display:inline-flex; gap:5px; align-items:center;">
            ${isHogar ? `<span class="badge badge-hogar">${svgHogar(11)} Hogar</span>` : ''}
            <span class="badge">Nivel ${hito.level}</span>
          </span>
        </div>
        ${entry?.flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(entry.flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getCardArtUrl(hito.id)}" alt="${escapeHtml(hito.name)}" />
          <span class="hito-pts-badge">+${hito.pts} puntos</span>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin:10px 0;">
          ${renderCostPills(hito.cost)}
        </div>
        ${entry ? `<div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.45;">${escapeHtml(entry.mechanic)}</div>` : ''}
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderSpaceDetailModal(data: GameData, spaceNum: number): string {
  const space = data.board.find((b) => b.number === spaceNum);
  if (!space) return '';
  const flavor = BOARD_SPACE_FLAVORS[space.name] ?? '';
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:460px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
          <h3 class="editorial-title" style="margin:0; font-size:19px;">${space.number}. ${escapeHtml(space.name)}</h3>
          <span class="badge">${space.type === 'corner' ? 'Esquina' : space.type === 'dice' ? 'Dado' : 'Intercambio'}</span>
        </div>
        ${flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getBoardSpaceArtUrl(space.number)}" alt="${escapeHtml(space.name)}" />
        </div>
        <div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.5; margin-top:10px;">
          ${escapeHtml(buildSpaceFullDescription(space))}
        </div>
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderEventDetailModal(
  data: GameData,
  eventId: string,
  texts: CardTextsData | null,
): string {
  const ev = data.system_events.find((e) => e.id === eventId);
  if (!ev) return '';
  const entry = texts?.system_events?.[ev.id];
  const isPos = POSITIVE_SYSTEM_EVENT_IDS.has(ev.id);
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:460px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
          <h3 class="editorial-title" style="margin:0; font-size:19px;">${escapeHtml(ev.name)}</h3>
          <span class="badge ${isPos ? 'badge-ok' : 'badge-danger'}">${isPos ? 'Evento positivo' : 'Evento negativo'}</span>
        </div>
        ${entry?.flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(entry.flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getCardArtUrl(ev.id)}" alt="${escapeHtml(ev.name)}" />
        </div>
        <div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.5; margin-top:10px;">
          ${escapeHtml(entry?.mechanic ?? ev.effect_code)}
        </div>
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderPactDetailModal(
  data: GameData,
  cardId: string,
  texts: CardTextsData | null,
): string {
  const def = data.main_deck.find((c) => c.id === cardId);
  if (!def) return '';
  const entry = texts?.main_deck?.[def.id];
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:460px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
          <h3 class="editorial-title" style="margin:0; font-size:19px;">${escapeHtml(def.name)}</h3>
          <span class="badge badge-ok">Pacto</span>
        </div>
        ${entry?.flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(entry.flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getCardArtUrl(def.id)}" alt="${escapeHtml(def.name)}" />
        </div>
        <div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.5; margin-top:10px;">
          ${escapeHtml(entry?.mechanic ?? '')}
        </div>
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderOwnCharacterModal(human: PlayerState, texts: CardTextsData | null): string {
  const entry = texts?.characters?.[human.character.id];
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:480px;">
        <h3 class="editorial-title" style="margin:0 0 6px; font-size:19px;">${escapeHtml(human.character.name)}</h3>
        ${entry?.flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(entry.flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getCardArtUrl(human.character.id)}" alt="${escapeHtml(human.character.name)}" />
        </div>
        ${entry ? `<div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.5; margin-top:10px;">${escapeHtml(entry.mechanic)}</div>` : ''}
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderOwnDreamModal(human: PlayerState, texts: CardTextsData | null): string {
  const entry = texts?.secret_dreams?.[human.dream.id];
  const is3Plus = (human.dream.min_players ?? 2) >= 3;
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:480px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
          <h3 class="editorial-title" style="margin:0; font-size:19px;">${escapeHtml(human.dream.name)}</h3>
          ${is3Plus ? '<span class="badge badge-danger">3+ jugadores</span>' : '<span class="badge">Sueño Secreto</span>'}
        </div>
        ${entry?.flavor ? `<div class="flavor-text" style="font-size:12px; margin-bottom:8px;">${escapeHtml(entry.flavor)}</div>` : ''}
        <div class="modal-art-frame">
          <img src="${getCardArtUrl(human.dream.id)}" alt="${escapeHtml(human.dream.name)}" />
        </div>
        ${entry ? `<div class="modal-card-context" style="font-size:13px; font-weight:600; line-height:1.5; margin-top:10px;">${escapeHtml(entry.mechanic)}</div>` : ''}
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderHostPlayersModal(lobby: LobbyState): string {
  return `
    <div class="modal-backdrop" data-close-overlay data-backdrop>
      <div class="modal-card" style="max-width:520px;">
        <h3 style="margin:0 0 6px; font-size:17px;">Gestión de sala (${escapeHtml(lobby.roomCode)})</h3>
        <p style="margin:0 0 12px; font-size:12.5px; color:var(--text-muted);">
          Si un invitado abandona la partida, puedes ceder su asiento a un Bot para continuar sin bloqueos.
        </p>
        <div class="lobby-slots-list">
          ${lobby.slots
            .map(
              (s) => `
              <div class="lobby-slot-row ${s.kind !== 'bot' ? 'slot-human' : ''}">
                <div style="display:flex; align-items:center; gap:8px;">
                  <span class="status-dot ${s.kind === 'bot' ? 'bot' : s.connected ? 'online' : 'offline'}"></span>
                  ${renderPawnDot(s.seatId)}
                  <div>
                    <div style="font-weight:700; font-size:13px;">${escapeHtml(s.name)}</div>
                    <div style="font-size:11px; color:var(--text-muted);">${s.kind === 'host' ? 'Anfitrión' : s.kind === 'guest' ? (s.connected ? 'Conectado' : 'Desconectado') : 'Controlado por Bot'}</div>
                  </div>
                </div>
                ${
                  s.kind === 'guest'
                    ? `<button type="button" class="btn btn-sm" data-ceder-bot="${s.seatId}">Ceder a Bot</button>`
                    : ''
                }
              </div>
            `,
            )
            .join('')}
        </div>
        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-close-overlay>Cerrar</button>
        </div>
      </div>
    </div>
  `;
}

function renderFinalScorePanel(
  snapshot: InteractiveSessionSnapshot,
  texts: CardTextsData | null,
): string {
  const scores = snapshot.finalScores ?? [];
  if (scores.length === 0) return '';
  const winner = scores[0];
  const winnerNormal =
    winner.finalResources.D + winner.finalResources.TL + winner.finalResources.SM;
  const coWinners = scores.filter(
    (sc) =>
      sc.totalScore === winner.totalScore &&
      sc.hitosCount === winner.hitosCount &&
      sc.finalResources.SF === winner.finalResources.SF &&
      sc.finalResources.D + sc.finalResources.TL + sc.finalResources.SM === winnerNormal,
  );
  const headline =
    coWinners.length > 1
      ? `Victoria compartida: <strong>${coWinners.map((w) => escapeHtml(w.playerLabel)).join(' y ')}</strong> con <strong>${winner.totalScore} puntos</strong>.`
      : `Ganador: <strong>${escapeHtml(winner.playerLabel)}</strong> (${escapeHtml(winner.characterName)}) con <strong>${winner.totalScore} puntos</strong>.`;

  return `
    <div class="panel-surface" style="border-color:var(--accent);">
      <div class="panel-header-row" style="margin-bottom:12px;">
        <div>
          <h2 class="panel-title" style="font-size:22px;">Jubilación (65 años) — Clasificación Final</h2>
          <p style="margin:4px 0 0; font-size:13px; color:var(--text-muted);">
            ${headline}
          </p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-play-again">Volver al inicio</button>
      </div>

      <div style="overflow-x:auto;">
        <table class="data-table tabular-nums">
          <thead>
            <tr>
              <th>Pos.</th>
              <th>Jugador</th>
              <th>Personaje</th>
              <th>Sueño Secreto</th>
              <th>Recursos finales</th>
              <th>Recursos</th>
              <th>Hitos</th>
              <th>Bonus Sueño</th>
              <th>Penalización Salud Física</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            ${scores
              .map((sc, idx) => {
                const dreamEntry = texts?.secret_dreams?.[sc.dreamId];
                const isMe = sc.playerId === snapshot.humanPlayerId;
                const fr = sc.finalResources;
                const normSum = fr.D + fr.TL + fr.SM;
                const isCoWinner = coWinners.some((w) => w.playerId === sc.playerId);
                return `
                  <tr style="${isMe ? 'background:var(--accent-soft);' : ''}">
                    <td><strong>#${isCoWinner ? 1 : idx + 1}</strong></td>
                    <td><strong>${escapeHtml(sc.playerLabel)}</strong></td>
                    <td>
                      <div style="display:inline-flex; align-items:center; gap:6px;">
                        <img class="char-avatar-xs" src="${getCardArtUrl(sc.characterId)}" alt="${escapeHtml(sc.characterName)}" loading="lazy" />
                        <span>${escapeHtml(sc.characterName)}</span>
                      </div>
                    </td>
                    <td title="${escapeHtml(dreamEntry?.mechanic ?? '')}">
                      <div style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <img class="char-avatar-xs" src="${getCardArtUrl(sc.dreamId)}" alt="${escapeHtml(sc.dreamName)}" loading="lazy" />
                        <span>${escapeHtml(sc.dreamName)}</span>
                        <span class="badge ${sc.objectiveMet ? 'badge-ok' : ''}">${sc.objectiveMet ? 'Cumplido' : 'No'}</span>
                      </div>
                    </td>
                    <td>Dinero ${fr.D} · Tiempo Libre ${fr.TL} · Salud Mental ${fr.SM} · Salud Física ${fr.SF} <span class="badge" style="margin-left:3px;">Suma ${normSum}</span></td>
                    <td>${sc.resourcePoints}</td>
                    <td>${sc.hitosPointsFinal} (${sc.hitosCount})</td>
                    <td>+${sc.objectiveBonusPoints}</td>
                    <td style="color:${sc.sfPenaltyFinal > 0 ? 'var(--danger)' : 'var(--text-muted)'};">${sc.sfPenaltyFinal > 0 ? `-${sc.sfPenaltyFinal}` : '0'}</td>
                    <td><strong style="font-size:15px;">${sc.totalScore}</strong></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      <div style="margin-top:10px; font-size:11.5px; color:var(--text-subtle);">
        Criterios de desempate: 1.º Mayor puntuación total · 2.º Más Hitos de Vida · 3.º Mayor Salud Física final · 4.º Mayor suma de recursos normales (Dinero + Tiempo Libre + Salud Mental). Si persiste, victoria compartida.
      </div>
    </div>
  `;
}
