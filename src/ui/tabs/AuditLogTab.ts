import type { AuditLogEntry, AuditPhase, GameData, GameResult, Resources } from '../../engine/types';
import { simulateGame } from '../../engine/simulator';

const PHASE_LABELS: Record<AuditPhase, string> = {
  setup: 'Preparación',
  system: 'Sistema',
  turn_move: 'Movimiento',
  turn_market: 'Mercado',
  turn_board: 'Casilla',
  turn_cards: 'Cartas',
  reaction: 'Reacción',
  turn_end: 'Fin turno',
  scoring: 'Puntuación',
};

export interface AuditTabState {
  playerCount: number;
  seed: string;
  filterRound: string;
  filterActor: string;
  filterPhase: string;
  searchQuery: string;
  lastResult: GameResult | null;
}

export function createInitialAuditState(): AuditTabState {
  return {
    playerCount: 4,
    seed: 'perfect-life-audit-01',
    filterRound: 'all',
    filterActor: 'all',
    filterPhase: 'all',
    searchQuery: '',
    lastResult: null,
  };
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatDiff(before: Resources, after: Resources): string {
  const keys: Array<keyof Resources> = ['D', 'TL', 'SM', 'SF'];
  const parts: string[] = [];
  for (const k of keys) {
    if (before[k] !== after[k]) {
      const delta = after[k] - before[k];
      parts.push(`${k} ${before[k]}->${after[k]} (${delta > 0 ? '+' : ''}${delta})`);
    }
  }
  return parts.join(', ');
}

function formatResCompact(r: Resources): string {
  return `D:${r.D} TL:${r.TL} SM:${r.SM} SF:${r.SF}`;
}

export function renderAuditLogTab(
  container: HTMLElement,
  data: GameData,
  state: AuditTabState,
): void {
  if (!state.lastResult) {
    state.lastResult = simulateGame(data, {
      playerCount: state.playerCount,
      seed: state.seed,
      enableLogs: true,
    });
  }

  const res = state.lastResult;

  const filteredLogs = res.logs.filter((entry) => {
    if (state.filterRound !== 'all') {
      if (state.filterRound === 'setup' && entry.phase !== 'setup') return false;
      if (state.filterRound === 'scoring' && entry.phase !== 'scoring') return false;
      if (/^\d+$/.test(state.filterRound)) {
        if (entry.round !== Number(state.filterRound) || entry.phase === 'setup' || entry.phase === 'scoring') {
          return false;
        }
      }
    }
    if (state.filterActor !== 'all') {
      if (state.filterActor === 'system' && entry.actorId !== null) return false;
      if (/^\d+$/.test(state.filterActor) && entry.actorId !== Number(state.filterActor)) {
        return false;
      }
    }
    if (state.filterPhase !== 'all' && entry.phase !== state.filterPhase) {
      return false;
    }
    if (state.searchQuery.trim() !== '') {
      const q = state.searchQuery.toLowerCase();
      const hay = `${entry.actorLabel} ${entry.action} ${entry.detail}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Agrupar por sección cronológica (Preparación, Ronda 1..8, Puntuación Final)
  const groups = new Map<string, AuditLogEntry[]>();
  for (const entry of filteredLogs) {
    const groupKey =
      entry.phase === 'setup'
        ? 'Preparación inicial'
        : entry.phase === 'scoring'
          ? `Puntuación Final (${data.meta.retirement_age} años)`
          : `Ronda ${entry.round} — ${entry.age} años`;
    const list = groups.get(groupKey) ?? [];
    list.push(entry);
    groups.set(groupKey, list);
  }

  const winner = res.scores[0];
  const m = res.metrics;

  const playerOptions = res.scores
    .slice()
    .sort((a, b) => a.playerId - b.playerId)
    .map(
      (s) =>
        `<option value="${s.playerId}" ${state.filterActor === String(s.playerId) ? 'selected' : ''}>${escapeHtml(s.playerLabel)} (${escapeHtml(s.characterName)})</option>`,
    )
    .join('');

  container.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <div class="field">
          <label for="audit-players">Jugadores</label>
          <select id="audit-players" class="select">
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
        <div class="field" style="min-width: 240px;">
          <label for="audit-seed">Semilla determinista</label>
          <input id="audit-seed" class="input input-mono" type="text" value="${escapeHtml(state.seed)}" />
        </div>
        <button id="audit-random-seed" class="btn" type="button">Nueva semilla</button>
        <button id="audit-run" class="btn btn-primary" type="button">Simular 1 partida</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Ganador</div>
        <div class="kpi-value">${escapeHtml(winner.playerLabel)} (${winner.totalScore} pts)</div>
        <div class="kpi-sub">${escapeHtml(winner.characterName)} | ${escapeHtml(winner.dreamName)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Pactos (N1 / N2)</div>
        <div class="kpi-value">${m.pactsCreated} / ${m.pactsUpgradedLvl2}</div>
        <div class="kpi-sub">Puñaladas: ${m.punaladasBetrayal} traición, ${m.punaladasPlanB} Plan B</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Escudos / Rebotes</div>
        <div class="kpi-value">${m.shieldsPlayed} / ${m.reboundsTriggered}</div>
        <div class="kpi-sub">Reacciones ejecutadas en partida</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Combos (de 2 / de 3)</div>
        <div class="kpi-value">${m.combos2} / ${m.combos3}</div>
        <div class="kpi-sub">Rebarajados del mazo: ${m.deckReshuffles}</div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">Desglose exacto de Puntuación Final (Orden estricto: Pasos 1 a 5)</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Pos</th>
              <th>Jugador</th>
              <th>Personaje</th>
              <th>Sueño Secreto</th>
              <th>Pre-65 años</th>
              <th>Plan Pensiones</th>
              <th>Recursos Finales</th>
              <th class="num">Pts Recursos</th>
              <th class="num">Hitos (+Hogar)</th>
              <th class="num">Objetivo</th>
              <th class="num">Penal. SF</th>
              <th class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            ${res.scores
              .map(
                (s) => `
              <tr>
                <td class="mono" style="white-space:nowrap;">${s.rank}${s.isWinner ? ' <span class="badge badge-ok">Ganador</span>' : ''}</td>
                <td class="mono">${escapeHtml(s.playerLabel)}</td>
                <td>${escapeHtml(s.characterName)}</td>
                <td>${escapeHtml(s.dreamName)}</td>
                <td class="mono">${formatResCompact(s.resourcesBeforeEndAging)}${s.endAgingSaved ? ' <span class="badge badge-ok">Salvado</span>' : ''}</td>
                <td class="mono">${s.pensionMoves.length > 0 ? escapeHtml(s.pensionMoves.join(', ')) : '-'}</td>
                <td class="mono">${formatResCompact(s.finalResources)}</td>
                <td class="num">${s.resourcePoints} <span style="color:var(--text-subtle)">(${s.resourceRawWeightedSum.toFixed(1)})</span></td>
                <td class="num">${s.hitosPointsFinal}${s.hogarBonusPoints > 0 ? ` (+${s.hogarBonusPoints})` : ''} <span style="color:var(--text-subtle)">[${s.hitosCount}]</span></td>
                <td class="num">${s.objectiveMet ? `<span class="badge badge-ok">+${s.objectiveBonusPoints}</span>` : '<span class="badge">0</span>'}</td>
                <td class="num">${s.sfPenaltyFinal > 0 ? `<span class="badge badge-danger">-${s.sfPenaltyFinal}</span>` : '0'} <span style="color:var(--text-subtle)">(&lt;${s.sfThreshold})</span></td>
                <td class="num"><strong>${s.totalScore}</strong></td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
        <h2 class="card-title" style="margin:0;">Registro cronológico completo (${filteredLogs.length} de ${res.logs.length} eventos)</h2>
      </div>
      <div class="toolbar" style="margin-bottom: 12px;">
        <div class="field">
          <label for="log-filter-round">Ronda</label>
          <select id="log-filter-round" class="select">
            <option value="all" ${state.filterRound === 'all' ? 'selected' : ''}>Todas</option>
            <option value="setup" ${state.filterRound === 'setup' ? 'selected' : ''}>Preparación</option>
            ${Array.from({ length: data.meta.rounds }, (_, idx) => {
              const r = idx + 1;
              return `<option value="${r}" ${state.filterRound === String(r) ? 'selected' : ''}>Ronda ${r} (${data.meta.ages[idx]} años)</option>`;
            }).join('')}
            <option value="scoring" ${state.filterRound === 'scoring' ? 'selected' : ''}>Puntuación Final</option>
          </select>
        </div>
        <div class="field">
          <label for="log-filter-actor">Jugador / Sistema</label>
          <select id="log-filter-actor" class="select">
            <option value="all" ${state.filterActor === 'all' ? 'selected' : ''}>Todos</option>
            <option value="system" ${state.filterActor === 'system' ? 'selected' : ''}>Sistema</option>
            ${playerOptions}
          </select>
        </div>
        <div class="field">
          <label for="log-filter-phase">Fase</label>
          <select id="log-filter-phase" class="select">
            <option value="all" ${state.filterPhase === 'all' ? 'selected' : ''}>Todas</option>
            ${(Object.keys(PHASE_LABELS) as AuditPhase[])
              .map(
                (p) =>
                  `<option value="${p}" ${state.filterPhase === p ? 'selected' : ''}>${PHASE_LABELS[p]}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field" style="flex:1; min-width: 180px;">
          <label for="log-search">Buscar texto</label>
          <input id="log-search" class="input" type="text" placeholder="Ej: Puñalada, Rebote, Hito, Hacienda..." value="${escapeHtml(state.searchQuery)}" />
        </div>
      </div>

      <div id="audit-log-entries">
        ${
          groups.size === 0
            ? '<p style="color:var(--text-muted);">No hay registros que coincidan con los filtros actuales.</p>'
            : Array.from(groups.entries())
                .map(
                  ([title, entries]) => `
            <div class="log-round-header">${escapeHtml(title)} (${entries.length})</div>
            <div class="log-list">
              ${entries
                .map(
                  (e) => `
                <div class="log-row">
                  <div class="log-seq">#${e.seq}</div>
                  <div class="phase-tag phase-${e.phase}">${PHASE_LABELS[e.phase]}</div>
                  <div class="log-actor">${escapeHtml(e.actorLabel)}</div>
                  <div>
                    <span class="log-action">${escapeHtml(e.action)}:</span>
                    <span class="log-detail">${escapeHtml(e.detail)}</span>
                    ${
                      e.changes && e.changes.length > 0
                        ? `<div class="delta-strip">${e.changes
                            .map(
                              (ch) =>
                                `<span class="delta-pill">${escapeHtml(ch.playerLabel)}: ${escapeHtml(formatDiff(ch.before, ch.after))}</span>`,
                            )
                            .join('')}</div>`
                        : ''
                    }
                  </div>
                </div>
              `,
                )
                .join('')}
            </div>
          `,
                )
                .join('')
        }
      </div>
    </div>
  `;

  // Eventos DOM
  const playersEl = container.querySelector<HTMLSelectElement>('#audit-players')!;
  const seedEl = container.querySelector<HTMLInputElement>('#audit-seed')!;
  const runBtn = container.querySelector<HTMLButtonElement>('#audit-run')!;
  const randomBtn = container.querySelector<HTMLButtonElement>('#audit-random-seed')!;

  const runSim = (): void => {
    state.playerCount = Number(playersEl.value);
    state.seed = seedEl.value.trim() || 'perfect-life-audit-01';
    state.lastResult = simulateGame(data, {
      playerCount: state.playerCount,
      seed: state.seed,
      enableLogs: true,
    });
    renderAuditLogTab(container, data, state);
  };

  runBtn.addEventListener('click', runSim);
  seedEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') runSim();
  });
  randomBtn.addEventListener('click', () => {
    const rand = Math.floor(Math.random() * 900000 + 100000);
    state.seed = `audit-${rand}`;
    state.playerCount = Number(playersEl.value);
    state.lastResult = simulateGame(data, {
      playerCount: state.playerCount,
      seed: state.seed,
      enableLogs: true,
    });
    renderAuditLogTab(container, data, state);
  });

  container.querySelector<HTMLSelectElement>('#log-filter-round')!.addEventListener('change', (ev) => {
    state.filterRound = (ev.target as HTMLSelectElement).value;
    renderAuditLogTab(container, data, state);
  });
  container.querySelector<HTMLSelectElement>('#log-filter-actor')!.addEventListener('change', (ev) => {
    state.filterActor = (ev.target as HTMLSelectElement).value;
    renderAuditLogTab(container, data, state);
  });
  container.querySelector<HTMLSelectElement>('#log-filter-phase')!.addEventListener('change', (ev) => {
    state.filterPhase = (ev.target as HTMLSelectElement).value;
    renderAuditLogTab(container, data, state);
  });
  container.querySelector<HTMLInputElement>('#log-search')!.addEventListener('input', (ev) => {
    state.searchQuery = (ev.target as HTMLInputElement).value;
    renderAuditLogTab(container, data, state);
  });
}
