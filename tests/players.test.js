import { test } from 'node:test';
import assert from 'node:assert/strict';

import { UserError } from '../errors.js';
import {
  buildComparisonEmbed,
  buildComparisonRows,
  chunkColumns,
  comparePlanetLine,
  splitPlayerNames,
} from '../players.js';

const planet = (coords, moonSize) => ({
  $: { coords },
  ...(moonSize ? { moon: [{ $: { size: String(moonSize) } }] } : {}),
});

test('splitPlayerNames keeps a single name as is', () => {
  assert.deepEqual(splitPlayerNames('Procurator Pavo'), ['Procurator Pavo']);
});

test('splitPlayerNames splits on vs or | and strips quotes', () => {
  assert.deepEqual(splitPlayerNames('Rolljee vs "Darth Vader"'), ['Rolljee', 'Darth Vader']);
  assert.deepEqual(splitPlayerNames('Rolljee VS Darth Vader'), ['Rolljee', 'Darth Vader']);
  assert.deepEqual(splitPlayerNames('Rolljee | Darth Vader'), ['Rolljee', 'Darth Vader']);
  assert.deepEqual(splitPlayerNames('"Procurator Pavo" vs “Darth Vader”'), ['Procurator Pavo', 'Darth Vader']);
});

test('splitPlayerNames does not split on vs inside a word', () => {
  assert.deepEqual(splitPlayerNames('Elvis Presley'), ['Elvis Presley']);
});

test('splitPlayerNames rejects three players, an empty side or the same player', () => {
  assert.throws(() => splitPlayerNames('A vs B vs C'), UserError);
  assert.throws(() => splitPlayerNames('A vs ""'), UserError);
  assert.throws(() => splitPlayerNames('A vs A'), UserError);
});

test('comparePlanetLine shows coords and moon size', () => {
  assert.equal(comparePlanetLine(planet('1:2:3')), '`1:2:3`');
  assert.equal(comparePlanetLine(planet('1:2:3', 8944)), '`1:2:3` 🌒 8944');
});

test('buildComparisonRows aligns galaxies and pads the shorter side', () => {
  const { left, right } = buildComparisonRows(
    [planet('1:10:4'), planet('1:20:4'), planet('3:5:5')],
    [planet('1:15:8', 5000), planet('2:1:1')],
  );

  assert.equal(left.length, right.length);
  assert.deepEqual(left, ['**G1**', '`1:10:4`', '`1:20:4`', '**G2**', '—', '**G3**', '`3:5:5`']);
  assert.deepEqual(right, ['**G1**', '`1:15:8` 🌒 5000', '\u{200b}', '**G2**', '`2:1:1`', '**G3**', '—']);
});

test('chunkColumns cuts both columns at the same row under the limit', () => {
  const left = Array.from({ length: 10 }, (_, i) => `left ${i}`);
  const right = Array.from({ length: 10 }, (_, i) => `right line ${i}`);
  const chunks = chunkColumns(left, right, 40);

  assert.ok(chunks.length > 1);
  for (const [l, r] of chunks) {
    assert.ok(l.length <= 40 && r.length <= 40);
    assert.equal(l.split('\n').length, r.split('\n').length);
  }
  assert.deepEqual(chunks.flatMap(([l]) => l.split('\n')), left);
});

test('buildComparisonEmbed lays out two columns per row', () => {
  const info = {
    position: [{ _: '12', $: { type: '0', score: '1000000' } }],
    lastUpdate: '1765400000',
  };
  const embed = buildComparisonEmbed(
    { name: 'Rolljee', info, planets: [planet('1:1:1')] },
    { name: 'Darth Vader', info, planets: [planet('2:2:2'), planet('2:3:3')] },
  ).toJSON();

  assert.equal(embed.title, 'Rolljee vs Darth Vader');
  assert.equal(embed.fields.length % 3, 0);
  assert.ok(embed.fields.every(field => field.inline));
  assert.equal(embed.fields[0].name, 'Rolljee · 1 planètes');
  assert.equal(embed.fields[1].name, 'Darth Vader · 2 planètes');
  assert.match(embed.fields[0].value, /12 Global 1\.000\.000/);
});
