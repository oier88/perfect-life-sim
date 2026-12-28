import type { GameData } from '../../engine/types';
import type {
  BatchSummary,
  CharacterMetricRow,
  DreamMetricRow,
  HitoMetricRow,
} from '../../analytics/aggregator';
import { downloadSummaryCsv, downloadSummaryJson } from '../../analytics/exporter';
import type { BatchWorkerRequest, BatchWorkerResponse } from '../../worker/batch.worker';
import { renderSortableTable } from '../components/SortableTable';
import type { SortState } from '../components/SortableTable';
import { destroyAllCharts, renderBatchCharts } from '../components/Charts';

export interface BatchTabState {
  playerCount: number;
  gamesCount: number;
  baseSeed: string;
  isRunning: boolean;
  progressCompleted: number;
  progressTotal: number;
  errorMessage: string | null;
  summary: BatchSummary | null;
  charSort: SortState;
  dreamSort: SortState;
  hitoSort: SortState;
}

export function createInitialBatchState(): BatchTabState {
  return {
    playerCount: 4,
    gamesCount: 1000,
    baseSeed: 'balance-v1',
    isRunning: false,
    progressCompleted: 0,
    progressTotal: 0,
    errorMessage: null,
    summary: null,
    charSort: { key: 'winRate', direction: 'desc' },
    dreamSort: { key: 'winRate', direction: 'desc' },
    hitoSort: { key: 'purchaseGameRate', direction: 'desc' },
  };
}

let activeWorker: Worker | null = null;
let currentRunId = 0;

