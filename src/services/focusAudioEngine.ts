export type FocusSoundStyle =
  | 'ruido_cafe'
  | 'lluvia'
  | 'ruido_rosa'
  | 'lofi'
  | 'archivo_local';

export type ExternalMusicPlatform = 'spotify' | 'youtube_music' | 'youtube';

export interface MusicActionCardData {
  primaryLabel: string;
  primaryUrl?: string;
  secondaryLabel?: string;
  secondaryUrl?: string;
  allowLocalMusicPicker?: boolean;
}

export interface FocusMusicState {
  active: boolean;
  status: 'idle' | 'playing' | 'paused';
  style: FocusSoundStyle | null;
  trackLabel: string;
  remainingSeconds: number | null;
  durationMinutes: number | null;
}

const STYLE_LABELS: Record<FocusSoundStyle, string> = {
  ruido_cafe: 'Ruido café',
  lluvia: 'Lluvia suave',
  ruido_rosa: 'Ruido rosa',
  lofi: 'Lo-Fi tranquilo',
  archivo_local: 'Música del teléfono',
};

export function getStyleDisplayLabel(style: FocusSoundStyle): string {
  return STYLE_LABELS[style];
}

export function buildExternalMusicAction(
  plataforma?: string,
  consulta?: string
): MusicActionCardData {
  const q = (consulta || '').trim();
  const encoded = encodeURIComponent(q);

  const spotifyUrl = q
    ? `https://open.spotify.com/search/${encoded}`
    : 'https://open.spotify.com/';
  const ytMusicUrl = q
    ? `https://music.youtube.com/search?q=${encoded}`
    : 'https://music.youtube.com/';
  const youtubeUrl = q
    ? `https://www.youtube.com/results?search_query=${encoded}`
    : 'https://www.youtube.com/';

  const normalized = (plataforma || '').toLowerCase();

  if (normalized === 'youtube_music') {
    return {
      primaryLabel: q ? 'Abrir en YouTube Music' : 'Abrir YouTube Music',
      primaryUrl: ytMusicUrl,
      secondaryLabel: 'Buscar en Spotify',
      secondaryUrl: spotifyUrl,
      allowLocalMusicPicker: true,
    };
  }

  if (normalized === 'youtube') {
    return {
      primaryLabel: q ? 'Abrir en YouTube' : 'Abrir YouTube',
      primaryUrl: youtubeUrl,
      secondaryLabel: 'Abrir en Spotify',
      secondaryUrl: spotifyUrl,
      allowLocalMusicPicker: true,
    };
  }

  return {
    primaryLabel: q ? 'Abrir en Spotify' : 'Abrir Spotify',
    primaryUrl: spotifyUrl,
    secondaryLabel: q ? 'Abrir en YouTube Music' : 'Abrir YouTube Music',
    secondaryUrl: ytMusicUrl,
    allowLocalMusicPicker: true,
  };
}

class FocusAudioEngine {
  private state: FocusMusicState = {
    active: false,
    status: 'idle',
    style: null,
    trackLabel: '',
    remainingSeconds: null,
    durationMinutes: null,
  };

  private listeners = new Set<(state: FocusMusicState) => void>();
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
  private lofiChordTimer: number | null = null;
  private countdownTimer: number | null = null;
  private isDucked = false;

  private audioEl: HTMLAudioElement | null = null;
  private localTracks: Array<{ name: string; url: string }> = [];
  private localTrackIndex = 0;

  subscribe(listener: (state: FocusMusicState) => void): () => void {
    this.listeners.add(listener);
    listener({ ...this.state });
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): FocusMusicState {
    return { ...this.state };
  }

