import test from 'node:test';
import assert from 'node:assert/strict';
import { CrossfadePlayer } from '../src/audio/crossfadePlayer.ts';

class Media extends EventTarget {
  static HAVE_METADATA = 1;
  static HAVE_CURRENT_DATA = 2;
  static HAVE_FUTURE_DATA = 3;
  static HAVE_ENOUGH_DATA = 4;
  static decks = [];
  constructor() {
    super();
    Media.decks.push(this);
  }
  src = '';
  currentTime = 0;
  duration = 100;
  paused = true;
  readyState = 0;
  seekable = { length: 1, start: () => 0, end: () => this.duration };
  buffered = this.seekable;
  playCount = 0;
  async play() { this.paused = false; this.playCount++; }
  pause() { this.paused = true; }
  hasAttribute(key) { return !!this[key]; }
  getAttribute(key) { return this[key] || null; }
  removeAttribute(key) { this[key] = ''; }
  load() { this.readyState = 0; this.currentTime = 0; }
  ready() { this.readyState = 4; this.dispatchEvent(new Event('canplay')); }
}

function fixture(t, paused = true, resume = 'position') {
  globalThis.window = globalThis;
  globalThis.Audio = globalThis.HTMLMediaElement = Media;
  Media.decks = [];
  const player = new CrossfadePlayer();
  t.after(() => player.clear());
  const [outgoing, incoming] = Media.decks;
  outgoing.src = 'old';
  outgoing.currentTime = 6.5;
  outgoing.paused = paused;
  player.setCrossfadeEnabled(true);
  const events = [];
  player.prepare('new', true, () => events.push('promoted'), () => events.push('failed'), 0, resume);
  return { player, outgoing, incoming, events };
}

test('paused quality change switches decks without calling play', t => {
  const { player, outgoing, incoming, events } = fixture(t);
  incoming.ready();
  assert.equal(player.element, outgoing);
  incoming.dispatchEvent(new Event('seeked'));
  assert.equal(player.element, incoming);
  assert.equal(player.element.currentTime, 6.5);
  assert.equal(incoming.playCount, 0);
  assert.equal(outgoing.src, '');
  assert.deepEqual(events, ['promoted']);
});

test('metadata-only preview and quality replacement cannot unpause the player', async t => {
  for (const resume of ['position', 'start']) {
    const { player, incoming, outgoing, events } = fixture(t, true, resume);
    incoming.readyState = Media.HAVE_METADATA;
    incoming.dispatchEvent(new Event('loadedmetadata'));
    incoming.dispatchEvent(new Event('seeked'));
    await Promise.resolve();
    assert.equal(player.element, outgoing);
    assert.equal(incoming.playCount, 0);
    incoming.ready();
    assert.equal(player.element, incoming);
    assert.equal(incoming.playCount, 0);
    assert.deepEqual(events, ['promoted']);
  }
});

test('quality change compensates for seek latency without mixing the same track', async t => {
  const { player, outgoing, incoming, events } = fixture(t, false);
  incoming.ready();
  outgoing.currentTime = 8;
  incoming.dispatchEvent(new Event('seeked'));
  assert.equal(incoming.currentTime, 8);
  incoming.dispatchEvent(new Event('seeked'));
  await Promise.resolve();
  assert.equal(player.element, incoming);
  assert.equal(player.mixing, false);
  assert.equal(incoming.playCount, 1);
  assert.deepEqual(events, ['promoted']);
});

test('unseekable quality replacement keeps the old source', t => {
  const { player, outgoing, incoming, events } = fixture(t);
  incoming.seekable = { length: 0 };
  incoming.ready();
  assert.equal(player.element, outgoing);
  assert.equal(outgoing.currentTime, 6.5);
  assert.deepEqual(events, ['failed']);
});

test('seek during a quality change cancels the pending handoff', t => {
  const { player, outgoing, incoming, events } = fixture(t);
  incoming.ready();
  player.seek(12);
  incoming.dispatchEvent(new Event('seeked'));
  assert.equal(player.element, outgoing);
  assert.equal(outgoing.currentTime, 12);
  assert.deepEqual(events, []);
});

test('a preview uses its own timeline and respects pause', t => {
  const { player, incoming } = fixture(t, true, 'start');
  incoming.ready();
  assert.equal(player.element, incoming);
  assert.equal(incoming.currentTime, 0);
  assert.equal(incoming.playCount, 0);
});

test('recover at the same position even if a network error paused the old deck', async t => {
  const { player, incoming, events } = fixture(t, true, 'reconnect');
  incoming.ready();
  assert.equal(incoming.currentTime, 6.5);
  incoming.dispatchEvent(new Event('seeked'));
  await Promise.resolve();
  assert.equal(player.element, incoming);
  assert.equal(incoming.paused, false);
  assert.equal(player.alreadyRetried, true);
  assert.equal(player.mixing, false);
  assert.deepEqual(events, ['promoted']);
});

test('an interrupted play request cannot report failure after pause or handoff', async t => {
  for (const action of ['pause', 'switch']) {
    const { player, outgoing, incoming } = fixture(t);
    player.cancelTransition();
    player.unlock = async () => {};
    let rejectPlay;
    outgoing.play = () => new Promise((_, reject) => { rejectPlay = reject; });
    const playing = player.play();
    await Promise.resolve();
    if (action === 'pause') player.pause();
    else {
      player.prepare('another', true, () => {}, assert.fail);
      incoming.ready();
      await Promise.resolve();
      assert.equal(player.element, incoming);
    }
    rejectPlay(new DOMException('interrupted by pause()', 'AbortError'));
    await assert.doesNotReject(playing);
  }
});

