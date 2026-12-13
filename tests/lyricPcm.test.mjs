import test from 'node:test';
import assert from 'node:assert/strict';
import { alignmentRate, monoPcm16 } from '../src/audio/lyricPcm.ts';

test('TIFA input keeps channel balance and saturates signed PCM instead of wrapping', () => {
  const left = Float32Array.of(1, 1, 1, -1, -0.75, 2);
  const right = Float32Array.of(1, 1, -1, -1, -0.25, 2);
  assert.deepEqual([...monoPcm16([left, right], 1, 5)], [32767, 0, -32768, -16384, 32767]);
  assert.equal(alignmentRate, 48000);
  assert.ok(Math.ceil(alignmentRate * 10 * 2 / 3) * 4 <= 1_500_000);
});
