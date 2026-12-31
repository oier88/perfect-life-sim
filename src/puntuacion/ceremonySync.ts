import type { RoomDocument } from './types';

/**
 * Construye una clave estable que identifica la ejecución y fase actual de la ceremonia.
 * Si llegan snapshots de polling/SSE con la misma clave, NO se deben reiniciar timers ni animaciones.
 */
export function buildCeremonySyncKey(room: Pick<RoomDocument, 'phase' | 'ceremonyRunId' | 'revealStep' | 'podiumStep'>): string {
  if (room.phase === 'lobby') return 'lobby';
  const runId = room.ceremonyRunId || `r${room.revealStep}_p${room.podiumStep}`;
  return `${runId}:${room.phase}`;
}

export function shouldStartOrTransitionCeremony(
  activeSyncKey: string,
  room: Pick<RoomDocument, 'phase' | 'ceremonyRunId' | 'revealStep' | 'podiumStep'>,
): { shouldTransition: boolean; nextSyncKey: string } {
  const nextSyncKey = buildCeremonySyncKey(room);
  if (room.phase === 'lobby') {
    return { shouldTransition: activeSyncKey !== '' && activeSyncKey !== 'lobby', nextSyncKey: '' };
  }
  return {
    shouldTransition: nextSyncKey !== activeSyncKey,
    nextSyncKey,
  };
}
