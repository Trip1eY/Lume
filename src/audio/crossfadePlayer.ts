export const CROSSFADE_SECONDS = 4;
export const PRELOAD_SECONDS = 10;

function createDeck() {
  const media = new Audio();
  media.crossOrigin = 'anonymous';
  media.preload = 'auto';
  return { media, gain: null as GainNode | null, level: 0 };
}

type Deck = ReturnType<typeof createDeck>;
interface PreparedTrack {
  deck: Deck;
  fadeSeconds: number;
  immediate: boolean;
  starting: boolean;
  handoff: () => void;
  failed: (message: string) => void;
}
export interface CrossfadeProgress {
  readonly start: number;
  readonly duration: number;
  readonly from: number;
  readonly to: number;
}
interface Fade extends CrossfadeProgress {
  next: PreparedTrack;
  outgoing: Deck;
}

function progressAt(media: HTMLMediaElement, secondsAhead = 0) {
  return Number.isFinite(media.duration) && media.duration > 0
    ? Math.min(1, (media.currentTime + secondsAhead) / media.duration) : 0;
}

const fadeIn = Float32Array.from({ length: 65 }, (_, i) => Math.sin(Math.PI * i / 128));
const fadeOut = Float32Array.from(fadeIn).reverse();

// Only the foreground deck publishes the playback clock. Both decks feed the same analyser.
export class CrossfadePlayer extends EventTarget {
  private readonly decks = [createDeck(), createDeck()];
  private active = this.decks[0];
  private context: AudioContext | null = null;
  protected analyser: AnalyserNode | null = null;
  private volume = 1;
  private crossfadeEnabled = false;
  private prepared: PreparedTrack | null = null;
  private fade: Fade | null = null;
  private timer: number | undefined;
  private wake: number | undefined;

  constructor() {
    super();
    this.setLevel(this.active, 1);
    for (const deck of this.decks) {
      for (const type of ['play', 'pause', 'seeking', 'seeked', 'loadedmetadata', 'durationchange', 'timeupdate', 'canplay', 'progress', 'waiting', 'ended', 'error']) {
        deck.media.addEventListener(type, () => this.mediaEvent(deck, type));
      }
    }
  }

  get element() { return this.active.media; }
  get mixing() { return this.fade !== null; }
  getCrossfadeProgress = (): CrossfadeProgress | null => this.fade;
  subscribeCrossfade = (listener: () => void) => {
    this.addEventListener('crossfadechange', listener);
    return () => this.removeEventListener('crossfadechange', listener);
  };
  private get clock() { return this.context?.currentTime ?? performance.now() / 1000; }

  unlock() {
    if (!this.context) {
      try {
        const Context = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.context = new Context();
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = 1024;
        this.analyser.smoothingTimeConstant = 0.66;
        this.analyser.connect(this.context.destination);
        for (const deck of this.decks) {
          const gain = this.context.createGain();
          gain.connect(this.analyser);
          this.context.createMediaElementSource(deck.media).connect(gain);
          deck.gain = gain;
          this.setLevel(deck, deck.level);
        }
      } catch (error) {
        console.warn('[Lume] Web Audio unavailable', error);
      }
    }
    if (this.context?.state === 'suspended') return this.context.resume();
    return Promise.resolve();
  }

