/**
 * Sintetizador de audio sutil con Web Audio API (sin archivos MP3 externos).
 * Silenciado por defecto hasta que el usuario active el botón de sonido.
 * Envuelto en try/catch seguro para iOS/Android Safari.
 */
class SoundEffects {
  private enabled = false;
  private ctx: AudioContext | null = null;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.ensureContext();
      this.playTick();
    }
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(
    freq: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    delay = 0,
  ): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignorar errores de audio en navegadores restringidos
    }
  }

  public playTick(): void {
    this.tone(540, 0.055, 0.045, 'triangle');
  }

  public playSlotClick(progress = 0): void {
    const freq = 420 + Math.round(progress * 260);
    this.tone(freq, 0.048, 0.05, 'triangle');
  }

  public playFlip(): void {
    this.tone(360, 0.09, 0.05, 'sine', 0);
    this.tone(520, 0.12, 0.055, 'sine', 0.055);
  }

  public playObjective(met: boolean): void {
    if (met) {
      this.tone(523.25, 0.16, 0.06, 'triangle', 0);
      this.tone(659.25, 0.22, 0.065, 'triangle', 0.09);
    } else {
      this.tone(293.66, 0.18, 0.04, 'sine', 0);
    }
  }

  public playPodium(place: 1 | 2 | 3): void {
    if (place === 3) {
      this.tone(392.0, 0.22, 0.055, 'triangle', 0);
      this.tone(493.88, 0.26, 0.06, 'triangle', 0.1);
    } else if (place === 2) {
      this.tone(440.0, 0.22, 0.06, 'triangle', 0);
      this.tone(554.37, 0.28, 0.065, 'triangle', 0.1);
    } else {
      this.tone(523.25, 0.35, 0.07, 'triangle', 0);
      this.tone(659.25, 0.38, 0.065, 'triangle', 0.08);
      this.tone(783.99, 0.45, 0.07, 'triangle', 0.16);
      this.tone(1046.5, 0.55, 0.065, 'sine', 0.24);
    }
  }
}

export const sound = new SoundEffects();
