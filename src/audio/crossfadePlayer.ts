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
  resume: 'position' | 'start' | 'reconnect' | null;
  seeks: number;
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
  manualGain: boolean;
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
  private deadline: number | undefined;
  private progressTimer: number | undefined;
  private playTicket = 0;
  private wantsPlayback = false;
  private interrupted = false;
  private retried = false;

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
  get needsReconnect() { return this.interrupted || !!this.element.error; }
  get alreadyRetried() { return this.retried; }
  get mediaSources() { return this.decks.map(deck => deck.media.getAttribute('src')); }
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
    return this.resumeContext() ?? Promise.resolve();
  }

  private resumeContext() {
    // WebKit also reports "interrupted" after system audio interruptions.
    const state: string | undefined = this.context?.state;
    if (this.context && (state === 'suspended' || state === 'interrupted')) return this.context.resume();
    return null;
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
    window.clearTimeout(this.deadline);
    this.setLevel(this.active, 1);
    this.release(this.decks.find(deck => deck !== this.active)!);
  }

  clear() {
    this.stopMonitoring();
    this.interrupted = this.retried = false;
    this.cancelTransition();
    this.release(this.active);
    this.dispatchEvent(new Event('sourcechange'));
  }

  private stopMonitoring() {
    ++this.playTicket;
    this.wantsPlayback = false;
    window.clearTimeout(this.progressTimer);
  }

  private interrupt() {
    if (!this.wantsPlayback || this.interrupted || this.element.ended) return;
    window.clearTimeout(this.progressTimer);
    this.interrupted = true;
    this.dispatchEvent(new Event('playbackproblem'));
  }

  // A pending play() or a broken byte range can leave paused=false indefinitely
  // without emitting an error. Only the foreground clock counts as progress.
  private monitor() {
    window.clearTimeout(this.progressTimer);
    const media = this.element;
    if (!this.wantsPlayback || !media.hasAttribute('src') || media.ended) return;
    const start = media.currentTime;
    this.progressTimer = window.setTimeout(() => {
      if (media !== this.element || !this.wantsPlayback || media.ended) return;
      const elapsed = media.currentTime - start;
      if (Math.abs(elapsed) < 0.01) {
        this.interrupt();
        return;
      }
      if (elapsed >= 3) this.retried = false;
      this.interrupted = false;
      this.monitor();
    }, 6000);
  }

  async play() {
    const media = this.element;
    const ticket = ++this.playTicket;
    try {
      await this.unlock();
      if (ticket !== this.playTicket || media !== this.element || !media.hasAttribute('src')) return;
      this.wantsPlayback = true;
      const playing = media.play();
      this.monitor();
      await playing;
    } catch (error) {
      // A pause, handoff or newer play request owns the player now.
      if (ticket !== this.playTicket || media !== this.element) return;
      if (media.error) { this.interrupt(); return; }
      this.stopMonitoring();
      throw error;
    }
  }

  pause() {
    this.stopMonitoring();
    this.cancelTransition();
    this.element.pause();
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds) || !this.element.hasAttribute('src')) return;
    this.cancelTransition();
    const duration = this.element.duration;
    this.element.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(duration) ? duration : seconds));
    this.interrupted = false;
    this.monitor();
  }

  prepare(src: string, immediate: boolean, handoff: () => void, failed: (message: string) => void,
    fadeSeconds = CROSSFADE_SECONDS, resume: PreparedTrack['resume'] = null) {
    this.cancelTransition();
    const deck = this.decks.find(d => d !== this.active)!;
    this.prepared = { deck, immediate, handoff, failed, fadeSeconds, starting: false, resume, seeks: 0 };
    if (immediate) this.limitWait(this.prepared);
    deck.media.src = src;
    deck.media.load();
    this.tick();
  }

  private limitWait(request: PreparedTrack) {
    window.clearTimeout(this.deadline);
    this.deadline = window.setTimeout(() => {
      if (this.prepared !== request) return;
      this.cancelTransition();
      request.failed(request.resume === 'position' || request.resume === 'start'
        ? '切换音质超时，已保留原音质' : '音频加载超时，请重试');
    }, 15000);
  }

  startPrepared() {
    if (this.prepared && !this.prepared.immediate) {
      this.prepared.immediate = true;
      this.limitWait(this.prepared);
    }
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
    if (deck === this.active) {
      if (type === 'error') this.interrupt();
      if (type === 'ended') this.stopMonitoring();
      this.dispatchEvent(new Event(type));
    }
    if (type === 'timeupdate' || type === 'canplay' || type === 'progress' || type === 'seeked' ||
        type === 'ended' || type === 'loadedmetadata' || type === 'durationchange') this.tick();
  }

  private promote(next: PreparedTrack) {
    this.stopMonitoring();
    this.active = next.deck;
    this.wantsPlayback = !this.element.paused;
    this.interrupted = false;
    this.retried = next.resume === 'reconnect';
    this.monitor();
    next.handoff();
    // A refreshed URL retains the same track analysis and timeline.
    this.dispatchEvent(new Event(next.resume === 'reconnect' ? 'seeked' : 'sourcechange'));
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
      if (fade.manualGain) {
        this.setLevel(fade.outgoing, Math.cos(p * Math.PI / 2));
        this.setLevel(fade.next.deck, Math.sin(p * Math.PI / 2));
      }
      if (p >= 0.5 && this.active !== fade.next.deck) this.promote(fade.next);
      if (p >= 1) this.finish(fade);
      return;
    }
    const next = this.prepared;
    if (!next || next.starting) return;
    const outgoing = this.element;
    const incoming = next.deck.media;
    if (next.resume) {
      if (incoming.readyState < HTMLMediaElement.HAVE_METADATA || incoming.seeking) return;
      if (next.resume === 'position' || next.resume === 'reconnect') {
        if (!Number.isFinite(incoming.duration) || incoming.duration <= 0) return;
        const target = Math.min(outgoing.currentTime, Math.max(0, incoming.duration - 0.1));
        const ranges = incoming.seekable;
        let reachable = target === 0;
        for (let i = 0; i < ranges.length; i++) {
          if (ranges.start(i) <= target && ranges.end(i) >= target) reachable = true;
        }
        // The outgoing deck keeps playing while the new range loads. Recheck
        // at handoff, with a bounded retry for slow or inaccurate seeks.
        const drift = Math.abs(target - incoming.currentTime);
        const needsSeek = drift > (outgoing.paused ? 0.05 : 0.2) || (!next.seeks && target > 0);
        if (needsSeek && (!reachable || next.seeks >= 3)) {
          if (incoming.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
          this.cancelTransition();
          next.failed('新音源暂时无法定位，已保留原音质');
          return;
        }
        if (needsSeek) {
          next.seeks++;
          try {
            incoming.currentTime = target;
          } catch {
            this.cancelTransition();
            next.failed('新音源无法定位，已保留原音质');
          }
          return;
        }
      }
      if (next.resume !== 'reconnect' && outgoing.paused) {
        if (incoming.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        this.prepared = null;
        this.promote(next);
        this.cancelTransition();
        return;
      }
    }
    const duration = this.crossfadeEnabled
      ? Math.min(next.fadeSeconds, outgoing.duration / 2 || Infinity, incoming.duration / 2 || Infinity)
      : 0;
    // WKWebView may preload only metadata until play(). Let a direct start
    // request more data, but never attenuate a playing deck on metadata alone.
    const directStart = (next.immediate || outgoing.ended) && (outgoing.paused || outgoing.ended || !duration);
    if (incoming.readyState < (directStart ? HTMLMediaElement.HAVE_METADATA : HTMLMediaElement.HAVE_FUTURE_DATA)) return;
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
    if (!outgoing.paused && overlap > 0) {
      let ready = !buffered.length && incoming.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA;
      for (let i = 0; i < buffered.length; i++) {
        if (buffered.start(i) <= incoming.currentTime + 0.05 &&
            buffered.end(i) + 0.02 >= incoming.currentTime + overlap) {
          ready = true;
          break;
        }
      }
      if (!ready) return;
    }
    next.starting = true;
    const contextReady = this.resumeContext();
    const playing = incoming.play();
    const started = () => {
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
        manualGain: !this.active.gain || !next.deck.gain,
      };
      this.fade = fade;
      if (!fade.manualGain) {
        try {
          fade.outgoing.gain!.gain.setValueCurveAtTime(fadeOut, fade.start, span);
          next.deck.gain!.gain.setValueCurveAtTime(fadeIn, fade.start, span);
        } catch {
          // Both decks must still finish the handoff if Web Audio rejects
          // a curve (for example, when a previous fade was just cancelled).
          fade.manualGain = true;
          this.setLevel(fade.outgoing, 1);
          this.setLevel(next.deck, 0);
        }
      }
      this.timer = window.setInterval(() => this.tick(), 30);
      this.dispatchEvent(new Event('crossfadechange'));
    };
    const failed = (error: Error) => {
      if (this.prepared !== next) return;
      this.cancelTransition();
      next.failed(error.message || '下一首音频无法播放');
    };
    (contextReady ? Promise.all([contextReady, playing]) : playing).then(started, failed);
  }
}
