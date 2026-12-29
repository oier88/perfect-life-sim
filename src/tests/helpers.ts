import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CardInstance, GameData, GameState, PlayerState } from '../engine/types';
import { SeededRNG } from '../engine/prng';
import { AuditLogger } from '../engine/logger';
import { createInitialGameState } from '../engine/simulator';

let cachedV133: GameData | null = null;
let cachedV132: GameData | null = null;
let cachedV131: GameData | null = null;
let cachedV12: GameData | null = null;
let cachedV11: GameData | null = null;
let cachedV10: GameData | null = null;

export function loadRealGameData(): GameData {
  if (!cachedV133) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.3.3.json');
    cachedV133 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV133);
}

export function loadV132GameData(): GameData {
  if (!cachedV132) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.3.2.json');
    cachedV132 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV132);
}

export function loadV131GameData(): GameData {
  if (!cachedV131) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.3.json');
    cachedV131 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV131);
}

export function loadV12GameData(): GameData {
  if (!cachedV12) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.2.json');
    cachedV12 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV12);
}

export function loadV11GameData(): GameData {
  if (!cachedV11) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.1.json');
    cachedV11 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV11);
}

export function loadV10GameData(): GameData {
  if (!cachedV10) {
    const jsonPath = resolve(process.cwd(), 'public/perfect_life_v1.json');
    cachedV10 = JSON.parse(readFileSync(jsonPath, 'utf-8')) as GameData;
  }
  return structuredClone(cachedV10);
}

export function createTestState(
  playerCount = 2,
  seed = 'test-seed',
  fixedCharacterIds?: string[],
  fixedDreamIds?: string[],
  version: 'v133' | 'v132' | 'v131' | 'v13' | 'v12' | 'v11' | 'v10' = 'v133',
): { state: GameState; rng: SeededRNG; logger: AuditLogger } {
  const data =
    version === 'v10'
      ? loadV10GameData()
      : version === 'v11'
        ? loadV11GameData()
        : version === 'v12'
          ? loadV12GameData()
          : version === 'v131'
            ? loadV131GameData()
            : version === 'v132'
              ? loadV132GameData()
              : loadRealGameData();
  const rng = new SeededRNG(seed);
  const logger = new AuditLogger(true);
  const state = createInitialGameState(
    data,
    { playerCount, seed, enableLogs: true, fixedCharacterIds, fixedDreamIds },
    rng,
    logger,
  );
  return { state, rng, logger };
}

export function makeCardInstance(data: GameData, cardId: string, suffix = 'test'): CardInstance {
  const def = data.main_deck.find((c) => c.id === cardId);
  if (!def) throw new Error(`Card not found: ${cardId}`);
  return {
    uid: `${cardId}_${suffix}`,
    defId: def.id,
    displayName: def.name,
    def,
  };
}

export function giveHito(data: GameData, player: PlayerState, hitoId: string): void {
  const hito = data.hitos.find((h) => h.id === hitoId);
  if (!hito) throw new Error(`Hito not found: ${hitoId}`);
  player.hitos.push(hito);
}
