import './styles/tokens.css';
import './styles/layout.css';
import './styles/play.css';
import type { GameData } from './engine/types';
import type { CardTextsData } from './engine/interactive/types';
import { validateGameData } from './engine/validator';
import type { ValidationReport } from './engine/validator';
import {
  cancelActiveBatchWorker,
  createInitialBatchState,
  renderBatchSimTab,
} from './ui/tabs/BatchSimTab';
import {
  createInitialAuditState,
  renderAuditLogTab,
} from './ui/tabs/AuditLogTab';
import {
  createInitialInspectorState,
  renderDataInspectorTab,
} from './ui/tabs/DataInspectorTab';
import {
  abortActivePlaySession,
  createInitialPlayState,
  renderPlayTab,
} from './ui/play/PlayTab';
import { destroyAllCharts } from './ui/components/Charts';
import { normalizeRoomCode } from './net/multiplayer';

type AppMode = 'play' | 'simulator';
type SimTab = 'batch' | 'audit' | 'inspector';

const DEFAULT_JSON_FILE = 'perfect_life_v1.3.3.json';
const CARD_TEXTS_FILE = 'card_texts_v1.3.3.json';

interface AppState {
  mode: AppMode;
  activeSimTab: SimTab;
  theme: 'light' | 'dark';
  sourceLabel: string;
  activeRemoteFile: string;
  data: GameData | null;
  cardTexts: CardTextsData | null;
  report: ValidationReport | null;
  loadError: string | null;
  playState: ReturnType<typeof createInitialPlayState>;
  batchState: ReturnType<typeof createInitialBatchState>;
  auditState: ReturnType<typeof createInitialAuditState>;
  inspectorState: ReturnType<typeof createInitialInspectorState>;
}

const storedTheme = localStorage.getItem('pl_theme') === 'light' ? 'light' : 'dark';
document.documentElement.setAttribute('data-theme', storedTheme);

const initialPlayState = createInitialPlayState();
const urlParams = new URLSearchParams(window.location.search);
const roomParam = urlParams.get('room');
if (roomParam && roomParam.trim()) {
  initialPlayState.screen = 'join_room';
  initialPlayState.joinRoomCode = normalizeRoomCode(roomParam);
}

const appState: AppState = {
  mode: 'play',
  activeSimTab: 'batch',
  theme: storedTheme,
  sourceLabel: DEFAULT_JSON_FILE,
  activeRemoteFile: DEFAULT_JSON_FILE,
  data: null,
  cardTexts: null,
  report: null,
  loadError: null,
  playState: initialPlayState,
  batchState: createInitialBatchState(),
  auditState: createInitialAuditState(),
  inspectorState: createInitialInspectorState(),
};

async function loadCardTexts(): Promise<void> {
  try {
    const resp = await fetch(`./${CARD_TEXTS_FILE}?ts=${Date.now()}`, { cache: 'no-store' });
    if (resp.ok) {
      appState.cardTexts = (await resp.json()) as CardTextsData;
    }
  } catch {
    appState.cardTexts = null;
  }
}

