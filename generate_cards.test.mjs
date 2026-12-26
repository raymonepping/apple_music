// Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './playlists.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'generate_cards.js');

// Runs the CLI in a fresh temp dir with a song list; returns { code, out, err, dir }
function run(lines, ...args) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cards-'));
  writeFileSync(path.join(dir, 'in.csv'), lines.join('\n'));
  const r = spawnSync(process.execPath, [SCRIPT, '--input', path.join(dir, 'in.csv'), '--output', path.join(dir, 'x.csv'), ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, dir };
}

const songs = (n) => ['artist,song', ...Array.from({ length: n }, (_, i) => `Artist ${i},Song ${i}`)];

test('cards: unique songs per card, versions never share a card, overlap within the printed limit, balanced use', () => {
  // 38 titles + 2 extra versions of "Song 0": versions count as one title
  const r = run([...songs(38), 'Other,Song 0', 'Third,Song 0 - Remastered'], '--number', '12', '--seed', 'test');
  assert.equal(r.code, 0, r.err);
  const limit = +r.out.match(/limit (\d+)/)[1];
  const key = readFileSync(path.join(r.dir, 'x_key.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').slice(1).map(Number));
  assert.equal(key.length, 12);
  const title = (id) => (id === 39 || id === 40 ? 1 : id); // ids 39 and 40 are versions of song id 1
  const titleSets = key.map((ids) => new Set(ids.map(title)));
  titleSets.forEach((t) => assert.equal(t.size, 25));
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
    assert.ok([...titleSets[i]].filter((t) => titleSets[j].has(t)).length <= limit);
  }
  // Balance among single-version songs (3 versions share one slot per card, so they sit lower by design)
  const use = new Map();
  key.flat().filter((id) => title(id) !== 1).forEach((id) => use.set(id, (use.get(id) || 0) + 1));
  assert.ok(Math.max(...use.values()) - Math.min(...use.values()) <= 1);
  assert.ok(existsSync(path.join(r.dir, 'x_12.csv')) && !existsSync(path.join(r.dir, 'x_13.csv')));
});

test('cards: duplicate skipped with its file line; option without value refused', () => {
  const dup = run([...songs(30), 'Artist 3,Song 3 - Remastered'], '--number', '2', '--seed', 's');
  assert.equal(dup.code, 0, dup.err);
  assert.match(dup.err, /Skipped duplicate on input line 32 \(same as line 5\)/);
  const bad = run(songs(30), '--number', '--grid', '5x5');
  assert.equal(bad.code, 1);
  assert.match(bad.err, /--number needs a value/);
});

test('cards: --clean-titles drops release noise from songs and albums, keeps real title parentheses', () => {
  const rows = [
    ['The Police', 'Every Little Thing She Does Is Magic (Remastered 2003)', 'Ghost in the Machine (Remastered)'],
    ['Nickelback', 'Follow You Home (2020 Remaster)', 'All The Right Reasons (15th Anniversary Expanded Edition)'],
    ['Bronski Beat', 'I Feel Love', 'The Age of Consent (Bonus Tracks) [1996 Remaster]'],
    ['Duran Duran', 'The Reflex (Single Mix)', 'Seven and the Ragged Tiger (Deluxe Edition)'],
    ['Darlene Love', 'Christmas (Baby Please Come Home)', 'A Christmas Gift for You - Single'],
    ['John Lennon', 'Happy Xmas (War Is Over)', 'Gimme Some Truth (Live)'],
    ['Editors', 'Eat Raw Meat = Blood Drool', "Three Dollar Bill, Y'all"],
    ['Black Sabbath', 'Paranoid (2012 - Remaster)', 'Paranoid'],
    ['Bronski Beat', 'Why ?', 'The Age of Consent (Bonus Tracks) [1996 Remaster]'],
    ['Bryan Adams', 'Run To You', 'Reckless (30th Anniversary) [Deluxe Edition]'],
  ];
  const r = run(['artist,song,album', ...rows.map((x) => x.map((v) => `"${v}"`).join(','))],
    '--grid', '1x10', '--number', '1', '--seed', 'c', '--clean-titles', '--format', '{song} | {album}');
  assert.equal(r.code, 0, r.err);
  const cells = new Set(parseCsv(readFileSync(path.join(r.dir, 'x_01.csv'), 'utf8'))[0]);
  assert.deepEqual(cells, new Set([
    'Every Little Thing She Does Is Magic | Ghost in the Machine',
    'Follow You Home | All The Right Reasons',
    'I Feel Love | The Age of Consent',
    'The Reflex | Seven and the Ragged Tiger',
    'Christmas (Baby Please Come Home) | A Christmas Gift for You',
    'Happy Xmas (War Is Over) | Gimme Some Truth',
    'Eat Raw Meat = Blood Drool | Three Dollar Bill, Y\'all',
    'Paranoid | Paranoid',
    'Why? | The Age of Consent',
    'Run To You | Reckless',
  ]));
});

