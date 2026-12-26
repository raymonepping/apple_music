// Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { globToRegex, findDupes, toCsv, fromCsv, resolveTracks, searchUrl, findTrackDupes, toCardsCsv, music, main } from './playlists.mjs';

const t = (id, title = id) => ({ id, artist: 'A', title, album: 'B', duration: 200 });

test('glob: case-insensitive full match, regex characters are literal', () => {
  assert.ok(globToRegex('2015 - *').test('2015 - Editors'));
  assert.ok(globToRegex("80's").test("80'S"));
  assert.ok(!globToRegex("80's").test("80's 1"));
  assert.ok(globToRegex('80s HITS | TOP 100*').test('80s HITS | TOP 100 SONGS '));
  assert.ok(!globToRegex('a.c').test('abc'));
});

test('dupes: same base name and same tracks; first copy kept', () => {
  const pls = [
    { id: '1', name: "80's", tracks: [t('x'), t('y')] },
    { id: '2', name: "80's", tracks: [t('x'), t('y')] }, // dupe
    { id: '3', name: "80's 1", tracks: [{ ...t('x2', 'x') }, { ...t('y2', 'y') }] }, // dupe: " 1" suffix, same songs, other track IDs
    { id: '4', name: "80's", tracks: [t('y'), t('x')] }, // different order: kept
    { id: '5', name: 'Top 40', tracks: [] },
    { id: '6', name: 'Top 100', tracks: [] }, // no "Top" playlist, so no grouping
    { id: '7', name: 'Empty', tracks: [] },
    { id: '8', name: 'empty ', tracks: [] }, // dupe: name compared trimmed, case-insensitive
  ];
  assert.deepEqual(findDupes(pls).map((p) => [p.id, p.dupeOf.id]), [['2', '1'], ['3', '1'], ['8', '7']]);
});

test('csv round-trip keeps awkward names, order and empty playlists', () => {
  const pls = [
    { id: 'P1', name: '2024 - vacation ', smart: false, tracks: [t('b', 'Say "Hi", ok'), t('a', 'line\nbreak')] },
    { id: 'P2', name: 'Empty, really', smart: true, tracks: [] },
  ];
  const back = fromCsv(toCsv(pls));
  assert.deepEqual(back.map((p) => [p.id, p.name, p.smart, p.tracks.map((x) => x.title)]), [
    ['P1', '2024 - vacation ', false, ['Say "Hi", ok', 'line\nbreak']],
    ['P2', 'Empty, really', true, []],
  ]);
  assert.throws(() => fromCsv('foo,bar\n1,2\n'), /unexpected header/);
});

test('resolve: track ID first, then artist + title, else missing', () => {
  const lib = { ids: ['L1', 'L2'], artists: ['ABBA', 'Coldplay'], titles: ['SOS', 'Clocks'] };
  const r = resolveTracks([t('L1'), { id: 'gone', artist: 'coldplay', title: 'CLOCKS ' }, { id: 'x', artist: 'Nobody', title: 'Nothing' }], lib);
  assert.deepEqual(r.found, ['L1', 'L2']);
  assert.deepEqual(r.missing.map((m) => m.title), ['Nothing']);
});

test('search link: artist and title encoded into one query', () => {
  assert.equal(searchUrl("Guns N' Roses", 'Paradise City & more'), "https://music.apple.com/search?term=Guns%20N'%20Roses%20Paradise%20City%20%26%20more");
});

test('library dupes: same artist + title grouped, oldest first; singles and blank titles ignored', () => {
  const lib = {
    ids: ['a', 'b', 'c', 'd', 'e', 'f'],
    artists: ['Coldplay', 'coldplay ', 'Coldplay', 'ABBA', '', ''],
    titles: ['Yellow', 'YELLOW', 'Yellow (Live)', 'SOS', '', ''],
    albums: ['Parachutes', 'Hits', 'Live 2003', 'Arrival', '', ''],
    durations: [269, 267, 300, 200, 1, 1],
    added: ['2019-01-01T00:00:00Z', '2015-05-05T00:00:00Z', '2015-01-01T00:00:00Z', '2010-01-01T00:00:00Z', '2020-01-01', '2020-01-02'],
  };
  assert.deepEqual(findTrackDupes(lib).map((g) => g.map((t) => t.id)), [['b', 'a']]);
});

