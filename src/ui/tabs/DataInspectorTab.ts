import type { GameData } from '../../engine/types';
import type { ValidationReport } from '../../engine/validator';

export type InspectorSection =
  | 'deck'
  | 'board'
  | 'hitos'
  | 'events'
  | 'dreams'
  | 'characters'
  | 'config';

export interface InspectorTabState {
  section: InspectorSection;
  search: string;
}

export function createInitialInspectorState(): InspectorTabState {
  return {
    section: 'deck',
    search: '',
  };
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function jsonInline(obj: unknown): string {
  if (obj === null || obj === undefined) return '-';
  return escapeHtml(JSON.stringify(obj));
}

export function renderDataInspectorTab(
  container: HTMLElement,
  data: GameData,
  report: ValidationReport,
  state: InspectorTabState,
): void {
  const c = report.counts;
  const q = state.search.trim().toLowerCase();

  const statusAlert = !report.valid
    ? `<div class="alert alert-danger"><strong>Errores de validación:</strong> ${escapeHtml(report.errors.join(' | '))}</div>`
    : report.warnings.length > 0
      ? `<div class="alert alert-warn"><strong>JSON cargado con avisos de balance modificado:</strong> ${escapeHtml(report.warnings.join(' | '))}</div>`
      : `<div class="alert alert-ok">Integridad verificada (v${escapeHtml(data.meta.version)}): ${c.deck_total_cards} cartas (${c.deck_definitions} definiciones), ${c.board} casillas, ${c.hitos} hitos, ${c.system_events} eventos, ${c.secret_dreams} sueños y ${c.characters} personajes cargados dinámicamente.</div>`;

  const sections: Array<{ id: InspectorSection; label: string }> = [
    { id: 'deck', label: `Mazo Principal (${c.deck_total_cards} cartas / ${c.deck_definitions} def.)` },
    { id: 'board', label: `Tablero (${c.board})` },
    { id: 'hitos', label: `Hitos de Vida (${c.hitos})` },
    { id: 'events', label: `Eventos del Sistema (${c.system_events})` },
    { id: 'dreams', label: `Sueños Secretos (${c.secret_dreams})` },
    { id: 'characters', label: `Personajes (${c.characters})` },
    { id: 'config', label: 'Meta y Configuración' },
  ];

  let tableHtml = '';

  if (state.section === 'deck') {
    const rows = data.main_deck.filter((card) =>
      `${card.id} ${card.name} ${card.icon} ${card.type} ${card.effect_code ?? ''}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
        <span class="badge">Contratos: ${c.deck_by_icon.contratos}</span>
        <span class="badge">Economía: ${c.deck_by_icon.economia}</span>
        <span class="badge">Vivienda: ${c.deck_by_icon.vivienda}</span>
        <span class="badge">Ocio y Salud: ${c.deck_by_icon.ocio_salud}</span>
        <span class="badge">Relaciones: ${c.deck_by_icon.relaciones}</span>
        <span class="badge badge-accent">Bombillas: ${c.deck_by_type.bombilla}</span>
        <span class="badge badge-accent">Diablillos: ${c.deck_by_type.diablillo}</span>
        <span class="badge badge-accent">Escudos: ${c.deck_by_type.escudo}</span>
        <span class="badge badge-accent">Pactos: ${c.deck_by_type.pacto}</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Nombre</th>
              <th>Icono</th>
              <th>Tipo</th>
              <th class="num">Copias</th>
              <th>Código efecto</th>
              <th>Parámetros</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (card) => `
              <tr>
                <td class="mono">${escapeHtml(card.id)}</td>
                <td><strong>${escapeHtml(card.name)}</strong>${card.variants ? `<div style="font-size:11px;color:var(--text-subtle)">Variantes: ${escapeHtml(card.variants.join(' / '))}</div>` : ''}</td>
                <td><span class="badge">${escapeHtml(card.icon)}</span></td>
                <td><span class="badge badge-accent">${escapeHtml(card.type)}</span></td>
                <td class="num">${card.copies}</td>
                <td class="mono">${escapeHtml(card.effect_code ?? '-')}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(card.params)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.section === 'board') {
    const rows = data.board.filter((s) =>
      `${s.number} ${s.name} ${s.type} ${s.icon ?? ''} ${s.effect_code ?? ''}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th class="num">#</th>
              <th>Casilla</th>
              <th>Tipo</th>
              <th>Icono</th>
              <th>Código</th>
              <th>Parámetros</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (s) => `
              <tr>
                <td class="num">${s.number}</td>
                <td><strong>${escapeHtml(s.name)}</strong></td>
                <td><span class="badge">${escapeHtml(s.type)}</span></td>
                <td>${s.icon ? `<span class="badge badge-accent">${escapeHtml(s.icon)}</span>` : '-'}</td>
                <td class="mono">${escapeHtml(s.effect_code ?? '-')}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(s.params)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.section === 'hitos') {
    const rows = data.hitos.filter((h) =>
      `${h.id} ${h.name} ${h.tags.join(' ')} ${h.passive.code}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Nombre</th>
              <th class="num">Nivel</th>
              <th>Etiquetas</th>
              <th>Coste</th>
              <th class="num">Pts</th>
              <th>Al comprar</th>
              <th>Pasiva</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (h) => `
              <tr>
                <td class="mono">${escapeHtml(h.id)}</td>
                <td><strong>${escapeHtml(h.name)}</strong></td>
                <td class="num">${h.level}</td>
                <td>${h.tags.length > 0 ? h.tags.map((t) => `<span class="badge badge-accent">${escapeHtml(t)}</span>`).join(' ') : '-'}</td>
                <td class="mono">${jsonInline(h.cost)}</td>
                <td class="num">${h.pts}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(h.on_buy)}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(h.passive)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.section === 'events') {
    const rows = data.system_events.filter((e) =>
      `${e.id} ${e.name} ${e.icon} ${e.effect_code}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Nombre</th>
              <th>Icono</th>
              <th>Tipo</th>
              <th>Código efecto</th>
              <th>Parámetros</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (e) => `
              <tr>
                <td class="mono">${escapeHtml(e.id)}</td>
                <td><strong>${escapeHtml(e.name)}</strong></td>
                <td><span class="badge">${escapeHtml(e.icon)}</span></td>
                <td>${e.negative ? '<span class="badge badge-danger">Negativo</span>' : '<span class="badge badge-ok">Positivo/Mixto</span>'}</td>
                <td class="mono">${escapeHtml(e.effect_code)}</td>
                <td class="mono" style="font-size:11px;">${jsonInline({
                  options: e.options,
                  pay_options: e.pay_options,
                  loss: e.loss,
                  gain: e.gain,
                  amount: e.amount,
                })}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.section === 'dreams') {
    const rows = data.secret_dreams.filter((d) =>
      `${d.id} ${d.name} ${d.objective.code}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Sueño Secreto</th>
              <th>Multiplicadores</th>
              <th>Objetivo secreto</th>
              <th class="num">Bonus pts</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((d) => {
                const bonusDisplay =
                  (d.objective.code === 'min_hitos_tiered' ||
                    d.objective.code === 'min_hogar_hitos_tiered') &&
                  d.objective.tiers?.length
                    ? d.objective.tiers.map((t) => `+${t.pts}`).join(' / ')
                    : d.objective.code === 'active_pact_tiered'
                      ? `+${d.objective.lvl1_pts ?? 4} / +${d.objective.lvl2_pts ?? 6}`
                      : String(d.bonus_pts);
                return `
              <tr>
                <td class="mono">${escapeHtml(d.id)}</td>
                <td><strong>${escapeHtml(d.name)}</strong></td>
                <td class="mono" style="font-size:11px;">${jsonInline(d.multipliers)}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(d.objective)}</td>
                <td class="num">${escapeHtml(bonusDisplay)}</td>
              </tr>
            `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.section === 'characters') {
    const rows = data.characters.filter((ch) =>
      `${ch.id} ${ch.name} ${ch.advantage.code} ${ch.weakness.code}`.toLowerCase().includes(q),
    );
    tableHtml = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Personaje</th>
              <th>Inicio especial</th>
              <th>Ventaja</th>
              <th>Debilidad</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (ch) => `
              <tr>
                <td class="mono">${escapeHtml(ch.id)}</td>
                <td><strong>${escapeHtml(ch.name)}</strong></td>
                <td class="mono" style="font-size:11px;">${jsonInline(ch.starting_override)}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(ch.advantage)}</td>
                <td class="mono" style="font-size:11px;">${jsonInline(ch.weakness)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else {
    tableHtml = `
      <pre class="mono" style="font-size:12px; background:var(--surface-subtle); padding:14px; border-radius:6px; overflow:auto;">${escapeHtml(
        JSON.stringify({ meta: data.meta, config: data.config }, null, 2),
      )}</pre>
    `;
  }

  container.innerHTML = `
    ${statusAlert}

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Cartas del Mazo</div>
        <div class="kpi-value">${c.deck_total_cards}</div>
        <div class="kpi-sub">${c.deck_definitions} definiciones únicas</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Casillas Tablero</div>
        <div class="kpi-value">${c.board}</div>
        <div class="kpi-sub">4 esquinas + 16 recursos</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Hitos de Vida</div>
        <div class="kpi-value">${c.hitos}</div>
        <div class="kpi-sub">${data.hitos.filter((h) => h.level === 1).length} Nivel 1 / ${data.hitos.filter((h) => h.level === 2).length} Nivel 2</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Eventos Sistema</div>
        <div class="kpi-value">${c.system_events}</div>
        <div class="kpi-sub">${data.system_events.filter((e) => e.negative).length} negativos / ${data.system_events.filter((e) => !e.negative).length} positivos</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Sueños Secretos</div>
        <div class="kpi-value">${c.secret_dreams}</div>
        <div class="kpi-sub">Multiplicadores y objetivos</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Personajes</div>
        <div class="kpi-value">${c.characters}</div>
        <div class="kpi-sub">Ventajas y debilidades</div>
      </div>
    </div>

    <div class="card">
      <div class="subtabs">
        ${sections
          .map(
            (sec) =>
              `<button class="subtab-btn ${state.section === sec.id ? 'active' : ''}" data-section="${sec.id}" type="button">${escapeHtml(sec.label)}</button>`,
          )
          .join('')}
      </div>
      ${
        state.section !== 'config'
          ? `<div style="margin-bottom:12px; max-width:340px;">
               <input id="inspector-search" class="input" style="width:100%;" type="text" placeholder="Filtrar por nombre, ID, icono o código..." value="${escapeHtml(state.search)}" />
             </div>`
          : ''
      }
      ${tableHtml}
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.section = btn.dataset.section as InspectorSection;
      renderDataInspectorTab(container, data, report, state);
    });
  });

  const searchInput = container.querySelector<HTMLInputElement>('#inspector-search');
  if (searchInput) {
    searchInput.addEventListener('input', (ev) => {
      state.search = (ev.target as HTMLInputElement).value;
      renderDataInspectorTab(container, data, report, state);
    });
  }
}