test('cards: "\\n" in --format is a line break inside the cell', () => {
  const r = run(['artist,song,album,year', "Chef'Special,In Your Arms,Passing Through,2014"],
    '--grid', '1x1', '--number', '1', '--format', '{artist}\\n-\\n{song}\\n-\\n{album}\\n-\\n{year}');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(parseCsv(readFileSync(path.join(r.dir, 'x_01.csv'), 'utf8'))[0], ["Chef'Special\n-\nIn Your Arms\n-\nPassing Through\n-\n2014"]);
});

test('cards: when songs cannot all appear equally often, every card gets its fair share of the more-used songs', () => {
  // 10 cards x 25 = 250 squares on 100 songs: 50 songs on 3 cards, 50 on 2, so 15 of each card's 25 should be 3-card songs
  const r = run(songs(100), '--number', '10', '--seed', 'spread');
  assert.equal(r.code, 0, r.err);
  const key = readFileSync(path.join(r.dir, 'x_key.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').slice(1).map(Number));
  const use = new Map();
  key.flat().forEach((id) => use.set(id, (use.get(id) || 0) + 1));
  const perCard = key.map((ids) => ids.filter((id) => use.get(id) === 3).length);
  assert.ok(Math.max(...perCard) - Math.min(...perCard) <= 2, `3-card songs per card: ${perCard}`);
});

test('cards: --gift hides one song that is on a card, keeps the cards the same, and a later run without it drops the secret', () => {
  const key = (dir) => readFileSync(path.join(dir, 'x_key.csv'), 'utf8');
  const plain = run(songs(300), '--number', '10', '--seed', 'gift'); // 250 squares: 50 songs on no card
  const r = run(songs(300), '--number', '10', '--seed', 'gift', '--gift');
  assert.equal(r.code, 0, r.err);
  assert.equal(key(r.dir), key(plain.dir));
  const [[header], [id]] = parseCsv(readFileSync(path.join(r.dir, 'x_gift.csv'), 'utf8'));
  assert.equal(header, 'song');
  assert.ok(key(r.dir).split('\n').slice(1).some((l) => l.split(',').slice(1).includes(id)), `song ${id} is on no card`);
  assert.ok(!new RegExp(`Song ${id - 1}\\b`).test(r.out + r.err), 'the log must not name the mystery song');
  const again = spawnSync(process.execPath, [SCRIPT, '--input', path.join(r.dir, 'in.csv'), '--output', path.join(r.dir, 'x.csv'), '--number', '10'], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.ok(!existsSync(path.join(r.dir, 'x_gift.csv')));
  // Mostly blanks (9 squares, 300 songs): a pick from the whole list would miss the card almost every time
  for (const seed of ['b1', 'b2', 'b3', 'b4', 'b5']) {
    const s = run(songs(300), '--number', '1', '--grid', '3x3', '--seed', seed, '--gift');
    assert.equal(s.code, 0, s.err);
    const [, [gift]] = parseCsv(readFileSync(path.join(s.dir, 'x_gift.csv'), 'utf8'));
    assert.ok(key(s.dir).split('\n')[1].split(',').slice(1).includes(gift), `seed ${seed}: song ${gift} is on no card`);
  }
});
