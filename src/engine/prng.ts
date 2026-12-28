/**
 * PRNG determinista basado en hash FNV-1a 32-bit + Mulberry32.
 * Garantiza reproducibilidad exacta entre ejecuciones, navegadores y Web Workers.
 */
export function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function deriveSeed(baseSeed: string, index: number): string {
  return `${baseSeed}#${index}`;
}

export class SeededRNG {
  private state: number;

  constructor(seed: string | number) {
    const seedStr = typeof seed === 'number' ? String(seed) : seed;
    this.state = hashSeed(seedStr) || 0x9e3779b9;
  }

  /** Devuelve un flotante determinista en [0, 1) */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Entero uniforme en [min, max] inclusivo */
  nextInt(min: number, max: number): number {
    if (max <= min) return min;
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Tira un dado de N caras (por defecto 1d6) */
  rollDie(sides = 6): number {
    return this.nextInt(1, sides);
  }

  /** Baraja Fisher-Yates in-place determinista */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }

  /** Selecciona un elemento aleatorio de un arreglo no vacío */
  pick<T>(items: readonly T[]): T {
    return items[this.nextInt(0, items.length - 1)];
  }
}