async function loadRemoteJson(filename = appState.activeRemoteFile): Promise<void> {
  appState.loadError = null;
  appState.activeRemoteFile = filename;
  try {
    const [resp] = await Promise.all([
      fetch(`./${filename}?ts=${Date.now()}`, { cache: 'no-store' }),
      appState.cardTexts ? Promise.resolve() : loadCardTexts(),
    ]);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} al cargar ${filename}`);
    }
    const raw = (await resp.json()) as unknown;
    applyLoadedJson(raw, filename);
  } catch (err) {
    appState.loadError =
      err instanceof Error ? err.message : `Error desconocido al cargar ${filename}`;
    renderApp();
  }
}

function applyLoadedJson(raw: unknown, label: string): void {
  cancelActiveBatchWorker();
  abortActivePlaySession(appState.playState);
  const report = validateGameData(raw);
  appState.sourceLabel = label;
  appState.report = report;
  if (report.valid) {
    const data = raw as GameData;
    appState.data = data;
    appState.loadError = null;
    appState.auditState.lastResult = null;
    appState.batchState.summary = null;
    appState.batchState.isRunning = false;
    const maxP = data.meta.players.max;
    const minP = data.meta.players.min;
    appState.batchState.playerCount = Math.min(maxP, Math.max(minP, appState.batchState.playerCount));
    appState.auditState.playerCount = Math.min(maxP, Math.max(minP, appState.auditState.playerCount));
    appState.playState.playerCount = Math.min(maxP, Math.max(minP, appState.playState.playerCount));
  } else {
    appState.data = null;
    appState.loadError = `El JSON seleccionado tiene errores de esquema: ${report.errors.join(' | ')}`;
  }
  renderApp();
}

function openAuditWithSeed(playerCount: number, seed: string): void {
  appState.auditState.playerCount = playerCount;
  appState.auditState.seed = seed;
  appState.auditState.lastResult = null;
  appState.auditState.filterRound = 'all';
  appState.auditState.filterActor = 'all';
  appState.auditState.filterPhase = 'all';
  appState.auditState.searchQuery = '';
  appState.mode = 'simulator';
  appState.activeSimTab = 'audit';
  renderApp();
}

function toggleTheme(): void {
  appState.theme = appState.theme === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', appState.theme);
  localStorage.setItem('pl_theme', appState.theme);
  renderApp();
}

function renderApp(): void {
  destroyAllCharts();
  const root = document.querySelector<HTMLDivElement>('#app');
  if (!root) return;

  const versionLabel = appState.data?.meta.version ? `v${appState.data.meta.version}` : 'v1.3.2';

  if (appState.loadError) {
    root.innerHTML = `<div class="app-shell"><div class="alert alert-danger">${appState.loadError}</div></div>`;
    return;
  }

  if (!appState.data || !appState.report) {
    root.innerHTML = `
      <div class="play-root" style="align-items:center; justify-content:center; padding:40px;">
        <div class="panel-surface" style="text-align:center; max-width:380px;">
          <div style="font-family:var(--font-display); font-size:22px; font-weight:700;">Perfect Life</div>
          <div style="font-size:13px; color:var(--text-muted); margin-top:6px;">Cargando tablero y mazo (${appState.activeRemoteFile})...</div>
        </div>
      </div>
    `;
    return;
  }

  if (appState.mode === 'play') {
    root.innerHTML = `<div id="play-mount" class="play-root"></div>`;
    const mount = root.querySelector<HTMLElement>('#play-mount')!;
    renderPlayTab(mount, appState.data, appState.cardTexts, appState.playState, {
      theme: appState.theme,
      versionLabel,
      onToggleTheme: toggleTheme,
      onOpenSimulator: () => {
        appState.mode = 'simulator';
        renderApp();
      },
    });
    return;
  }

  // Simulator Mode (preserves full Monte Carlo, Audit & Inspector interface)
  root.innerHTML = `
    <div class="app-shell">
      <header class="app-header">
        <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
          <button id="btn-back-to-game" class="btn btn-primary btn-sm" type="button">Volver al juego</button>
          <div>
            <h1 class="brand-title">Perfect Life ${versionLabel} — Simulador</h1>
            <p class="brand-subtitle">Análisis Monte Carlo, Auditoría y Datos</p>
          </div>
        </div>

        <div class="header-controls">
          <select id="select-remote-json" class="select" style="height:29px; font-size:12px;" aria-label="Versión de datos">
            <option value="perfect_life_v1.3.3.json" ${appState.activeRemoteFile === 'perfect_life_v1.3.3.json' ? 'selected' : ''}>perfect_life_v1.3.3.json (v1.3.3)</option>
            <option value="perfect_life_v1.3.2.json" ${appState.activeRemoteFile === 'perfect_life_v1.3.2.json' ? 'selected' : ''}>perfect_life_v1.3.2.json (v1.3.2)</option>
            <option value="perfect_life_v1.3.json" ${appState.activeRemoteFile === 'perfect_life_v1.3.json' ? 'selected' : ''}>perfect_life_v1.3.json (v1.3.1)</option>
            <option value="perfect_life_v1.2.json" ${appState.activeRemoteFile === 'perfect_life_v1.2.json' ? 'selected' : ''}>perfect_life_v1.2.json (v1.2)</option>
            <option value="perfect_life_v1.1.json" ${appState.activeRemoteFile === 'perfect_life_v1.1.json' ? 'selected' : ''}>perfect_life_v1.1.json (v1.1)</option>
            <option value="perfect_life_v1.json" ${appState.activeRemoteFile === 'perfect_life_v1.json' ? 'selected' : ''}>perfect_life_v1.json (v1.0)</option>
          </select>
          <button id="btn-reload-json" class="btn btn-sm" type="button">Recargar JSON</button>
          <label class="btn btn-sm" style="cursor:pointer;">
            Cargar JSON local
            <input id="input-load-json" type="file" accept=".json,application/json" style="display:none;" />
          </label>
          <button id="btn-toggle-theme" class="btn btn-sm" type="button">
            Tema: ${appState.theme === 'light' ? 'Claro' : 'Oscuro'}
          </button>
        </div>
      </header>

      <nav class="tabs-nav" aria-label="Secciones del simulador">
        <button class="tab-btn ${appState.activeSimTab === 'batch' ? 'active' : ''}" data-tab="batch" type="button">
          Simulación masiva
        </button>
        <button class="tab-btn ${appState.activeSimTab === 'audit' ? 'active' : ''}" data-tab="audit" type="button">
          Auditoría (Log de 1 partida)
        </button>
        <button class="tab-btn ${appState.activeSimTab === 'inspector' ? 'active' : ''}" data-tab="inspector" type="button">
          Inspector de datos
        </button>
      </nav>

      <main id="tab-content"></main>
    </div>
  `;

  root.querySelector<HTMLButtonElement>('#btn-back-to-game')!.addEventListener('click', () => {
    appState.mode = 'play';
    renderApp();
  });

  root.querySelector<HTMLButtonElement>('#btn-toggle-theme')!.addEventListener('click', toggleTheme);

  root.querySelector<HTMLSelectElement>('#select-remote-json')!.addEventListener('change', (ev) => {
    const file = (ev.target as HTMLSelectElement).value;
    void loadRemoteJson(file);
  });

  root.querySelector<HTMLButtonElement>('#btn-reload-json')!.addEventListener('click', () => {
    void loadRemoteJson(appState.activeRemoteFile);
  });

  root.querySelector<HTMLInputElement>('#input-load-json')!.addEventListener('change', async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      applyLoadedJson(parsed, `${file.name} (local)`);
    } catch (err) {
      appState.loadError = `No se pudo leer el archivo local: ${err instanceof Error ? err.message : String(err)}`;
      renderApp();
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.activeSimTab = btn.dataset.tab as SimTab;
      renderApp();
    });
  });

  const content = root.querySelector<HTMLElement>('#tab-content')!;
  if (appState.activeSimTab === 'batch') {
    renderBatchSimTab(content, appState.data, appState.batchState, openAuditWithSeed);
  } else if (appState.activeSimTab === 'audit') {
    renderAuditLogTab(content, appState.data, appState.auditState);
  } else {
    renderDataInspectorTab(content, appState.data, appState.report, appState.inspectorState);
  }
}

void loadRemoteJson();