  private emit(): void {
    const snapshot = { ...this.state };
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private getTargetGain(): number {
    return this.isDucked ? 0.14 : 0.48;
  }

  private getTargetHtmlVolume(): number {
    return this.isDucked ? 0.22 : 0.85;
  }

  setDucked(ducked: boolean): void {
    if (this.isDucked === ducked) return;
    this.isDucked = ducked;

    if (this.audioCtx && this.masterGain) {
      const now = this.audioCtx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.getTargetGain(), now, 0.12);
    }

    if (this.audioEl) {
      this.audioEl.volume = this.getTargetHtmlVolume();
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;

    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private teardownSynth(): void {
    if (this.lofiChordTimer !== null) {
      window.clearInterval(this.lofiChordTimer);
      this.lofiChordTimer = null;
    }
    for (const node of this.activeNodes) {
      try {
        node.stop?.();
      } catch {
        // already stopped
      }
      try {
        node.disconnect?.();
      } catch {
        // already disconnected
      }
    }
    this.activeNodes = [];
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
      this.masterGain = null;
    }
  }

  private teardownLocalAudio(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.onended = null;
    }
    for (const t of this.localTracks) {
      URL.revokeObjectURL(t.url);
    }
    this.localTracks = [];
    this.localTrackIndex = 0;
  }

  private startCountdown(durationMinutes?: number): void {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (!durationMinutes || durationMinutes <= 0) {
      this.state.durationMinutes = null;
      this.state.remainingSeconds = null;
      return;
    }

    const totalSec = Math.max(10, Math.round(durationMinutes * 60));
    this.state.durationMinutes = Math.round(durationMinutes);
    this.state.remainingSeconds = totalSec;

    this.countdownTimer = window.setInterval(() => {
      if (this.state.status !== 'playing' || this.state.remainingSeconds === null) {
        return;
      }
      const next = this.state.remainingSeconds - 1;
      if (next <= 3 && next > 0) {
        if (this.audioCtx && this.masterGain) {
          const now = this.audioCtx.currentTime;
          this.masterGain.gain.setTargetAtTime(0.01, now, 0.8);
        }
        if (this.audioEl) {
          this.audioEl.volume = Math.max(0.05, this.audioEl.volume * 0.55);
        }
      }
      if (next <= 0) {
        this.stop();
        return;
      }
      this.state.remainingSeconds = next;
      this.emit();
    }, 1000);
  }

