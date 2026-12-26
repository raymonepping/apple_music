#!/usr/bin/env node
// Apple Music playlists: list, back up, delete and restore. No dependencies; talks to Music through osascript (JXA).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { cleanTitle } from './generate_cards.js';

const HELP = `Usage: node playlists.mjs <command> [options]

Commands
  list                 Show the playlists the filters select (changes nothing)
  backup               Write the selected playlists and their tracks to a CSV
  delete               Back up, confirm, then delete the selected playlists
  restore <file.csv>   Recreate playlists from a backup CSV; songs it cannot add go to <file>.missing.csv
                       with an Apple Music search link each
  library-dupes        Report songs that are in your library more than once (changes nothing)
  export               Write each selected playlist to <out>/<playlist>.csv (artist,song,album,year),
                       the input for generate_cards.js; songs and albums lose "(2015 Remastered)",
                       "(Deluxe Edition)", "(feat. ...)" and the like unless you add --raw

Filters (list, backup, delete, export)
  --match <glob>       Only playlists whose name matches, e.g. "2015 - *" (repeatable, case-insensitive)
  --dupes-only         Only exact duplicates: same name (or "name 1") and the same songs in the same order;
                       the first copy is kept
  --keep <name>        Never touch this playlist (repeatable)

Options
  --out <file>         Backup file (default: backups/playlists-<timestamp>.csv);
                       library-dupes: write the report as CSV instead of printing it;
                       export: the folder to write to (default: output/)
  --no-backup          delete: skip the automatic backup
  --raw                export: keep Music's titles as they are (no cleaning)
  --yes                delete: skip the typed confirmation
  -h, --help           Show this help

Always kept: the library ("Music"), folders, "Music Videos" and "Favourite Songs".`;

const KEEP = ['Music Videos', 'Favourite Songs']; // Apple's built-in smart playlists
const HERE = path.dirname(fileURLToPath(import.meta.url));
const COLUMNS = ['playlist_id', 'playlist', 'smart', 'position', 'track_id', 'artist', 'title', 'album', 'duration'];

// ---------- pure helpers (tested in playlists.test.mjs) ----------

export const globToRegex = (glob) =>
  new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

const norm = (s) => String(s ?? '').trim().toLowerCase();
const songKey = (artist, title) => `${norm(artist)}\t${norm(title)}`;

// Duplicates = same base name and identical track list (order included). "X 1" counts as "X" only if "X" exists,
// so "Top 40" and "Top 100" never group.
export function findDupes(playlists) {
  const names = new Set(playlists.map((p) => norm(p.name)));
  const base = (name) => {
    const m = norm(name).match(/^(.*\S)\s+\d+$/);
    return m && names.has(m[1]) ? m[1] : norm(name);
  };
  const first = new Map();
  const dupes = [];
  for (const p of playlists) {
    // artist+title, not track ID: Music's "X 1" copies often point at duplicate library entries of the same songs
    const key = base(p.name) + '\0' + p.tracks.map((t) => songKey(t.artist, t.title)).join('\n');
    if (first.has(key)) dupes.push({ ...p, dupeOf: first.get(key) });
    else first.set(key, p);
  }
  return dupes;
}

