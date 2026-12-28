import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import type { BatchSummary } from '../../analytics/aggregator';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

let activeCharts: Chart[] = [];

export function destroyAllCharts(): void {
  for (const ch of activeCharts) {
    ch.destroy();
  }
  activeCharts = [];
}

function getThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  const text = styles.getPropertyValue('--text').trim() || '#14171f';
  const muted = styles.getPropertyValue('--text-muted').trim() || '#5a6270';
  const border = styles.getPropertyValue('--border').trim() || '#e1e4ea';
  const accent = styles.getPropertyValue('--accent').trim() || '#2f54eb';
  const ok = styles.getPropertyValue('--ok').trim() || '#127c56';
  const warn = styles.getPropertyValue('--warn').trim() || '#a66207';
  const danger = styles.getPropertyValue('--danger').trim() || '#b82c3a';
  return { text, muted, border, accent, ok, warn, danger };
}

export function renderBatchCharts(
  summary: BatchSummary,
  canvases: {
    characters: HTMLCanvasElement | null;
    dreams: HTMLCanvasElement | null;
    hitos: HTMLCanvasElement | null;
    interaction: HTMLCanvasElement | null;
  },
): void {
  destroyAllCharts();
  const c = getThemeColors();
  const fair = summary.meta.expectedFairWinRate;

  // 1. Personajes: Tasa de victoria (%)
  if (canvases.characters) {
    const sortedChars = [...summary.characters].sort((a, b) => b.winRate - a.winRate);
    const colors = sortedChars.map((ch) => {
      const diff = Math.abs(ch.winRate - fair);
      if (diff <= fair * 0.15) return c.accent;
      return ch.winRate > fair ? c.ok : c.danger;
    });

    activeCharts.push(
      new Chart(canvases.characters, {
        type: 'bar',
        data: {
          labels: sortedChars.map((x) => x.name),
          datasets: [
            {
              label: `Tasa de victoria (%) — Equilibrio: ${fair.toFixed(1)}%`,
              data: sortedChars.map((x) => Number(x.winRate.toFixed(2))),
              backgroundColor: colors,
              borderRadius: 4,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: c.text, font: { size: 12 } } },
          },
          scales: {
            x: {
              beginAtZero: true,
              grid: { color: c.border },
              ticks: { color: c.muted, callback: (v) => `${v}%` },
            },
            y: {
              grid: { display: false },
              ticks: { color: c.text, font: { size: 11 } },
            },
          },
        },
      }),
    );
  }

  // 2. Sueños Secretos: Tasa de victoria (%) vs Cumplimiento objetivo (%)
  if (canvases.dreams) {
    const sortedDreams = [...summary.dreams].sort((a, b) => b.winRate - a.winRate);

    activeCharts.push(
      new Chart(canvases.dreams, {
        type: 'bar',
        data: {
          labels: sortedDreams.map((x) => x.name),
          datasets: [
            {
              label: 'Tasa de victoria (%)',
              data: sortedDreams.map((x) => Number(x.winRate.toFixed(2))),
              backgroundColor: c.accent,
              borderRadius: 3,
            },
            {
              label: 'Cumplimiento objetivo (%)',
              data: sortedDreams.map((x) => Number(x.objectiveRate.toFixed(2))),
              backgroundColor: c.ok,
              borderRadius: 3,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: c.text, font: { size: 12 } } },
          },
          scales: {
            x: {
              beginAtZero: true,
              max: 100,
              grid: { color: c.border },
              ticks: { color: c.muted, callback: (v) => `${v}%` },
            },
            y: {
              grid: { display: false },
              ticks: { color: c.text, font: { size: 11 } },
            },
          },
        },
      }),
    );
  }

  // 3. Hitos de Vida: Frecuencia de compra (% de partidas)
  if (canvases.hitos) {
    const sortedHitos = [...summary.hitos].sort((a, b) => b.purchaseGameRate - a.purchaseGameRate);

    activeCharts.push(
      new Chart(canvases.hitos, {
        type: 'bar',
        data: {
          labels: sortedHitos.map((h) => `${h.name} (N${h.level})`),
          datasets: [
            {
              label: '% de partidas en que se compra',
              data: sortedHitos.map((h) => Number(h.purchaseGameRate.toFixed(2))),
              backgroundColor: sortedHitos.map((h) => (h.level === 1 ? c.accent : c.warn)),
              borderRadius: 3,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: c.text, font: { size: 12 } } },
          },
          scales: {
            x: {
              beginAtZero: true,
              max: 100,
              grid: { color: c.border },
              ticks: { color: c.muted, callback: (v) => `${v}%` },
            },
            y: {
              grid: { display: false },
              ticks: { color: c.text, font: { size: 11 } },
            },
          },
        },
      }),
    );
  }

  // 4. Estadísticas de interacción (media por partida)
  if (canvases.interaction) {
    const inter = summary.interaction;
    const labels = [
      'Pactos creados',
      'Pactos Nivel 2',
      'Puñaladas (Traición)',
      'Puñaladas (Plan B)',
      'Escudos jugados',
      'Rebotes',
      'Combos de 2',
      'Combos de 3',
    ];
    const values = [
      inter.pactsCreatedPerGame,
      inter.pactsLvl2PerGame,
      inter.punaladasBetrayalPerGame,
      inter.punaladasPlanBPerGame,
      inter.shieldsPlayedPerGame,
      inter.reboundsTriggeredPerGame,
      inter.combos2PerGame,
      inter.combos3PerGame,
    ].map((v) => Number(v.toFixed(2)));

    activeCharts.push(
      new Chart(canvases.interaction, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Media por partida',
              data: values,
              backgroundColor: [
                c.accent,
                c.accent,
                c.danger,
                c.warn,
                c.ok,
                c.ok,
                c.muted,
                c.muted,
              ],
              borderRadius: 4,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: c.text, font: { size: 11 } },
            },
            y: {
              beginAtZero: true,
              grid: { color: c.border },
              ticks: { color: c.muted },
            },
          },
        },
      }),
    );
  }
}
