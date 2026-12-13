import test from 'node:test';
import assert from 'node:assert/strict';
import { markerCache, platformIntelligence, recordingOf } from '../src/audio/platformMarkers.ts';
import { ClimaxEnvelope, validatedIntelligence } from '../src/audio/trackIntelligence.ts';
import { formatClimaxInterval } from '../src/utils/playbackLabels.ts';

const ne = { platform: 'netease', id: '1' };
const qq = { platform: 'qq', id: '1' };
const marker = { rangeMs: [40500, 56500] };
const stanza = (start, text = ['落日要去哪里', '风吹过这座城', '谁在远方等你', '天亮以后再见']) =>
  text.map((line, i) => ({ text: line, startTime: start + i * 4, endTime: start + i * 4 + 4 }));
const lines = [...stanza(41), ...stanza(101)];
const ranges = info => info.climaxes.map(s => [s.startTime, s.endTime, s.origin]);

test('a direct provider interval works before lyrics and the same anchor can extend backwards', () => {
  const first = platformIntelligence(ne, marker, [], 200);
  assert.equal(first.source, 'platform');
  assert.deepEqual(ranges(first), [[40.5, 56.5, 'netease']]);
  assert.equal(first.climaxes[0].confidence, undefined);
  assert.match(formatClimaxInterval(first.climaxes[0], first.mood), /网易云副歌/);
  const later = platformIntelligence(ne, { rangeMs: [100500, 116500] }, [...lines, ...stanza(161)], 200);
  assert.deepEqual(ranges(later), [[40.5, 56.5, 'lyrics'], [100.5, 116.5, 'netease'], [160.5, 176.5, 'lyrics']]);
  assert.equal(validatedIntelligence({ ...first, source: 'rule' }, 200).climaxes.length, 0);
  assert.equal(validatedIntelligence({ ...first, climaxes: [{...first.climaxes[0], origin: 'unknown'}] }, 200).climaxes.length, 0);
});

test('only matching lyric runs near the QQ preview entrance can confirm it', () => {
  const first = stanza(41, ['Shadows rising!', 'Out of sight', 'Follow the lights', 'Down to the shore']);
  const repeat = stanza(101, ['SHADOWS RISING', 'out of sight', 'Follow the lights', 'Down to the shore.']);
  const matched = platformIntelligence(qq, marker, [...first, ...repeat], 200);
  assert.deepEqual(ranges(matched), [[40.5, 56.5, 'qq'], [100.5, 116.5, 'lyrics']]);
  const unrelated = [...first, ...stanza(80), ...stanza(120)];
  const chant = Array(4).fill('单句循环没有变化');
  const drift = stanza(101).map((s, i) => ({ ...s, startTime: s.startTime + 2 * i }));
  for (const weak of [[], unrelated, [...stanza(41, chant), ...stanza(100, chant)], [...stanza(41), ...drift],
    [...stanza(45), ...stanza(101)], [...first, repeat[0]], Array(1501).fill(first[0])]) {
    assert.equal(platformIntelligence(qq, marker, weak, 200), null);
  }
  assert.equal(platformIntelligence(ne, marker, unrelated, 200).climaxes.length, 1);
  assert.equal(platformIntelligence(qq, { rangeMs: [0, 16000] }, [...stanza(0), ...stanza(120)], 200), null);
  assert.equal(platformIntelligence(qq, { rangeMs: [40500, 110000] }, [...stanza(41), ...stanza(150)], 200), null);
});

test('recording identity and time checks reject wrong versions, invalid intervals and incomplete playback', () => {
  const kg = recordingOf({ kugouHash: 'ABC123', kugouAudioId: 44, kugouAlbumAudioId: 48 });
  assert.deepEqual(kg, { platform: 'kugou', id: 'abc123', audioId: 44 });
  assert.equal(recordingOf({ path: 'local.mp3' }), undefined);
  assert.equal(platformIntelligence(kg, marker, [], 200), null);
  assert.equal(platformIntelligence(kg, { ...marker, audioId: 48 }, [], 200), null);
  assert.equal(platformIntelligence(kg, { ...marker, audioId: 44 }, [], 200).climaxes[0].origin, 'kugou');
  for (const bad of [null, {}, { rangeMs: null }, ...[
    [500], [40000, 47999], [-1, 8000], [0, 78000], [29000, 12000], [180000, 201000],
    [45000, Infinity], [20000, null], ['40500', '56500'],
  ].map(rangeMs => ({ rangeMs }))]) assert.equal(platformIntelligence(ne, bad, lines, 200), null);
  for (const duration of [0, NaN, 44, 721, 60, 198.99]) {
    assert.equal(platformIntelligence(ne, marker, lines, duration, 200), null);
  }
  assert.ok(platformIntelligence(ne, marker, lines, 199.1, 200));
});

test('the cache shares in-flight requests by platform and uses inline QQ times without a lookup', async () => {
  let calls = 0;
  const load = markerCache(async () => { calls++; return marker; });
  const first = load(ne);
  assert.equal(load({ ...ne }), first);
  assert.equal(await first, marker);
  assert.equal(await load({ ...ne }), marker);
  assert.equal(calls, 1);
  assert.equal(await load(qq), marker);
  assert.deepEqual(await load(recordingOf({ qqMid: '2', qqPreviewMs: [22000, 30500] })), { rangeMs: [22000, 30500] });
  assert.equal(calls, 2);
  for (let id = 2; id <= 65; id++) await load({ ...ne, id: String(id) });
  assert.notEqual(load(ne), first);
  const fail = markerCache(async () => { throw new Error('offline'); });
  assert.equal(await fail(ne), null);
});

test('late lyrics or a seek into an interval does not trigger another entrance', () => {
  const env = new ClimaxEnvelope();
  env.setStaged(true);
  env.setResult(platformIntelligence(ne, marker, [], 200));
  env.step(40.45, 0.05, false);
  env.step(40.51, 0.06, false);
  assert.equal(env.onset, 1);
  env.setResult(platformIntelligence(ne, marker, lines, 200));
  env.step(41, 0.1, false);
  assert.equal(env.onset, 0);
  env.step(102, 0.1, false);
  assert.equal(env.onset, 0);
  env.step(100.45, 0.05, false);
  env.step(100.51, 0.06, false);
  assert.equal(env.onset, 1);
  assert.equal(env.releaseAge, 100.51 - 100.5);
  env.step(40.45, 0.05, false);
  env.step(40.51, 0.06, true);
  assert.equal(env.onset, 0);
  assert.equal(env.releasePower, 0);
});