export function cancelActiveBatchWorker(): void {
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function rangeBadge(val: number, min: number, max: number, label: string): string {
  if (val >= min && val <= max) {
    return `<span class="badge badge-ok">En rango (${label})</span>`;
  }
  return `<span class="badge badge-warn">Fuera de rango (${label})</span>`;
}

export function renderBatchSimTab(
  container: HTMLElement,
  data: GameData,
  state: BatchTabState,
  onOpenAuditSeed: (playerCount: number, seed: string) => void,
): void {
  destroyAllCharts();

  const s = state.summary;
  const pctProgress =
    state.progressTotal > 0
      ? Math.min(100, Math.round((state.progressCompleted / state.progressTotal) * 100))
      : 0;

  container.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <div class="field">
          <label for="batch-players">Jugadores</label>
          <select id="batch-players" class="select" ${state.isRunning ? 'disabled' : ''}>
            ${Array.from(
              { length: data.meta.players.max - data.meta.players.min + 1 },
              (_, idx) => data.meta.players.min + idx,
            )
              .map(
                (n) =>
                  `<option value="${n}" ${state.playerCount === n ? 'selected' : ''}>${n} jugadores</option>`,
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <label for="batch-games">Número de partidas</label>
          <select id="batch-games" class="select" ${state.isRunning ? 'disabled' : ''}>
            ${[100, 1000, 5000]
              .map(
                (n) =>
                  `<option value="${n}" ${state.gamesCount === n ? 'selected' : ''}>${n.toLocaleString('es-ES')} partidas</option>`,
              )
              .join('')}
          </select>
        </div>

        <div class="field" style="min-width: 220px;">
          <label for="batch-seed">Semilla aleatoria</label>
          <input id="batch-seed" class="input input-mono" type="text" value="${escapeHtml(state.baseSeed)}" ${state.isRunning ? 'disabled' : ''} />
        </div>

        <button id="batch-random-seed" class="btn" type="button" ${state.isRunning ? 'disabled' : ''}>Nueva semilla</button>

        ${
          state.isRunning
            ? `<button id="batch-cancel" class="btn" type="button">Cancelar</button>`
            : `<button id="batch-run" class="btn btn-primary" type="button">Ejecutar simulación</button>`
        }

        <div style="margin-left:auto; display:flex; gap:8px;">
          <button id="batch-export-csv" class="btn" type="button" ${!s || state.isRunning ? 'disabled' : ''}>Exportar CSV</button>
          <button id="batch-export-json" class="btn" type="button" ${!s || state.isRunning ? 'disabled' : ''}>Exportar JSON</button>
        </div>
      </div>

      ${
        state.isRunning
          ? `
        <div class="progress-wrap">
          <div class="progress-meta">
            <span>Ejecutando en Web Worker: ${state.progressCompleted.toLocaleString('es-ES')} / ${state.progressTotal.toLocaleString('es-ES')} partidas</span>
            <span class="mono">${pctProgress}%</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pctProgress}%;"></div>
          </div>
        </div>
      `
          : ''
      }

      ${
        state.errorMessage
          ? `<div class="alert alert-danger" style="margin-top:12px; margin-bottom:0;">${escapeHtml(state.errorMessage)}</div>`
          : ''
      }
    </div>

    ${
      !s
        ? `
      <div class="card">
        <h2 class="card-title">Panel de análisis de balance listo</h2>
        <p style="color:var(--text-muted); margin:0;">
          Selecciona número de jugadores, tamaño del lote (100, 1.000 o 5.000 partidas) y semilla, y pulsa <strong>Ejecutar simulación</strong> para generar gráficos, tablas ordenables e indicadores de balance de Perfect Life v1.0.
        </p>
      </div>
    `
        : renderBatchResultsHtml(s)
    }
  `;

  // Listeners de controles
  const playersEl = container.querySelector<HTMLSelectElement>('#batch-players')!;
  const gamesEl = container.querySelector<HTMLSelectElement>('#batch-games')!;
  const seedEl = container.querySelector<HTMLInputElement>('#batch-seed')!;

  playersEl.addEventListener('change', () => {
    state.playerCount = Number(playersEl.value);
  });
  gamesEl.addEventListener('change', () => {
    state.gamesCount = Number(gamesEl.value);
  });
  seedEl.addEventListener('input', () => {
    state.baseSeed = seedEl.value;
  });

  container.querySelector<HTMLButtonElement>('#batch-random-seed')?.addEventListener('click', () => {
    const rand = Math.floor(Math.random() * 900000 + 100000);
    state.baseSeed = `lote-${rand}`;
    seedEl.value = state.baseSeed;
  });

  container.querySelector<HTMLButtonElement>('#batch-run')?.addEventListener('click', () => {
    state.playerCount = Number(playersEl.value);
    state.gamesCount = Number(gamesEl.value);
    state.baseSeed = seedEl.value.trim() || 'balance-v1';
    startWorkerSimulation(container, data, state, onOpenAuditSeed);
  });

  container.querySelector<HTMLButtonElement>('#batch-cancel')?.addEventListener('click', () => {
    cancelActiveBatchWorker();
    state.isRunning = false;
    renderBatchSimTab(container, data, state, onOpenAuditSeed);
  });

  container.querySelector<HTMLButtonElement>('#batch-export-csv')?.addEventListener('click', () => {
    if (state.summary) downloadSummaryCsv(state.summary);
  });

  container.querySelector<HTMLButtonElement>('#batch-export-json')?.addEventListener('click', () => {
    if (state.summary) downloadSummaryJson(state.summary);
  });

  if (!s) return;

  // Enlaces directos a Auditoría
  container.querySelectorAll<HTMLButtonElement>('[data-audit-seed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetSeed = btn.dataset.auditSeed!;
      onOpenAuditSeed(s.meta.playerCount, targetSeed);
    });
  });

  // Renderizar gráficos Chart.js
  renderBatchCharts(s, {
    characters: container.querySelector<HTMLCanvasElement>('#chart-characters'),
    dreams: container.querySelector<HTMLCanvasElement>('#chart-dreams'),
    hitos: container.querySelector<HTMLCanvasElement>('#chart-hitos'),
    interaction: container.querySelector<HTMLCanvasElement>('#chart-interaction'),
  });

  // Renderizar las 3 tablas ordenables
  renderCharactersTable(container.querySelector<HTMLElement>('#table-characters')!, s, state);
  renderDreamsTable(container.querySelector<HTMLElement>('#table-dreams')!, s, state);
  renderHitosTable(container.querySelector<HTMLElement>('#table-hitos')!, s, state);
}

function startWorkerSimulation(
  container: HTMLElement,
  data: GameData,
  state: BatchTabState,
  onOpenAuditSeed: (playerCount: number, seed: string) => void,
): void {
  cancelActiveBatchWorker();
  currentRunId += 1;
  const runId = currentRunId;

  state.isRunning = true;
  state.errorMessage = null;
  state.progressCompleted = 0;
  state.progressTotal = state.gamesCount;
  renderBatchSimTab(container, data, state, onOpenAuditSeed);

  const worker = new Worker(new URL('../../worker/batch.worker.ts', import.meta.url), {
    type: 'module',
  });
  activeWorker = worker;

  worker.onmessage = (ev: MessageEvent<BatchWorkerResponse>) => {
    const msg = ev.data;
    if (msg.runId !== currentRunId) return;

    if (msg.type === 'progress') {
      state.progressCompleted = msg.completed;
      state.progressTotal = msg.total;
      const pct = Math.min(100, Math.round((msg.completed / msg.total) * 100));
      const fill = container.querySelector<HTMLElement>('.progress-fill');
      const meta = container.querySelector<HTMLElement>('.progress-meta');
      if (fill && meta) {
        fill.style.width = `${pct}%`;
        meta.innerHTML = `<span>Ejecutando en Web Worker: ${msg.completed.toLocaleString('es-ES')} / ${msg.total.toLocaleString('es-ES')} partidas</span><span class="mono">${pct}%</span>`;
      }
    } else if (msg.type === 'done') {
      state.isRunning = false;
      state.summary = msg.summary;
      cancelActiveBatchWorker();
      renderBatchSimTab(container, data, state, onOpenAuditSeed);
    } else if (msg.type === 'error') {
      state.isRunning = false;
      state.errorMessage = msg.message;
      cancelActiveBatchWorker();
      renderBatchSimTab(container, data, state, onOpenAuditSeed);
    }
  };

  worker.onerror = (err) => {
    state.isRunning = false;
    state.errorMessage = err.message || 'Fallo inesperado en el Web Worker.';
    cancelActiveBatchWorker();
    renderBatchSimTab(container, data, state, onOpenAuditSeed);
  };

  const req: BatchWorkerRequest = {
    type: 'run',
    runId,
    data,
    playerCount: state.playerCount,
    gamesCount: state.gamesCount,
    baseSeed: state.baseSeed,
  };
  worker.postMessage(req);
}

function renderBatchResultsHtml(s: BatchSummary): string {
  const g = s.global;
  const inter = s.interaction;
  const n = s.notableSeeds;

  return `
    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Lote ejecutado</div>
        <div class="kpi-value">${s.meta.gamesCount.toLocaleString('es-ES')} partidas</div>
        <div class="kpi-sub">${s.meta.playerCount}J | ${(s.meta.durationMs / 1000).toFixed(2)} s | Equilibrio: ${s.meta.expectedFairWinRate.toFixed(1)}%</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Hitos / Jugador</div>
        <div class="kpi-value">${g.avgHitosPerPlayer.toFixed(2)}</div>
        <div class="kpi-sub">${rangeBadge(g.avgHitosPerPlayer, 1.8, 2.8, '1,8 - 2,8')}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Penalización SF</div>
        <div class="kpi-value">${g.sfPenaltyRate.toFixed(1)}%</div>
        <div class="kpi-sub">SF final media: ${g.avgFinalSf.toFixed(2)}</div>
        <div class="kpi-sub" style="margin-top:4px;">${rangeBadge(g.sfPenaltyRate, 30, 45, '30% - 45%')}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Puntuación media</div>
        <div class="kpi-value">${g.avgPlayerScore.toFixed(1)} pts</div>
        <div class="kpi-sub">Media ganador: ${g.avgWinningScore.toFixed(1)} pts | Sueños: ${g.overallObjectiveRate.toFixed(1)}%</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Pactos (Creados / N2)</div>
        <div class="kpi-value">${inter.pactsCreatedPerGame.toFixed(2)} / ${inter.pactsLvl2PerGame.toFixed(2)}</div>
        <div class="kpi-sub">Totales: ${inter.pactsCreatedTotal.toLocaleString('es-ES')} / ${inter.pactsLvl2Total.toLocaleString('es-ES')}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Puñaladas / partida</div>
        <div class="kpi-value">${inter.punaladasPerGame.toFixed(2)}</div>
        <div class="kpi-sub">Traición: ${inter.punaladasBetrayalPerGame.toFixed(2)} | Plan B: ${inter.punaladasPlanBPerGame.toFixed(2)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Escudos / Rebotes</div>
        <div class="kpi-value">${inter.shieldsPlayedPerGame.toFixed(2)} / ${inter.reboundsTriggeredPerGame.toFixed(2)}</div>
        <div class="kpi-sub">Totales: ${inter.shieldsPlayedTotal.toLocaleString('es-ES')} / ${inter.reboundsTriggeredTotal.toLocaleString('es-ES')}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Combos (de 2 / de 3)</div>
        <div class="kpi-value">${inter.combos2PerGame.toFixed(2)} / ${inter.combos3PerGame.toFixed(2)}</div>
        <div class="kpi-sub">Rebarajados/partida: ${inter.deckReshufflesPerGame.toFixed(2)}</div>
      </div>
    </div>

    <div class="card" style="padding:12px 16px;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px; font-size:12px;">
        <strong style="color:var(--text-muted); text-transform:uppercase; letter-spacing:0.04em;">Auditar partidas del lote:</strong>
        <button class="btn btn-sm" type="button" data-audit-seed="${escapeHtml(n.firstGameSeed)}">Partida #1 (${escapeHtml(n.firstGameSeed)})</button>
        <button class="btn btn-sm" type="button" data-audit-seed="${escapeHtml(n.highestScoreSeed)}">Máx. puntuación (${n.highestScoreValue} pts)</button>
        <button class="btn btn-sm" type="button" data-audit-seed="${escapeHtml(n.lowestWinnerSeed)}">Mín. ganador (${n.lowestWinnerValue} pts)</button>
      </div>
    </div>

    <div class="charts-grid">
      <div class="card">
        <h2 class="card-title">Tasa de victoria por Personaje (%)</h2>
        <div class="chart-box" style="height: 320px;"><canvas id="chart-characters"></canvas></div>
      </div>
      <div class="card">
        <h2 class="card-title">Sueños Secretos: Victoria (%) vs Cumplimiento (%)</h2>
        <div class="chart-box" style="height: 320px;"><canvas id="chart-dreams"></canvas></div>
      </div>
      <div class="card">
        <h2 class="card-title">Frecuencia de compra de Hitos (% de partidas)</h2>
        <div class="chart-box" style="height: 380px;"><canvas id="chart-hitos"></canvas></div>
      </div>
      <div class="card">
        <h2 class="card-title">Estadísticas de interacción (media por partida)</h2>
        <div class="chart-box" style="height: 380px;"><canvas id="chart-interaction"></canvas></div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">Balance por Personaje (equilibrio teórico: ${s.meta.expectedFairWinRate.toFixed(1)}%)</h2>
      <div id="table-characters"></div>
    </div>

    <div class="card">
      <h2 class="card-title">Balance por Sueño Secreto (objetivo cumplimiento Sección 10: 40% - 65%)</h2>
      <div id="table-dreams"></div>
    </div>

    <div class="card">
      <h2 class="card-title">Frecuencia de compra por Hito de Vida (media global: ${g.avgHitosPerPlayer.toFixed(2)} hitos/jugador)</h2>
      <div id="table-hitos"></div>
    </div>
  `;
}

function renderCharactersTable(
  el: HTMLElement,
  s: BatchSummary,
  state: BatchTabState,
): void {
  const fair = s.meta.expectedFairWinRate;
  const cols = [
    {
      key: 'name',
      label: 'Personaje',
      sortValue: (r: CharacterMetricRow) => r.name,
      renderCell: (r: CharacterMetricRow) => `<strong>${escapeHtml(r.name)}</strong>`,
    },
    {
      key: 'winRate',
      label: 'Tasa Victoria',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.winRate,
      renderCell: (r: CharacterMetricRow) => {
        const diff = r.winRate - fair;
        const cls = Math.abs(diff) <= fair * 0.15 ? 'badge-ok' : diff > 0 ? 'badge-accent' : 'badge-danger';
        return `<span class="badge ${cls}">${r.winRate.toFixed(2)}%</span>`;
      },
    },
    {
      key: 'avgScore',
      label: 'Puntuación Media',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.avgScore,
      renderCell: (r: CharacterMetricRow) => r.avgScore.toFixed(2),
    },
    {
      key: 'minScore',
      label: 'Min / Max',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.maxScore,
      renderCell: (r: CharacterMetricRow) => `${r.minScore} / ${r.maxScore}`,
    },
    {
      key: 'avgHitos',
      label: 'Hitos Media',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.avgHitos,
      renderCell: (r: CharacterMetricRow) => r.avgHitos.toFixed(2),
    },
    {
      key: 'avgFinalSf',
      label: 'SF Media Final',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.avgFinalSf,
      renderCell: (r: CharacterMetricRow) => r.avgFinalSf.toFixed(2),
    },
    {
      key: 'sfPenaltyRate',
      label: '% Penal. SF',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.sfPenaltyRate,
      renderCell: (r: CharacterMetricRow) => `${r.sfPenaltyRate.toFixed(1)}%`,
    },
    {
      key: 'appearances',
      label: 'Partidas',
      align: 'right' as const,
      sortValue: (r: CharacterMetricRow) => r.appearances,
      renderCell: (r: CharacterMetricRow) => r.appearances.toLocaleString('es-ES'),
    },
  ];

  renderSortableTable(el, s.characters, cols, state.charSort, (next) => {
    state.charSort = next;
    renderCharactersTable(el, s, state);
  });
}

function renderDreamsTable(
  el: HTMLElement,
  s: BatchSummary,
  state: BatchTabState,
): void {
  const fair = s.meta.expectedFairWinRate;
  const cols = [
    {
      key: 'name',
      label: 'Sueño Secreto',
      sortValue: (r: DreamMetricRow) => r.name,
      renderCell: (r: DreamMetricRow) => `<strong>${escapeHtml(r.name)}</strong>`,
    },
    {
      key: 'winRate',
      label: 'Tasa Victoria',
      align: 'right' as const,
      sortValue: (r: DreamMetricRow) => r.winRate,
      renderCell: (r: DreamMetricRow) => {
        const diff = r.winRate - fair;
        const cls = Math.abs(diff) <= fair * 0.15 ? 'badge-ok' : diff > 0 ? 'badge-accent' : 'badge-danger';
        return `<span class="badge ${cls}">${r.winRate.toFixed(2)}%</span>`;
      },
    },
    {
      key: 'objectiveRate',
      label: '% Cumplimiento',
      align: 'right' as const,
      sortValue: (r: DreamMetricRow) => r.objectiveRate,
      renderCell: (r: DreamMetricRow) => {
        const cls =
          r.objectiveRate >= 40 && r.objectiveRate <= 65
            ? 'badge-ok'
            : r.objectiveRate > 65
              ? 'badge-warn'
              : 'badge-danger';
        return `<span class="badge ${cls}">${r.objectiveRate.toFixed(1)}%</span>`;
      },
    },
    {
      key: 'avgScore',
      label: 'Puntuación Media',
      align: 'right' as const,
      sortValue: (r: DreamMetricRow) => r.avgScore,
      renderCell: (r: DreamMetricRow) => r.avgScore.toFixed(2),
    },
    {
      key: 'avgObjectiveBonus',
      label: 'Bonus Medio',
      align: 'right' as const,
      sortValue: (r: DreamMetricRow) => r.avgObjectiveBonus,
      renderCell: (r: DreamMetricRow) => `+${r.avgObjectiveBonus.toFixed(2)}`,
    },
    {
      key: 'appearances',
      label: 'Partidas',
      align: 'right' as const,
      sortValue: (r: DreamMetricRow) => r.appearances,
      renderCell: (r: DreamMetricRow) => r.appearances.toLocaleString('es-ES'),
    },
  ];

  renderSortableTable(el, s.dreams, cols, state.dreamSort, (next) => {
    state.dreamSort = next;
    renderDreamsTable(el, s, state);
  });
}

function renderHitosTable(
  el: HTMLElement,
  s: BatchSummary,
  state: BatchTabState,
): void {
  const cols = [
    {
      key: 'name',
      label: 'Hito de Vida',
      sortValue: (r: HitoMetricRow) => r.name,
      renderCell: (r: HitoMetricRow) => `<strong>${escapeHtml(r.name)}</strong>`,
    },
    {
      key: 'level',
      label: 'Nivel',
      align: 'right' as const,
      sortValue: (r: HitoMetricRow) => r.level,
      renderCell: (r: HitoMetricRow) => `N${r.level}`,
    },
    {
      key: 'tags',
      label: 'Etiquetas',
      sortValue: (r: HitoMetricRow) => r.tags.join(','),
      renderCell: (r: HitoMetricRow) =>
        r.tags.length > 0
          ? r.tags.map((t) => `<span class="badge badge-accent">${escapeHtml(t)}</span>`).join(' ')
          : '-',
    },
    {
      key: 'pts',
      label: 'Pts',
      align: 'right' as const,
      sortValue: (r: HitoMetricRow) => r.pts,
      renderCell: (r: HitoMetricRow) => String(r.pts),
    },
    {
      key: 'purchaseGameRate',
      label: 'Frecuencia (% partidas)',
      align: 'right' as const,
      sortValue: (r: HitoMetricRow) => r.purchaseGameRate,
      renderCell: (r: HitoMetricRow) => `<strong>${r.purchaseGameRate.toFixed(1)}%</strong>`,
    },
    {
      key: 'purchasesPerPlayer',
      label: 'Compras / Jugador',
      align: 'right' as const,
      sortValue: (r: HitoMetricRow) => r.purchasesPerPlayer,
      renderCell: (r: HitoMetricRow) => r.purchasesPerPlayer.toFixed(3),
    },
    {
      key: 'totalPurchases',
      label: 'Compras Totales',
      align: 'right' as const,
      sortValue: (r: HitoMetricRow) => r.totalPurchases,
      renderCell: (r: HitoMetricRow) => r.totalPurchases.toLocaleString('es-ES'),
    },
  ];

  renderSortableTable(el, s.hitos, cols, state.hitoSort, (next) => {
    state.hitoSort = next;
    renderHitosTable(el, s, state);
  });
}
