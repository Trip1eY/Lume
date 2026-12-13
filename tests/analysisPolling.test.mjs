import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnalysisPolling } from '../src/audio/analysisPolling.ts';

test('unverified ranges and repeated bytes cannot keep polling alive', () => {
  const poll = new AnalysisPolling();
  let now = 0;
  for (const delay of [2000, 4000, 8000, 8000, 8000]) {
    assert.equal(poll.next('waiting', 0, now), delay);
    now += delay;
  }
  assert.equal(poll.next('waiting', 0, now), null);
  assert.equal(poll.next('waiting', 1000, now + 5000), 2000);
  assert.equal(poll.next('waiting', 999, now + 35000), null);
});

test('new coverage and entering the decoder each reset the timeout', () => {
  const poll = new AnalysisPolling();
  assert.equal(poll.next('waiting', 100, 0), 2000);
  assert.equal(poll.next('waiting', 200, 29000), 2000);
  assert.equal(poll.next('waiting', 200, 31000), 4000);
  assert.equal(poll.next('analyzing', 0, 35000), 2000);
  assert.equal(poll.next('analyzing', 0, 125000), null);
});
