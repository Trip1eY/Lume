import test from 'node:test';
import assert from 'node:assert/strict';
import { climaxControls, timeAtPointer, toggleClimaxMode } from '../src/utils/dockControls.ts';
import { formatPlaybackTime } from '../src/utils/playbackLabels.ts';

test('turning H off hides the rail highlights without changing the saved marker preference', () => {
  for (const mode of ['subtle', 'cinematic']) {
    for (const showClimaxMarkers of [true, false]) {
      const settings = { climaxMode: mode, showClimaxMarkers };
      const enabled = { enabled: true, showMarkers: showClimaxMarkers };
      assert.deepEqual(climaxControls(settings), enabled);
      settings.climaxMode = toggleClimaxMode(mode);
      assert.deepEqual(climaxControls(settings), { enabled: false, showMarkers: false });
      settings.climaxMode = toggleClimaxMode(settings.climaxMode, mode);
      assert.deepEqual(climaxControls(settings), enabled);
    }
  }
});

test('the pointer maps to the visible rail with no thumb inset, including inside a highlight', () => {
  const rail = { left: 152, width: 658 };
  for (const seconds of [0, 70.25, 83, 96, 128.5, 138.1, 160, 217, 248]) {
    const x = rail.left + rail.width * seconds / 248;
    assert.ok(Math.abs(timeAtPointer(x, rail, 248) - seconds) < 1e-8);
  }
  assert.ok(timeAtPointer(519, rail, 248) > timeAtPointer(518, rail, 248));
});

test('a captured drag can leave the rail and still seek within the song', () => {
  const rail = { left: 12.5, width: 300.25 };
  assert.equal(timeAtPointer(-10, rail, 210), 0);
  assert.equal(timeAtPointer(500, rail, 210), 210);
  assert.equal(timeAtPointer(40, {left: 40, width: 0}, 210), 0);
  assert.equal(timeAtPointer(20, rail, Infinity), 0);
});

test('the hover clock and the seek position agree at exact seconds and both ends', () => {
  const rail = { left: 50, width: 480 };
  const preview = x => formatPlaybackTime(timeAtPointer(x, rail, 240));
  assert.equal(preview(50), '00:00');
  assert.equal(preview(295.99), '02:02');
  assert.equal(preview(296), '02:03');
  assert.equal(preview(530), '04:00');
  assert.equal(preview(550), '04:00');
});

test('H resumes the last active intensity, with subtle as the initial default', () => {
  assert.equal(toggleClimaxMode('off'), 'subtle');
  for (const mode of ['subtle', 'cinematic']) {
    const off = toggleClimaxMode(mode);
    assert.equal(off, 'off');
    assert.equal(toggleClimaxMode(off, mode), mode);
  }
});