const cell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(playlists) {
  const rows = [COLUMNS];
  for (const p of playlists) {
    if (!p.tracks.length) rows.push([p.id, p.name, p.smart, 0, '', '', '', '', '']); // keeps empty playlists restorable
    p.tracks.forEach((t, i) => rows.push([p.id, p.name, p.smart, i + 1, t.id, t.artist, t.title, t.album, t.duration]));
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

// Playlist tracks -> generate_cards.js input. Repeats stay in: generate_cards.js skips them with a warning.
// clean: songs and albums go through generate_cards.js's cleanTitle, so the CSV reads like the cards
export function toCardsCsv(tracks, { clean = true } = {}) {
  const tidy = (s) => (clean && s ? cleanTitle(s) : s);
  const rows = [['artist', 'song', 'album', 'year']];
  for (const t of tracks) if (norm(t.title)) rows.push([t.artist, tidy(t.title), tidy(t.album), t.year || '']); // unknown year is 0
  return { csv: rows.map((r) => r.map(cell).join(',')).join('\n') + '\n', songs: rows.length - 1 };
}

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// CSV rows -> [{id, name, smart, tracks:[...]}] in file order.
export function fromCsv(text) {
  const [header, ...rows] = parseCsv(text);
  if (header?.join(',') !== COLUMNS.join(',')) throw new Error('not a playlists backup CSV (unexpected header)');
  const byId = new Map();
  for (const r of rows) {
    const o = Object.fromEntries(COLUMNS.map((c, i) => [c, r[i] ?? '']));
    if (!byId.has(o.playlist_id)) byId.set(o.playlist_id, { id: o.playlist_id, name: o.playlist, smart: o.smart === 'true', tracks: [] });
    if (o.track_id) byId.get(o.playlist_id).tracks.push({ id: o.track_id, artist: o.artist, title: o.title, album: o.album, position: Number(o.position) });
  }
  for (const p of byId.values()) p.tracks.sort((a, b) => a.position - b.position);
  return [...byId.values()];
}

// Backup tracks -> library track IDs: same track ID first, else same artist + title.
// Songs streamed from Apple Music but never added to the library are not in it and cannot be added by script.
export function resolveTracks(tracks, lib) {
  const ids = new Set(lib.ids);
  const byName = new Map();
  lib.ids.forEach((id, i) => {
    const k = songKey(lib.artists[i], lib.titles[i]);
    if (!byName.has(k)) byName.set(k, id);
  });
  const found = [], missing = [];
  for (const t of tracks) {
    const id = ids.has(t.id) ? t.id : byName.get(songKey(t.artist, t.title));
    if (id) found.push(id);
    else missing.push(t);
  }
  return { found, missing };
}

export const searchUrl = (artist, title) =>
  `https://music.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`.trim())}`;

// Library tracks sharing artist + title (trimmed, case-insensitive). Groups sorted by artist/title, copies oldest first.
// Live or remastered versions with a different title are not grouped; album and duration help tell real copies apart.
export function findTrackDupes(lib) {
  const groups = new Map();
  lib.ids.forEach((id, i) => {
    if (!lib.titles[i]?.trim()) return;
    const k = songKey(lib.artists[i], lib.titles[i]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ id, artist: lib.artists[i], title: lib.titles[i], album: lib.albums[i], duration: lib.durations[i], added: lib.added[i] });
  });
  return [...groups.entries()]
    .filter(([, g]) => g.length > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, g]) => g.sort((a, b) => String(a.added).localeCompare(String(b.added))));
}

// ---------- Music (JXA) ----------

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Runs fn(Music, ...args) inside Music's JXA runtime. Args travel as JSON on argv, never spliced into source.
// shortcut: argv caps at ~1 MB, enough for ~5,000 tracks per playlist; switch to a temp file if a restore hits E2BIG.
function jxa(fn, ...args) {
  const src = `function run(argv) { const Music = Application('Music');
    return JSON.stringify((${fn})(Music, ...argv.map((a) => JSON.parse(a)))); }`;
  const call = () =>
    execFileSync('osascript', ['-l', 'JavaScript', '-e', src, ...args.map((a) => JSON.stringify(a))], {
      encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 600_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
  let out;
  try {
    out = call();
  } catch (e) {
    // Music sometimes drops the Apple Event connection (-609) or times out (-1712) mid-run; one retry covers it.
    if (!/-609|-1712/.test(String(e.stderr))) throw new Error(String(e.stderr || e.message).trim());
    sleep(3000);
    out = call();
  }
  return JSON.parse(out);
}

const listMeta = () =>
  jxa((Music) => {
    const ups = Music.userPlaylists;
    const ids = ups.persistentID(), names = ups.name(), kinds = ups.specialKind(), smart = ups.smart();
    return ids.map((id, i) => ({ id, name: names[i], kind: kinds[i], smart: smart[i] }));
  });

const fetchTracks = (id) =>
  jxa((Music, id) => {
    const p = Music.userPlaylists.whose({ persistentID: id });
    if (!p.length) return null;
    const t = p[0].tracks;
    if (!t.length) return []; // bulk reads on an empty playlist throw "Can't get object" (-1728)
    const ids = t.persistentID(), artist = t.artist(), title = t.name(), album = t.album(), dur = t.duration(), year = t.year();
    return ids.map((tid, i) => ({ id: tid, artist: artist[i], title: title[i], album: album[i], duration: Math.round(dur[i]), year: year[i] }));
  }, id);

const deleteOne = (id) =>
  jxa((Music, id) => {
    const p = Music.userPlaylists.whose({ persistentID: id });
    if (!p.length) return 'gone';
    Music.delete(p[0]);
    return 'deleted';
  }, id);

const libraryIndex = () =>
  jxa((Music) => {
    const t = Music.libraryPlaylists[0].tracks;
    if (!t.length) return { ids: [], artists: [], titles: [], albums: [], durations: [], added: [] }; // bulk reads on empty throw -1728
    return {
      ids: t.persistentID(), artists: t.artist(), titles: t.name(),
      albums: t.album(), durations: t.duration(), added: t.dateAdded(), // JSON turns dates into ISO strings
    };
  });

// Takes library track IDs only: JXA's multi-field whose() fails with "Can't convert types", so matching happens in Node.
const restoreOne = (name, ids) =>
  jxa((Music, name, ids) => {
    const lib = Music.libraryPlaylists[0].tracks;
    const pl = Music.make({ new: 'userPlaylist', withProperties: { name } });
    for (const id of ids) Music.duplicate(lib.whose({ persistentID: id })[0], { to: pl });
    return ids.length;
  }, name, ids);

// The Music bridge in one object, so tests can stand in for Music.
export const music = { listMeta, fetchTracks, deleteOne, libraryIndex, restoreOne };

// ---------- UI ----------

const tty = process.stderr.isTTY;
// Cut to terminal width: a wrapped line leaves its top part behind, since \r only returns to the last row.
const fit = (s) => {
  const chars = [...s]; // code points, so emoji in names are not split
  const max = (process.stderr.columns || 80) - 1;
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : s;
};
const progress = (i, n, msg) =>
  process.stderr.write(tty ? `\r\x1b[K${fit(`[${i}/${n}] ${msg}`)}` : `[${i}/${n}] ${msg}\n`);
const progressDone = () => tty && process.stderr.write('\r\x1b[K');

function loadTracks(playlists) {
  playlists.forEach((p, i) => {
    progress(i + 1, playlists.length, `reading "${p.name}"`);
    try {
      p.tracks ??= music.fetchTracks(p.id) ?? [];
    } catch (e) {
      throw new Error(`reading "${p.name}" failed, nothing deleted: ${e.message}`);
    }
  });
  progressDone();
}

export function select(opts) {
  const keep = new Set([...KEEP, ...opts.keep]);
  const globs = opts.match.map(globToRegex);
  let picked = music.listMeta().filter(
    (p) => p.kind === 'none' && !keep.has(p.name) && (!globs.length || globs.some((g) => g.test(p.name))),
  );
  if (opts['dupes-only']) {
    loadTracks(picked);
    picked = findDupes(picked);
  }
  return picked;
}

function show(playlists) {
  for (const p of playlists) {
    const extra = p.dupeOf ? `  (duplicate of "${p.dupeOf.name}")` : p.smart ? '  (smart)' : '';
    console.log(`  ${p.name}${p.tracks ? ` [${p.tracks.length}]` : ''}${extra}`);
  }
  console.log(`${playlists.length} playlist(s) selected.`);
}

function backup(playlists, out) {
  loadTracks(playlists);
  const file = path.resolve(out ?? path.join(HERE, 'backups', `playlists-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, toCsv(playlists));
  const tracks = playlists.reduce((n, p) => n + p.tracks.length, 0);
  console.log(`Backed up ${playlists.length} playlist(s), ${tracks} track entries -> ${file}`);
  return file;
}

