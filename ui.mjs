#!/usr/bin/env node
// Local web UI: export a playlist, generate bingo cards, view and print them. Run: node ui.mjs
// Reads Music and writes only to output/. No delete or restore here: those stay in the CLI with its confirmation.
import http from 'node:http';
import { readFileSync, readdirSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { select, exportPlaylists, parseCsv } from './playlists.mjs';
import { odds, keyStats } from './odds.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.BINGO_OUT ? path.resolve(process.env.BINGO_OUT) : path.join(HERE, 'output'); // BINGO_OUT: tests use a temp folder
const PORT = Number(process.env.PORT) || 4321;
const ALL = { match: [], keep: [], 'dupes-only': false };
const run = promisify(execFile);

// A bare file name inside output/, never a path out of it
function inOut(name) {
  if (typeof name !== 'string' || !name || name !== path.basename(name) || name.startsWith('.')) throw new Error(`bad file name: ${name}`);
  return path.join(OUT, name);
}
const csvFiles = () => (existsSync(OUT) ? readdirSync(OUT).filter((f) => f.endsWith('.csv')).sort() : []);
const headerOf = (f) => readFileSync(inOut(f), 'utf8').split(/\r?\n/, 1)[0].toLowerCase().split(/[,;]/).map((h) => h.trim());

// List rows as { artist, song, album, year }. shortcut: comma lists only (all exports are); a hand-made ";" list previews as one column
function readList(file) {
  const [header = [], ...rows] = parseCsv(readFileSync(inOut(file), 'utf8').replace(/^﻿/, '')).filter((r) => r.join('').trim());
  const at = (r, name) => (r[header.map((h) => h.trim().toLowerCase()).indexOf(name)] ?? '').trim();
  return rows.map((r) => ({ artist: at(r, 'artist'), song: at(r, 'song'), album: at(r, 'album'), year: at(r, 'year') }));
}

// The key file says which cards belong to the set (so leftovers from an earlier run are not shown) and their playlist song numbers
function readCards(set) {
  const [, ...rows] = parseCsv(readFileSync(inOut(`${set}_key.csv`), 'utf8')).filter((r) => r.join('').trim());
  return rows.map(([no, ...ids]) => ({ no, ids: ids.map(Number), grid: parseCsv(readFileSync(inOut(`${set}_${no}.csv`), 'utf8')).filter((r) => r.join('').trim()) }));
}

const api = {
  'GET /api/playlists': () => select(ALL).map(({ id, name, smart }) => ({ id, name, smart })),

  'POST /api/export': ({ ids }) => {
    const want = [].concat(ids ?? []);
    const picked = select(ALL).filter((p) => want.includes(p.id));
    if (!picked.length) throw new Error('select a playlist first');
    return exportPlaylists(picked, OUT).map((r) => ({ ...r, file: path.basename(r.file) }));
  },

  // Song lists: CSVs with an artist and a song column (exports, or lists you made by hand)
  'GET /api/lists': () => csvFiles()
    .filter((f) => { const h = headerOf(f); return h.includes('artist') && h.includes('song'); })
    .map((file) => ({ file, songs: readList(file).length, modified: statSync(inOut(file)).mtime })),

  'GET /api/list': ({ file }) => readList(file),

  'GET /api/sets': () => csvFiles().filter((f) => f.endsWith('_key.csv')).map((f) => f.slice(0, -'_key.csv'.length)),

  'GET /api/cards': ({ set }) => ({ cards: readCards(set) }),

  // 20,000 simulated games, seeded by the set name: the same set always shows the same numbers
  'GET /api/odds': ({ set }) => {
    const cards = readCards(set);
    return { nos: cards.map((c) => c.no), ...keyStats(cards.map((c) => c.ids)), ...odds(cards.map((c) => c.grid), { runs: 20000, seed: set }) };
  },

  // The mystery song stays on this server until a card is full, so no page (and no host) can see it before.
  // played: the songs ticked on Check bingo, as cell texts.
  'POST /api/gift': ({ set, played }) => {
    const file = inOut(`${set}_gift.csv`);
    if (!existsSync(file)) return { gift: false };
    const cards = readCards(set), heard = new Set([].concat(played ?? []));
    if (!cards.some((c) => c.grid.flat().every((t) => heard.has(t)))) return { gift: true };
    const id = Number(parseCsv(readFileSync(file, 'utf8'))[1]?.[0]);
    const on = cards.filter((c) => c.ids.includes(id));
    if (!on.length) throw new Error(`the mystery song (${set}_gift.csv) is on no card of "${set}"`);
    return { gift: true, song: on[0].grid.flat()[on[0].ids.indexOf(id)], cards: on.map((c) => c.no) };
  },

  // New game: a new mystery song, so the last game's reveal does not give it away. Never sent back.
  'POST /api/gift/new': ({ set }) => {
    const file = inOut(`${set}_gift.csv`);
    if (!existsSync(file)) return { gift: false };
    const last = Number(parseCsv(readFileSync(file, 'utf8'))[1]?.[0]);
    const onCards = [...new Set(readCards(set).flatMap((c) => c.ids))];
    const pool = onCards.length > 1 ? onCards.filter((id) => id !== last) : onCards;
    writeFileSync(file, `song\n${pool[randomInt(pool.length)]}\n`);
    return { gift: true };
  },

  'POST /api/generate': async (b) => {
    const name = String(b.name ?? '').trim();
    if (!/^\w[\w .-]*$/.test(name)) throw new Error('card set name: letters, digits, spaces, dots, dashes and underscores only');
    // Printed cards can only be checked against their own key: never replace a set by accident
    if (existsSync(inOut(`${name}_key.csv`)) && !b.replace) throw new Error(`card set "${name}" already exists: pick another name, or tick "Replace"`);
    // --key=value form: a value that starts with "--" (a format, a seed) is never read as a flag
    const args = [path.join(HERE, 'generate_cards.js'), `--input=${inOut(b.input)}`, `--output=${path.join(OUT, `${name}.csv`)}`];
    const values = { number: b.number, grid: b.grid, seed: b.seed, 'max-overlap': b.maxOverlap, format: b.format, 'one-version': b.oneVersion };
    for (const [k, v] of Object.entries(values)) if (v !== undefined && String(v).trim() !== '') args.push(`--${k}=${String(v).trim()}`);
    for (const [k, on] of Object.entries({ 'clean-titles': b.cleanTitles, 'allow-versions': b.allowVersions, 'show-versions': b.showVersions, gift: b.gift })) if (on) args.push(`--${k}`);
    try {
      const { stdout, stderr } = await run(process.execPath, args, { cwd: HERE, timeout: 120_000 });
      return { set: name, log: (stderr + stdout).trim() };
    } catch (e) {
      throw new Error(String(e.stderr || e.message).trim());
    }
  },
};

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  // Only this machine's browser: the Host check stops DNS rebinding, the JSON-only POST stops cross-site forms
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, { error: 'forbidden host' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'GET' && url.pathname === '/') return send(200, readFileSync(path.join(HERE, 'ui.html')), 'text/html; charset=utf-8');
  const handler = api[`${req.method} ${url.pathname}`];
  if (!handler) return send(404, { error: 'not found' });
  try {
    let input = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') {
      if (!String(req.headers['content-type']).startsWith('application/json')) return send(415, { error: 'JSON only' });
      let body = '';
      for await (const chunk of req) if ((body += chunk).length > 100_000) throw new Error('request too large');
      input = JSON.parse(body || '{}');
    }
    send(200, await handler(input));
  } catch (e) {
    send(400, { error: e.code === 'ENOENT' ? `not found: ${path.basename(e.path ?? '')}` : e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Music bingo: http://127.0.0.1:${PORT}  (Ctrl+C to stop)`));