test('real play failures are still reported and pausing during unlock wins', async t => {
  const { player, outgoing } = fixture(t);
  player.cancelTransition();
  player.unlock = async () => {};
  const first = player.play();
  player.pause();
  await first;
  assert.equal(outgoing.playCount, 0);
  outgoing.play = async () => { throw new DOMException('blocked', 'NotAllowedError'); };
  await assert.rejects(player.play(), { name: 'NotAllowedError' });
});

test('foreground clock detects a silent stall once, not during pause or after switching', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player, incoming } = fixture(t, true, null);
  let problems = 0;
  player.addEventListener('playbackproblem', () => { problems++; });
  incoming.ready();
  await Promise.resolve();
  incoming.currentTime = 1.35;
  t.mock.timers.tick(6000);
  assert.equal(problems, 0);
  t.mock.timers.tick(6000);
  assert.equal(problems, 1);
  assert.equal(player.needsReconnect, true);
  incoming.error = { message: 'lost range' };
  incoming.dispatchEvent(new Event('error'));
  assert.equal(problems, 1);
  player.pause();
  t.mock.timers.tick(30000);
  assert.equal(problems, 1);
});

test('a recovered song gets another retry only after sustained progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player, incoming } = fixture(t, false, 'reconnect');
  incoming.ready();
  incoming.dispatchEvent(new Event('seeked'));
  await Promise.resolve();
  assert.equal(player.alreadyRetried, true);
  incoming.currentTime += 5;
  t.mock.timers.tick(6000);
  assert.equal(player.alreadyRetried, false);
  let problems = 0;
  player.addEventListener('playbackproblem', () => { problems++; });
  incoming.error = { message: 'network' };
  incoming.dispatchEvent(new Event('error'));
  assert.equal(problems, 1);
});

test('a never-ready stream times out without replacing the current song', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player, outgoing, incoming, events } = fixture(t, false, null);
  player.setCrossfadeEnabled(false);
  t.mock.timers.tick(15001);
  assert.deepEqual(events, ['failed']);
  assert.equal(player.element, outgoing);
  assert.equal(incoming.src, '');
  incoming.ready();
  assert.deepEqual(events, ['failed']);
});

test('metadata alone can start a paused player, but never fades a running song', async t => {
  for (const paused of [true, false]) {
    const { player, incoming, outgoing, events } = fixture(t, paused, null);
    player.prepare('new', true, () => events.push('promoted'), assert.fail);
    incoming.readyState = Media.HAVE_METADATA;
    incoming.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    assert.equal(incoming.playCount, paused ? 1 : 0);
    assert.equal(player.element, paused ? incoming : outgoing);
    assert.equal(player.mixing, false);
    assert.equal(outgoing.volume, paused ? 0 : 1);
  }
});

test('overlap must fit in a single buffered range at the actual initial media time', async t => {
  const { player, incoming, outgoing } = fixture(t, false, null);
  player.prepare('new', true, () => {}, assert.fail);
  incoming.currentTime = 0.4;
  incoming.buffered = { length: 2, start: i => [0, 0.4][i], end: i => [0.1, 4][i] };
  incoming.ready();
  assert.equal(incoming.playCount, 0);
  assert.equal(outgoing.volume, 1);
  incoming.buffered.end = i => [0.1, 4.4][i];
  incoming.dispatchEvent(new Event('progress'));
  await Promise.resolve();
  assert.equal(incoming.playCount, 1);
  assert.equal(player.mixing, true);
});

test('WebKit interruptions resume both decks and a rejected gain curve still completes', async t => {
  const { player, incoming, outgoing, events } = fixture(t, false, null);
  const gains = [];
  const context = {
    state: 'interrupted', currentTime: 1, resumes: 0,
    async resume() { this.resumes++; this.state = 'running'; },
    createAnalyser() { return { connect() {} }; },
    createMediaElementSource() { return { connect() {} }; },
    createGain() {
      const gain = {
        value: 0, cancelScheduledValues() {},
        setValueCurveAtTime() { if (gain === gains[1]) throw new Error('curve unavailable'); },
      };
      gains.push(gain);
      return { connect() {}, gain };
    },
  };
  t.after(() => { delete window.AudioContext; });
  window.AudioContext = class { constructor() { return context; } };
  await player.unlock();
  assert.equal(context.resumes, 1);
  player.prepare('next', true, () => events.push('promoted'), assert.fail);
  context.state = 'interrupted';
  incoming.ready();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.resumes, 2);
  assert.equal(player.mixing, true);
  context.currentTime = 3;
  incoming.dispatchEvent(new Event('timeupdate'));
  assert.equal(player.element, incoming);
  assert.ok(gains.every(gain => Math.abs(gain.value - Math.SQRT1_2) < 0.001));
  context.currentTime = 5;
  incoming.dispatchEvent(new Event('timeupdate'));
  assert.equal(player.mixing, false);
  assert.equal(outgoing.src, '');
  assert.equal(gains[1].value, 1);
  assert.deepEqual(events, ['promoted']);
});