// Each playlist -> <dir>/<name>.csv (default output/), the input for generate_cards.js. Also used by ui.mjs.
export function exportPlaylists(playlists, dir = path.join(HERE, 'output'), { raw = false } = {}) {
  loadTracks(playlists);
  dir = path.resolve(dir);
  mkdirSync(dir, { recursive: true });
  const used = new Set();
  return playlists.map((p) => {
    const safe = p.name.replace(/[/\\:*?"<>|]/g, '_').trim() || 'playlist';
    let name = safe;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${safe} (${n})`; // two playlists with one name
    used.add(name.toLowerCase());
    const file = path.join(dir, `${name}.csv`);
    const { csv, songs } = toCardsCsv(p.tracks, { clean: !raw });
    writeFileSync(file, csv);
    return { name: p.name, songs, file };
  });
}

async function confirm(n) {
  if (!process.stdin.isTTY) throw new Error('no terminal to confirm in; rerun with --yes');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log('Apple Music songs that are in your library only through these playlists can leave the library with them.');
  const answer = await rl.question(`Delete ${n} playlist(s)? This cannot be undone. Type ${n} to confirm: `);
  rl.close();
  return answer.trim() === String(n);
}

export async function main(args = process.argv.slice(2)) {
  const { values: opts, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      match: { type: 'string', multiple: true, default: [] },
      keep: { type: 'string', multiple: true, default: [] },
      'dupes-only': { type: 'boolean', default: false },
      raw: { type: 'boolean', default: false },
      out: { type: 'string' },
      'no-backup': { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [cmd, file] = positionals;
  if (opts.help || !cmd) return console.log(HELP);

  if (cmd === 'list') return show(select(opts));
  if (cmd === 'backup') {
    const picked = select(opts);
    return picked.length ? backup(picked, opts.out) : console.log('Nothing selected.');
  }

  if (cmd === 'export') {
    const picked = select(opts);
    if (!picked.length) return console.log('Nothing selected.');
    for (const r of exportPlaylists(picked, opts.out, { raw: opts.raw })) console.log(`  ${r.name}: ${r.songs} song(s) -> ${r.file}`);
    return console.log(`Exported ${picked.length} playlist(s).`);
  }

  if (cmd === 'delete') {
    const picked = select(opts);
    if (!picked.length) return console.log('Nothing selected.');
    show(picked);
    if (!opts.yes && !(await confirm(picked.length))) return console.log('Cancelled, nothing deleted.');
    if (!opts['no-backup']) backup(picked, opts.out);
    const tally = { deleted: 0, gone: 0 }, failed = [];
    picked.forEach((p, i) => {
      progress(i + 1, picked.length, `deleting "${p.name}"`);
      try { tally[music.deleteOne(p.id)]++; } catch (e) { failed.push(`${p.name}: ${e.message}`); }
    });
    progressDone();
    console.log(`Deleted ${tally.deleted}, already gone ${tally.gone}, failed ${failed.length}.`);
    if (failed.length) { console.log(failed.map((f) => '  ' + f).join('\n')); process.exitCode = 1; }
    return;
  }

  if (cmd === 'restore') {
    if (!file) throw new Error('restore needs a backup file: node playlists.mjs restore backups/<file>.csv');
    const globs = opts.match.map(globToRegex);
    const wanted = fromCsv(readFileSync(file, 'utf8')).filter((p) => !globs.length || globs.some((g) => g.test(p.name)));
    const existing = new Set(music.listMeta().map((p) => p.name)); // names present before this run; rerunning skips finished ones
    const lib = music.libraryIndex();
    let made = 0, skipped = 0, added = 0;
    const missing = [];
    wanted.forEach((p, i) => {
      if (existing.has(p.name)) return skipped++;
      progress(i + 1, wanted.length, `restoring "${p.name}" (${p.tracks.length} tracks)`);
      const r = resolveTracks(p.tracks, lib);
      added += music.restoreOne(p.name, r.found);
      made++;
      missing.push(...r.missing.map((t) => ({ ...t, playlist: p.name })));
    });
    progressDone();
    console.log(`Restored ${made} playlist(s) with ${added} track(s); skipped ${skipped} (name already exists).`);
    if (missing.length) {
      const out = file.replace(/\.csv$/i, '') + '.missing.csv';
      const rows = [
        ['playlist', 'artist', 'title', 'album', 'apple_music_search'],
        ...missing.map((t) => [t.playlist, t.artist, t.title, t.album, searchUrl(t.artist, t.title)]),
      ];
      writeFileSync(out, rows.map((r) => r.map(cell).join(',')).join('\n') + '\n');
      console.log(`${missing.length} track(s) are not in your library (streamed, never added); listed in ${out}`);
    }
    if (wanted.some((p) => p.smart)) console.log('Note: smart playlists come back as regular playlists with the tracks they held at backup time.');
    return;
  }

  if (cmd === 'library-dupes') {
    const groups = findTrackDupes(music.libraryIndex());
    const extra = groups.reduce((n, g) => n + g.length - 1, 0);
    const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
    if (opts.out) {
      const rows = [['group', 'artist', 'title', 'album', 'duration', 'added', 'track_id']];
      groups.forEach((g, i) => g.forEach((t) => rows.push([i + 1, t.artist, t.title, t.album, mmss(t.duration), String(t.added).slice(0, 10), t.id])));
      mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      writeFileSync(path.resolve(opts.out), rows.map((r) => r.map(cell).join(',')).join('\n') + '\n');
      console.log(`Wrote ${groups.length} group(s) -> ${path.resolve(opts.out)}`);
    } else {
      for (const g of groups) {
        console.log(`${g[0].artist} - ${g[0].title} (${g.length})`);
        for (const t of g) console.log(`    ${mmss(t.duration).padStart(5)}  added ${String(t.added).slice(0, 10)}  ${t.album || '(no album)'}`);
      }
    }
    console.log(`${groups.length} song(s) in your library more than once, ${extra} extra copies.`);
    return;
  }

  throw new Error(`unknown command "${cmd}" (try --help)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    progressDone();
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  });
}