  private updateMediaSession(title: string): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title,
          artist: 'Compañero Diario',
          album: 'Sonido de enfoque',
        });
      }
      navigator.mediaSession.playbackState =
        this.state.status === 'playing'
          ? 'playing'
          : this.state.status === 'paused'
            ? 'paused'
            : 'none';
      navigator.mediaSession.setActionHandler('play', () => this.resume());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
      navigator.mediaSession.setActionHandler(
        'nexttrack',
        this.localTracks.length > 1 ? () => this.playNextLocalTrack() : null
      );
    } catch {
      // MediaSession might be restricted in some environments
    }
  }

  private createNoiseBuffer(
    ctx: AudioContext,
    kind: 'brown' | 'pink',
    seconds = 4
  ): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      if (kind === 'brown') {
        let lastOut = 0;
        for (let i = 0; i < length; i += 1) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.02 * white) / 1.02;
          data[i] = Math.max(-1, Math.min(1, lastOut * 3.1));
        }
      } else {
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        for (let i = 0; i < length; i += 1) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.969 * b2 + white * 0.153852;
          b3 = 0.8665 * b3 + white * 0.3104856;
          b4 = 0.55 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.016898;
          const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
          b6 = white * 0.115926;
          data[i] = Math.max(-1, Math.min(1, pink * 0.11));
        }
      }
      // Smooth loop seam over first/last 200 samples
      const fadeSamples = Math.min(200, Math.floor(length / 4));
      for (let i = 0; i < fadeSamples; i += 1) {
        const w = i / fadeSamples;
        data[i] *= w;
        data[length - 1 - i] *= w;
      }
    }
    return buffer;
  }

  private startSynthesizedStyle(
    ctx: AudioContext,
    style: Exclude<FocusSoundStyle, 'archivo_local'>
  ): void {
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.001, ctx.currentTime);
    master.gain.setTargetAtTime(this.getTargetGain(), ctx.currentTime, 0.35);
    master.connect(ctx.destination);
    this.masterGain = master;

    if (style === 'ruido_cafe' || style === 'ruido_rosa') {
      const source = ctx.createBufferSource();
      source.buffer = this.createNoiseBuffer(
        ctx,
        style === 'ruido_cafe' ? 'brown' : 'pink',
        5
      );
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = style === 'ruido_cafe' ? 420 : 1850;
      filter.Q.value = 0.65;

      source.connect(filter);
      filter.connect(master);
      source.start();
      this.activeNodes.push(source, filter);
      return;
    }

    if (style === 'lluvia') {
      const baseNoise = ctx.createBufferSource();
      baseNoise.buffer = this.createNoiseBuffer(ctx, 'pink', 5);
      baseNoise.loop = true;

      const warmLowpass = ctx.createBiquadFilter();
      warmLowpass.type = 'lowpass';
      warmLowpass.frequency.value = 1400;

      const rainBand = ctx.createBiquadFilter();
      rainBand.type = 'bandpass';
      rainBand.frequency.value = 950;
      rainBand.Q.value = 0.6;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.18;

      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 260;

      lfo.connect(lfoDepth);
      lfoDepth.connect(rainBand.frequency);

      const bedGain = ctx.createGain();
      bedGain.gain.value = 0.72;

      baseNoise.connect(warmLowpass);
      warmLowpass.connect(rainBand);
      rainBand.connect(bedGain);
      bedGain.connect(master);

      baseNoise.start();
      lfo.start();
      this.activeNodes.push(baseNoise, warmLowpass, rainBand, lfo, lfoDepth, bedGain);
      return;
    }

    // lofi: subtle warm vinyl bed + soft slow chord pad
    const vinylNoise = ctx.createBufferSource();
    vinylNoise.buffer = this.createNoiseBuffer(ctx, 'brown', 4);
    vinylNoise.loop = true;

    const vinylFilter = ctx.createBiquadFilter();
    vinylFilter.type = 'lowpass';
    vinylFilter.frequency.value = 340;

    const vinylGain = ctx.createGain();
    vinylGain.gain.value = 0.28;

    vinylNoise.connect(vinylFilter);
    vinylFilter.connect(vinylGain);
    vinylGain.connect(master);
    vinylNoise.start();
    this.activeNodes.push(vinylNoise, vinylFilter, vinylGain);

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 680;
    padFilter.connect(master);
    this.activeNodes.push(padFilter);

    const chords = [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 349.23], // G7sus/warm
    ];
    let chordIndex = 0;

    const triggerChord = () => {
      if (!this.audioCtx || !this.masterGain || this.state.status !== 'playing') return;
      const now = this.audioCtx.currentTime;
      const freqs = chords[chordIndex % chords.length];
      chordIndex += 1;

      for (const freq of freqs) {
        const osc = this.audioCtx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);

        const voiceGain = this.audioCtx.createGain();
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(0.055, now + 0.9);
        voiceGain.gain.exponentialRampToValueAtTime(0.0005, now + 4.3);

        osc.connect(voiceGain);
        voiceGain.connect(padFilter);
        osc.start(now);
        osc.stop(now + 4.4);
      }
    };

    triggerChord();
    this.lofiChordTimer = window.setInterval(triggerChord, 4200);
  }

  startSoundscape(
    style: Exclude<FocusSoundStyle, 'archivo_local'>,
    durationMinutes?: number
  ): { ok: boolean; label: string; error?: string } {
    const label = STYLE_LABELS[style];
    const ctx = this.ensureAudioContext();
    if (!ctx) {
      return {
        ok: false,
        label,
        error: 'Este navegador no soporta audio Web Audio.',
      };
    }

    this.teardownSynth();
    this.teardownLocalAudio();
    this.state = {
      active: true,
      status: 'playing',
      style,
      trackLabel: label,
      durationMinutes: durationMinutes && durationMinutes > 0 ? Math.round(durationMinutes) : null,
      remainingSeconds:
        durationMinutes && durationMinutes > 0 ? Math.max(10, Math.round(durationMinutes * 60)) : null,
    };

    this.startSynthesizedStyle(ctx, style);
    this.startCountdown(durationMinutes);
    this.updateMediaSession(label);
    this.emit();
    return { ok: true, label };
  }

  async loadLocalFiles(
    fileList: FileList | File[],
    durationMinutes?: number
  ): Promise<{ ok: boolean; label: string; count: number; error?: string }> {
    const files = Array.from(fileList).filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|flac|opus)$/i.test(f.name)
    );
    if (files.length === 0) {
      return {
        ok: false,
        label: '',
        count: 0,
        error: 'No seleccionaste ningún archivo de audio compatible.',
      };
    }

    this.teardownSynth();
    this.teardownLocalAudio();

    this.localTracks = files.map((file) => ({
      name: file.name.replace(/\.[^/.]+$/, ''),
      url: URL.createObjectURL(file),
    }));
    this.localTrackIndex = 0;

    if (!this.audioEl) {
      this.audioEl = new Audio();
    }
    this.audioEl.volume = this.getTargetHtmlVolume();

    const ok = await this.playLocalIndex(0);
    if (!ok) {
      return {
        ok: false,
        label: this.localTracks[0]?.name || 'Audio local',
        count: this.localTracks.length,
        error: 'No se pudo iniciar la reproducción del audio elegido.',
      };
    }

    this.startCountdown(durationMinutes ?? this.state.durationMinutes ?? undefined);
    this.emit();
    return {
      ok: true,
      label: this.state.trackLabel,
      count: this.localTracks.length,
    };
  }

  private async playLocalIndex(index: number): Promise<boolean> {
    if (!this.audioEl || this.localTracks.length === 0) return false;
    const idx = ((index % this.localTracks.length) + this.localTracks.length) % this.localTracks.length;
    this.localTrackIndex = idx;
    const track = this.localTracks[idx];

    this.audioEl.src = track.url;
    this.audioEl.loop = this.localTracks.length === 1;
    this.audioEl.onended = () => {
      if (this.localTracks.length > 1) {
        void this.playNextLocalTrack();
      }
    };

    try {
      await this.audioEl.play();
      this.state = {
        ...this.state,
        active: true,
        status: 'playing',
        style: 'archivo_local',
        trackLabel: track.name,
      };
      this.updateMediaSession(track.name);
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  async playNextLocalTrack(): Promise<void> {
    if (this.localTracks.length <= 1) return;
    await this.playLocalIndex(this.localTrackIndex + 1);
  }

  pause(): void {
    if (!this.state.active || this.state.status === 'paused') return;
    if (this.state.style === 'archivo_local' && this.audioEl) {
      this.audioEl.pause();
    } else if (this.audioCtx && this.audioCtx.state === 'running') {
      void this.audioCtx.suspend().catch(() => {});
    }
    this.state.status = 'paused';
    this.updateMediaSession(this.state.trackLabel);
    this.emit();
  }

  resume(): void {
    if (!this.state.active || this.state.status === 'playing') return;
    if (this.state.style === 'archivo_local' && this.audioEl) {
      void this.audioEl.play().catch(() => {});
    } else if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    this.state.status = 'playing';
    this.updateMediaSession(this.state.trackLabel);
    this.emit();
  }

  togglePause(): void {
    if (this.state.status === 'playing') {
      this.pause();
    } else if (this.state.status === 'paused') {
      this.resume();
    }
  }

  stop(): void {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.teardownSynth();
    this.teardownLocalAudio();
    this.state = {
      active: false,
      status: 'idle',
      style: null,
      trackLabel: '',
      remainingSeconds: null,
      durationMinutes: null,
    };
    this.updateMediaSession('');
    this.emit();
  }
}

export const focusAudioEngine = new FocusAudioEngine();
