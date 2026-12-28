import type { BatchSummary } from './aggregator';

function csvEscape(val: string | number): string {
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

function row(cells: Array<string | number>): string {
  return cells.map(csvEscape).join(',');
}

export function buildSummaryCsv(summary: BatchSummary): string {
  const lines: string[] = [];

  lines.push(row(['SECCION', 'METRICA', 'VALOR']));
  lines.push(row(['META', 'Version', summary.meta.gameVersion]));
  lines.push(row(['META', 'Jugadores', summary.meta.playerCount]));
  lines.push(row(['META', 'Partidas', summary.meta.gamesCount]));
  lines.push(row(['META', 'Semilla base', summary.meta.baseSeed]));
  lines.push(row(['META', 'Duracion (ms)', summary.meta.durationMs.toFixed(0)]));
  lines.push(row(['GLOBAL', 'Puntuacion media jugador', summary.global.avgPlayerScore.toFixed(2)]));
  lines.push(row(['GLOBAL', 'Puntuacion media ganador', summary.global.avgWinningScore.toFixed(2)]));
  lines.push(row(['GLOBAL', 'Media Hitos por jugador', summary.global.avgHitosPerPlayer.toFixed(3)]));
  lines.push(row(['GLOBAL', '% Penalizacion SF', summary.global.sfPenaltyRate.toFixed(2)]));
  lines.push(row(['GLOBAL', 'SF media final', summary.global.avgFinalSf.toFixed(2)]));
  lines.push(row(['GLOBAL', '% Cumplimiento Suenos global', summary.global.overallObjectiveRate.toFixed(2)]));

  lines.push('');
  lines.push(row(['INTERACCION', 'TOTAL', 'MEDIA_POR_PARTIDA']));
  const inter = summary.interaction;
  lines.push(row(['Pactos creados', inter.pactsCreatedTotal, inter.pactsCreatedPerGame.toFixed(3)]));
  lines.push(row(['Pactos Nivel 2', inter.pactsLvl2Total, inter.pactsLvl2PerGame.toFixed(3)]));
  lines.push(row(['Punaladas (Traicion)', inter.punaladasBetrayalTotal, inter.punaladasBetrayalPerGame.toFixed(3)]));
  lines.push(row(['Punaladas (Plan B)', inter.punaladasPlanBTotal, inter.punaladasPlanBPerGame.toFixed(3)]));
  lines.push(row(['Punaladas totales', inter.punaladasTotal, inter.punaladasPerGame.toFixed(3)]));
  lines.push(row(['Escudos jugados', inter.shieldsPlayedTotal, inter.shieldsPlayedPerGame.toFixed(3)]));
  lines.push(row(['Rebotes activados', inter.reboundsTriggeredTotal, inter.reboundsTriggeredPerGame.toFixed(3)]));
  lines.push(row(['Combos de 2', inter.combos2Total, inter.combos2PerGame.toFixed(3)]));
  lines.push(row(['Combos de 3', inter.combos3Total, inter.combos3PerGame.toFixed(3)]));

  lines.push('');
  lines.push(
    row([
      'PERSONAJE_ID',
      'PERSONAJE',
      'APARICIONES',
      'VICTORIAS',
      'TASA_VICTORIA_%',
      'PUNTUACION_MEDIA',
      'MIN',
      'MAX',
      'HITOS_MEDIA',
      'SF_MEDIA_FINAL',
      'PENAL_SF_%',
    ]),
  );
  for (const c of summary.characters) {
    lines.push(
      row([
        c.id,
        c.name,
        c.appearances,
        c.wins,
        c.winRate.toFixed(2),
        c.avgScore.toFixed(2),
        c.minScore,
        c.maxScore,
        c.avgHitos.toFixed(2),
        c.avgFinalSf.toFixed(2),
        c.sfPenaltyRate.toFixed(2),
      ]),
    );
  }

  lines.push('');
  lines.push(
    row([
      'SUENO_ID',
      'SUENO_SECRETO',
      'APARICIONES',
      'VICTORIAS',
      'TASA_VICTORIA_%',
      'OBJETIVOS_CUMPLIDOS',
      'CUMPLIMIENTO_%',
      'PUNTUACION_MEDIA',
      'BONUS_MEDIO',
    ]),
  );
  for (const d of summary.dreams) {
    lines.push(
      row([
        d.id,
        d.name,
        d.appearances,
        d.wins,
        d.winRate.toFixed(2),
        d.objectivesMet,
        d.objectiveRate.toFixed(2),
        d.avgScore.toFixed(2),
        d.avgObjectiveBonus.toFixed(2),
      ]),
    );
  }

  lines.push('');
  lines.push(
    row([
      'HITO_ID',
      'HITO',
      'NIVEL',
      'ETIQUETAS',
      'PUNTOS',
      'COMPRAS_TOTALES',
      'FRECUENCIA_PARTIDAS_%',
      'COMPRAS_POR_JUGADOR',
    ]),
  );
  for (const h of summary.hitos) {
    lines.push(
      row([
        h.id,
        h.name,
        h.level,
        h.tags.join('|'),
        h.pts,
        h.totalPurchases,
        h.purchaseGameRate.toFixed(2),
        h.purchasesPerPlayer.toFixed(3),
      ]),
    );
  }

  return lines.join('\n');
}

function sanitizeSlug(str: string): string {
  return str.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'seed';
}

function triggerDownload(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadSummaryCsv(summary: BatchSummary): void {
  const csv = buildSummaryCsv(summary);
  const name = `perfect_life_${summary.meta.playerCount}p_${summary.meta.gamesCount}g_${sanitizeSlug(summary.meta.baseSeed)}.csv`;
  triggerDownload(csv, name, 'text/csv;charset=utf-8;');
}

export function downloadSummaryJson(summary: BatchSummary): void {
  const json = JSON.stringify(summary, null, 2);
  const name = `perfect_life_${summary.meta.playerCount}p_${summary.meta.gamesCount}g_${sanitizeSlug(summary.meta.baseSeed)}.json`;
  triggerDownload(json, name, 'application/json;charset=utf-8;');
}