  private setLevel(deck: Deck, level: number) {
    deck.level = level;
    if (deck.gain) {
      deck.gain.gain.cancelScheduledValues(0);
      deck.gain.gain.value = level;
    }
    deck.media.volume = this.volume * (deck.gain ? 1 : level);
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume));
    for (const deck of this.decks) deck.media.volume = this.volume * (deck.gain ? 1 : deck.level);
  }

  setCrossfadeEnabled(enabled: boolean) {
    if (this.crossfadeEnabled === enabled) return;
    this.crossfadeEnabled = enabled;
    // Recheck a buffered successor now. A fade already in progress keeps its scheduled curve.
    if (this.prepared) {
      window.clearTimeout(this.wake);
      this.tick();
    }
  }

  private release(deck: Deck) {
    this.setLevel(deck, 0);
    if (!deck.media.hasAttribute('src')) return;
    deck.media.pause();
    deck.media.removeAttribute('src');
    deck.media.load();
  }

  private clearFade() {
    if (!this.fade) return;
    this.fade = null;
    window.clearInterval(this.timer);
    this.dispatchEvent(new Event('crossfadechange'));
  }

  cancelTransition() {
    this.prepared = null;
    this.clearFade();
    window.clearTimeout(this.wake);
    this.setLevel(this.active, 1);
    this.release(this.decks.find(deck => deck !== this.active)!);
  }

  clear() {
    this.cancelTransition();
    this.release(this.active);
    this.dispatchEvent(new Event('sourcechange'));
  }

  async play() {
    const media = this.element;
    await this.unlock();
    if (media === this.element && media.hasAttribute('src')) await media.play();
  }

  pause() {
    this.cancelTransition();
    this.element.pause();
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds) || !this.element.hasAttribute('src')) return;
    this.cancelTransition();
    const duration = this.element.duration;
    this.element.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(duration) ? duration : seconds));
  }

  prepare(src: string, immediate: boolean, handoff: () => void, failed: (message: string) => void, fadeSeconds = CROSSFADE_SECONDS) {
    this.cancelTransition();
    const deck = this.decks.find(d => d !== this.active)!;
    this.prepared = { deck, immediate, handoff, failed, fadeSeconds, starting: false };
    deck.media.src = src;
    deck.media.load();
    this.tick();
  }

  startPrepared() {
    if (this.prepared) this.prepared.immediate = true;
    this.tick();
  }

  private mediaEvent(deck: Deck, type: string) {
    if ((type === 'ended' && !deck.media.ended) || (type === 'error' && !deck.media.error)) return;
    const next = this.prepared ?? this.fade?.next;
    if (next?.deck === deck && deck !== this.active && (type === 'error' || type === 'ended')) {
      const message = deck.media.error?.message || '下一首音频无法播放';
      this.cancelTransition();
      next.failed(message);
      return;
    }
    if (this.fade && deck === this.fade.outgoing && (type === 'ended' || type === 'error')) {
      this.finish(this.fade);
      return;
    }
    if (type === 'waiting' && this.fade?.next.deck === deck && deck !== this.active) {
      // The incoming stream stalled before handoff. Keep the current song at full level and retry when buffered.
      const next = this.fade.next;
      this.clearFade();
      this.setLevel(this.active, 1);
      this.setLevel(deck, 0);
      deck.media.pause();
      deck.media.currentTime = 0;
      this.prepared = next;
      next.starting = false;
      return;
    }
    if (deck === this.active) this.dispatchEvent(new Event(type));
    if (type === 'timeupdate' || type === 'canplay' || type === 'progress' || type === 'seeked' || type === 'ended') this.tick();
  }

  private promote(next: PreparedTrack) {
    this.active = next.deck;
    next.handoff();
    this.dispatchEvent(new Event('sourcechange'));
  }

  private finish(fade: Fade) {
    if (this.fade !== fade) return;
    if (this.active !== fade.next.deck) this.promote(fade.next);
    this.cancelTransition();
  }

  private tick() {
    if (this.fade) {
      const fade = this.fade;
      const p = Math.min(1, (this.clock - fade.start) / fade.duration);
      if (!fade.outgoing.gain) this.setLevel(fade.outgoing, Math.cos(p * Math.PI / 2));
      if (!fade.next.deck.gain) this.setLevel(fade.next.deck, Math.sin(p * Math.PI / 2));
      if (p >= 0.5 && this.active !== fade.next.deck) this.promote(fade.next);
      if (p >= 1) this.finish(fade);
      return;
    }
    const next = this.prepared;
    if (!next || next.starting || next.deck.media.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
    const outgoing = this.element;
    const incoming = next.deck.media;
    const duration = this.crossfadeEnabled
      ? Math.min(next.fadeSeconds, outgoing.duration / 2 || Infinity, incoming.duration / 2 || Infinity)
      : 0;
    const remaining = outgoing.duration - outgoing.currentTime;
    if (!next.immediate && !outgoing.ended) {
      if (!duration || outgoing.paused || outgoing.seeking || !Number.isFinite(remaining)) return;
      if (remaining > duration) {
        window.clearTimeout(this.wake);
        this.wake = window.setTimeout(() => this.tick(), Math.max(30, 1000 * (remaining - duration) / outgoing.playbackRate));
        return;
      }
    }
    // If byte ranges are known, require audio for the full overlap before attenuating the outgoing deck.
    const overlap = Math.max(0, Math.min(duration, remaining));
    const buffered = incoming.buffered;
    const ready = buffered.length
      ? buffered.start(0) <= 0.05 && buffered.end(0) + 0.02 >= overlap
      : incoming.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA;
    if (!outgoing.paused && overlap > 0 && !ready) return;
    next.starting = true;
    incoming.play().then(() => {
      if (this.prepared !== next) return;
      this.prepared = null;
      const span = outgoing.paused || outgoing.ended ? 0 : Math.min(duration, outgoing.duration - outgoing.currentTime);
      if (!(span > 0.07)) {
        this.promote(next);
        this.cancelTransition();
        return;
      }
      const fade: Fade = {
        next, outgoing: this.active, start: this.clock, duration: span,
        from: progressAt(outgoing), to: progressAt(incoming, span),
      };
      this.fade = fade;
      fade.outgoing.gain?.gain.setValueCurveAtTime(fadeOut, fade.start, span);
      next.deck.gain?.gain.setValueCurveAtTime(fadeIn, fade.start, span);
      this.timer = window.setInterval(() => this.tick(), 30);
      this.dispatchEvent(new Event('crossfadechange'));
    }).catch((error: Error) => {
      if (this.prepared !== next) return;
      this.cancelTransition();
      next.failed(error.message || '下一首音频无法播放');
    });
  }
}