test('cards csv: artist,song,album,year; blank titles dropped; unknown year blank; commas quoted', () => {
  const r = toCardsCsv([
    { artist: 'Mariah Carey', title: 'All I Want for Christmas Is You', album: 'Merry Christmas', year: 1994 },
    { artist: 'Wham!', title: 'Last Christmas', album: 'Last Christmas, Pudding Mix', year: 0 },
    { artist: 'X', title: ' ', album: '', year: 0 },
  ]);
  assert.equal(r.songs, 2);
  assert.equal(r.csv, 'artist,song,album,year\nMariah Carey,All I Want for Christmas Is You,Merry Christmas,1994\nWham!,Last Christmas,"Last Christmas, Pudding Mix",\n');
});

test('cards csv: titles cleaned by default, --raw keeps them', () => {
  const alanis = [{ artist: 'Alanis Morissette', title: 'Ironic (2015 Remastered)', album: 'Jagged Little Pill (Deluxe Edition)', year: 1995 }];
  assert.match(toCardsCsv(alanis).csv, /\nAlanis Morissette,Ironic,Jagged Little Pill,1995\n$/);
  assert.match(toCardsCsv(alanis, { clean: false }).csv, /,Ironic \(2015 Remastered\),Jagged Little Pill \(Deluxe Edition\),/);
});

// ---------- delete safety, with a stand-in for Music ----------

const track = (id) => ({ id, artist: 'Artist', title: `Song ${id}`, album: 'Album', duration: 180, year: 2001 });
const LISTS = [
  { id: 'FAV', name: 'Favourite Songs', kind: 'none', smart: true, tracks: [track('t1')] },
  { id: 'MV', name: 'Music Videos', kind: 'none', smart: true, tracks: [] },
  { id: 'LIB', name: 'Music', kind: 'library', smart: false, tracks: [] },
  { id: 'P1', name: '2015 - one', kind: 'none', smart: false, tracks: [track('t2'), track('t3')] },
];

function fakeMusic(t, { failRead = false } = {}) {
  const deleted = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(music, 'listMeta', () => LISTS.map(({ tracks, ...p }) => p));
  t.mock.method(music, 'fetchTracks', (id) => {
    if (failRead) throw new Error('Music dropped the connection');
    return structuredClone(LISTS.find((p) => p.id === id)?.tracks ?? null);
  });
  t.mock.method(music, 'deleteOne', (id) => { deleted.push(id); return 'deleted'; });
  return deleted;
}
const tmpFile = () => path.join(mkdtempSync(path.join(tmpdir(), 'playlists-')), 'backup.csv');

test('delete: built-in playlists and the library are never deleted, even with no filter', async (t) => {
  const deleted = fakeMusic(t);
  await main(['delete', '--yes', '--out', tmpFile()]);
  assert.deepEqual(deleted, ['P1']);
});

test('delete: the backup is on disk, with every track, before the first playlist goes', async (t) => {
  const out = tmpFile();
  let backupAtFirstDelete = null;
  const deleted = fakeMusic(t);
  music.deleteOne.mock.mockImplementation((id) => { backupAtFirstDelete ??= existsSync(out) && readFileSync(out, 'utf8'); deleted.push(id); return 'deleted'; });
  await main(['delete', '--yes', '--out', out]);
  assert.ok(backupAtFirstDelete, 'no backup before the first delete');
  assert.deepEqual(fromCsv(backupAtFirstDelete).map((p) => [p.name, p.tracks.map((x) => x.id)]), [['2015 - one', ['t2', 't3']]]);
});

test('delete: a failed read or an unwritable backup deletes nothing', async (t) => {
  const deleted = fakeMusic(t, { failRead: true });
  await assert.rejects(main(['delete', '--yes', '--out', tmpFile()]), /nothing deleted/);
  music.fetchTracks.mock.mockImplementation((id) => structuredClone(LISTS.find((p) => p.id === id).tracks));
  const blocker = tmpFile();
  writeFileSync(blocker, 'a file, not a folder');
  await assert.rejects(main(['delete', '--yes', '--out', path.join(blocker, 'backup.csv')]));
  assert.deepEqual(deleted, []);
});

test('delete: without --yes and without a terminal to confirm in, nothing is deleted', async (t) => {
  const deleted = fakeMusic(t);
  const was = process.stdin.isTTY;
  process.stdin.isTTY = false;
  t.after(() => { process.stdin.isTTY = was; });
  await assert.rejects(main(['delete', '--out', tmpFile()]), /no terminal to confirm in/);
  assert.deepEqual(deleted, []);
});
