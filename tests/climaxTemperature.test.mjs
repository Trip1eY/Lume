import test from 'node:test';
import assert from 'node:assert/strict';
import { coverTemperature, extractAlbumAccent, resolvePalette } from '../src/utils/colorExtract.ts';

test('cover temperature follows the midtone average without tinting grayscale or missing covers', async () => {
  assert.equal((await extractAlbumAccent()).temperature, 0);
  assert.equal(coverTemperature(-4, 1), 0);
  assert.equal(coverTemperature(5, 1), 0);
  assert.equal(coverTemperature(120, 0), 0);
  assert.ok(coverTemperature(120, 1 / 1024) < 0.01);
  assert.equal(coverTemperature(-150, 0.7), -1);
  assert.equal(coverTemperature(150, 0.7), 1);
  assert.ok(coverTemperature(18, 0.7) > 0 && coverTemperature(18, 0.7) < coverTemperature(34, 0.7));
});

test('the background gets the cover bias even with neutral platform metadata, leaving UI colors intact', async () => {
  const base = await extractAlbumAccent();
  for (const theme of ['album_glow_light', 'album_glow_dark', 'album_mist', 'warm_paper', 'obsidian', 'mint_mist']) {
    const ordinary = resolvePalette(theme, base);
    for (const temperature of [-1, 0, 0.8]) {
      const graded = resolvePalette(theme, { ...base, temperature }, { warmth: 0, intensity: 0 });
      assert.deepEqual(graded, { ...ordinary, climaxTemperature: temperature });
    }
  }
});
