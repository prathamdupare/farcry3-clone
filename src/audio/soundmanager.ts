/**
 * Procedural audio: everything synthesized via Web Audio — no asset files.
 * Deviation note: spec suggests Howler + audio files; synthesized SFX keep
 * the build self-contained (zero binary assets), positional audio for
 * distant gunfire computed manually from world positions.
 *
 * Music: calm/alert/combat intensity crossfade driven by guard states.
 */

export type MusicState = 'calm' | 'alert' | 'combat';

class SoundManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambGain: GainNode | null = null;
  private musicNodes: AudioNode[] = [];
  private intensity = 0; // 0 calm, 1 alert, 2 combat (smoothed)
  private targetIntensity = 0;
  volume = 0.7;
  private started = false;

  /** Must be called from a user gesture (pointer lock click). */
  init(): void {
    if (this.started) return;
    this.started = true;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.16;
    this.musicGain.connect(this.master);
    this.ambGain = this.ctx.createGain();
    this.ambGain.gain.value = 0.12;
    this.ambGain.connect(this.master);
    this.startAmbience();
    this.startMusic();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  resume(): void {
    void this.ctx?.resume();
  }

  // ---------- ambience: jungle noise bed + random bird chirps ----------
  private startAmbience(): void {
    const ctx = this.ctx!;
    // Filtered noise = wind/leaves
    const noiseBuf = this.makeNoiseBuffer(4);
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.4;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 350;
    lfo.connect(lfoGain);
    lfoGain.connect(bp.frequency);
    noise.connect(bp);
    bp.connect(this.ambGain!);
    noise.start();
    lfo.start();
    // Bird chirps on a random schedule
    const chirp = () => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      const f0 = 2200 + Math.random() * 1800;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * (0.7 + Math.random() * 0.6), t + 0.12);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.04, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g);
      g.connect(this.ambGain!);
      o.start(t);
      o.stop(t + 0.25);
      setTimeout(chirp, 1500 + Math.random() * 5000);
    };
    setTimeout(chirp, 800);
  }

  // ---------- music: pad chords, layer count follows intensity ----------
  private startMusic(): void {
    const ctx = this.ctx!;
    const chord = [110, 165, 220, 277.18]; // A2 E3 A3 C#4
    const gains: GainNode[] = [];
    chord.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i < 2 ? 'triangle' : 'sine';
      o.frequency.value = f * (i === 3 ? 1.003 : 1); // slight detune shimmer
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g);
      g.connect(this.musicGain!);
      o.start();
      gains.push(g);
      this.musicNodes.push(o, g);
    });
    // Pulse layer for combat
    const pulse = ctx.createOscillator();
    pulse.type = 'square';
    pulse.frequency.value = 55;
    const pulseGain = ctx.createGain();
    pulseGain.gain.value = 0;
    const pulseFilter = ctx.createBiquadFilter();
    pulseFilter.type = 'lowpass';
    pulseFilter.frequency.value = 300;
    pulse.connect(pulseFilter);
    pulseFilter.connect(pulseGain);
    pulseGain.connect(this.musicGain!);
    pulse.start();
    this.musicNodes.push(pulse, pulseFilter, pulseGain);

    const update = () => {
      if (!this.ctx) return;
      this.intensity += (this.targetIntensity - this.intensity) * 0.03;
      const t = this.ctx.currentTime;
      const layers = [0.05, 0.04, 0.045, 0.03];
      gains.forEach((g, i) => {
        const on = this.intensity >= i * 0.55 ? 1 : 0.25;
        g.gain.setTargetAtTime(layers[i] * on, t, 0.8);
      });
      pulseGain.gain.setTargetAtTime(this.intensity > 1.5 ? 0.06 : 0, t, 0.4);
      setTimeout(update, 200);
    };
    update();
  }

  setMusicState(s: MusicState): void {
    this.targetIntensity = s === 'combat' ? 2 : s === 'alert' ? 1 : 0;
  }

  // ---------- SFX ----------
  private makeNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  private env(g: GainNode, t: number, peak: number, decay: number): void {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  /** distance attenuation for world-positioned sounds */
  private spatial(dist: number, refDist = 12): number {
    return Math.min(1, refDist / Math.max(refDist, dist));
  }

  gunshot(silenced: boolean, dist = 0): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const vol = this.spatial(dist) * (silenced ? 0.12 : 0.5);
    const noise = ctx.createBufferSource();
    noise.buffer = this.makeNoiseBuffer(0.3);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(silenced ? 1200 : 5000, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + (silenced ? 0.08 : 0.18));
    const g = ctx.createGain();
    this.env(g, t, vol, silenced ? 0.1 : 0.25);
    noise.connect(lp);
    lp.connect(g);
    g.connect(this.master!);
    noise.start(t);
    noise.stop(t + 0.3);
    if (!silenced) {
      // body thump
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
      const og = ctx.createGain();
      this.env(og, t, vol * 0.7, 0.12);
      o.connect(og);
      og.connect(this.master!);
      o.start(t);
      o.stop(t + 0.15);
    }
  }

  reload(): void {
    this.click(900, 0.08);
    setTimeout(() => this.click(500, 0.1), 250);
  }

  click(freq = 800, gain = 0.06): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    this.env(g, t, gain, 0.06);
    o.connect(g);
    g.connect(this.master!);
    o.start(t);
    o.stop(t + 0.08);
  }

  footstep(sprint: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.makeNoiseBuffer(0.08);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 400 + Math.random() * 200;
    const g = this.ctx.createGain();
    this.env(g, t, sprint ? 0.07 : 0.04, 0.07);
    noise.connect(lp);
    lp.connect(g);
    g.connect(this.master!);
    noise.start(t);
    noise.stop(t + 0.09);
  }

  hitmark(): void {
    this.click(1400, 0.07);
  }

  hurt(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.15);
    const g = this.ctx.createGain();
    this.env(g, t, 0.12, 0.18);
    o.connect(g);
    g.connect(this.master!);
    o.start(t);
    o.stop(t + 0.2);
  }

  takedown(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.makeNoiseBuffer(0.15);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const g = this.ctx.createGain();
    this.env(g, t, 0.25, 0.15);
    noise.connect(lp);
    lp.connect(g);
    g.connect(this.master!);
    noise.start(t);
    noise.stop(t + 0.2);
  }

  towerChime(): void {
    if (!this.ctx) return;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((f, i) => {
      setTimeout(() => {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        const g = this.ctx.createGain();
        this.env(g, t, 0.12, 0.6);
        o.connect(g);
        g.connect(this.master!);
        o.start(t);
        o.stop(t + 0.7);
      }, i * 130);
    });
  }

  liberatedJingle(): void {
    if (!this.ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      setTimeout(() => {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        const g = this.ctx.createGain();
        this.env(g, t, 0.14, 0.5);
        o.connect(g);
        g.connect(this.master!);
        o.start(t);
        o.stop(t + 0.6);
      }, i * 160);
    });
  }

  alarm(): void {
    if (!this.ctx) return;
    for (let i = 0; i < 3; i++) {
      setTimeout(() => {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        o.type = 'square';
        o.frequency.setValueAtTime(660, t);
        o.frequency.setValueAtTime(520, t + 0.15);
        const g = this.ctx.createGain();
        this.env(g, t, 0.1, 0.3);
        o.connect(g);
        g.connect(this.master!);
        o.start(t);
        o.stop(t + 0.35);
      }, i * 350);
    }
  }

  heal(): void {
    this.click(600, 0.05);
    setTimeout(() => this.click(900, 0.06), 120);
  }
}

export const sound = new SoundManager();
