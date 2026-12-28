import type { AuditLogEntry, AuditPhase, PlayerState, ResourceChangeSnapshot, Resources } from './types';

export function cloneResources(r: Resources): Resources {
  return { D: r.D, TL: r.TL, SM: r.SM, SF: r.SF };
}

export function formatResources(r: Resources): string {
  return `D:${r.D} TL:${r.TL} SM:${r.SM} SF:${r.SF}`;
}

export function resourcesChanged(a: Resources, b: Resources): boolean {
  return a.D !== b.D || a.TL !== b.TL || a.SM !== b.SM || a.SF !== b.SF;
}

export class AuditLogger {
  public readonly enabled: boolean;
  public readonly entries: AuditLogEntry[] = [];
  private seq = 0;

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  log(
    round: number,
    age: number,
    phase: AuditPhase,
    actor: PlayerState | null,
    action: string,
    detail: string,
    changes?: ResourceChangeSnapshot[],
  ): void {
    if (!this.enabled) return;
    this.seq += 1;
    this.entries.push({
      seq: this.seq,
      round,
      age,
      phase,
      actorId: actor ? actor.id : null,
      actorLabel: actor ? `${actor.label} (${actor.character.name})` : 'Sistema',
      action,
      detail,
      changes: changes && changes.length > 0 ? changes : undefined,
    });
  }

  snapshotSingle(player: PlayerState, before: Resources): ResourceChangeSnapshot[] {
    if (!this.enabled) return [];
    const after = cloneResources(player.resources);
    if (!resourcesChanged(before, after)) return [];
    return [
      {
        playerId: player.id,
        playerLabel: player.label,
        before,
        after,
      },
    ];
  }
}
