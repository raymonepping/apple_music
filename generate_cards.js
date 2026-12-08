#!/usr/bin/env node
/**
 * generate_cards.js - Music bingo card generator
 *
 * Usage:
 *   node generate_cards.js --input my_list.csv --output Christmas.csv --number 10 --grid 5x5
 *
 * Optional:
 *   --seed <text>        Reproducible output (same seed + same input = same cards)
 *   --max-overlap <n>    Max songs any two cards may share (default: auto)
 *   --format <pattern>   Cell text, fields: {artist} {song} {album} {year} {id}
 *                        (default: "{artist} - {song}"); \n is a line break in the cell
 *   --clean-titles       Drop " - Remastered", "(2003 Remaster)", "(Deluxe Edition)", "(feat. ...)" etc.
 *                        from songs and albums
 *   --one-version [mode] Keep one version per title: first (default), oldest, newest
 *   --allow-versions     Allow two versions of one title on the same card (off by default)
 *   --show-versions      List the titles that exist in more than one version
 *   --gift               Hide one mystery song from the cards in <name>_gift.csv (its song number);
 *                        Check bingo reveals it after the first full card. Same seed, same cards.
 *
 * Versions of a song (same cleaned title, different artist) are always treated
 * as the same title: never twice on one card, and overlap between cards is
 * counted per title.
 *
 * Input CSV: header row with artist,song,album (case-insensitive, any order).
 * Output: <name>_01.csv .. <name>_NN.csv (one grid each) plus <name>_key.csv
 *         (card -> song ids) for checking claimed bingos.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// ---------- CLI ----------
function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i].replace(/^[—–]/, '--'); // tolerate phone autocorrect dashes
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) { args[a.slice(2, eq)] = a.slice(eq + 1); continue; } // value may contain "="
    const key = a.slice(2);
    const next = argv[i + 1];
    // Boolean flag when there is no value (end of line or next item is a flag)
    if (next === undefined || /^(--|[—–])/.test(next)) args[key] = true;
    else args[key] = argv[++i];
  }
  return args;
}

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

// ---------- CSV ----------
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  let line = 1, rowLine = 1; // file line where each row starts, for error messages
  text = text.replace(/^﻿/, '');
  // One delimiter per file, taken from the header: a ";" inside a comma CSV title stays text
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = firstLine.includes(',') || !firstLine.includes(';') ? ',' : ';';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else { field += c; if (c === '\n') line++; }
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      row.line = rowLine;
      if (row.some(f => f.trim() !== '')) rows.push(row);
      row = [];
      rowLine = ++line;
    } else field += c;
  }
  row.push(field);
  row.line = rowLine;
  if (row.some(f => f.trim() !== '')) rows.push(row);
  return rows;
}

function csvCell(v) {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------- Title cleaning ----------
/**
 * Strips streaming-service noise while keeping parts of the real title:
 *  - " - Remastered 2010", " - 1954 Version", " - Live at ...", " - Stereo"
 *    (Spotify puts version info after " - ")
 *  - "(feat. X)", "(with X)", "(From X Soundtrack)"
 *  - release noise in brackets: "(2003 Remaster)", "(Deluxe Edition)", "[1996 Remaster]", "(Single Mix)", "(Live)"
 * Keeps title parentheses such as "(Baby Please Come Home)". Used for albums too.
 */
const RELEASE_NOISE = /\b(remaster(ed)?|version|edition|deluxe|bonus|anniversary|expanded|mix|remix(es)?|edit|single|mono|stereo|live|demo|session|record(ed|ing)|soundtrack)\b/i;
function cleanTitle(title) {
  // Brackets before " - ": "Paranoid (2012 - Remaster)" must not become "Paranoid (2012"
  const cleaned = title
    .replace(/\s*[([](feat\.?|ft\.?|featuring|with|from)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s*[([][^)\]]*[)\]]/g, (group) => (RELEASE_NOISE.test(group) ? '' : group))
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s+([?!])/g, '$1') // "Why ?" -> "Why?"
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || title.trim(); // "(Live)" alone stays as it is
}

// ---------- Seeded RNG (mulberry32) ----------
function makeRng(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- Card generation ----------
/**
 * Normalised title used to detect "the same song by another artist":
 * cleaned title, lower case, accents/punctuation removed.
 *   "Rockin' Around The Christmas Tree - Remastered" -> "rockin around the christmas tree"
 */
function titleKey(title) {
  return cleanTitle(title)
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ') // any script: "Тихая ночь" must not collapse to ""
    .trim();
}

/**
 * Picks `cells` songs per card so that:
 *  - every card is unique,
 *  - usage is balanced (each song appears on floor/ceil(total/pool) cards),
 *  - a card never holds two versions of the same title (unless allowVersions),
 *  - no two cards share more than maxOverlap TITLES (versions count as the same).
 * `groups[id]` is the title group of song `id`.
 */
function generateCards({ groups, cardCount, cells, maxOverlap, allowVersions, rng }) {
  const poolSize = groups.length;
  const MAX_ATTEMPTS = 2000;
  const STRICT_ATTEMPTS = 500;
  const strictCap = Math.ceil((cardCount * cells) / poolSize);
  // When squares do not divide evenly over the songs, some songs go on one card more than others.
  // Choose those songs up front and give every card its share of them: a card full of them shares
  // more songs with other cards, ties more often and wins less.
  const extra = (cardCount * cells) % poolSize;
  const moreSquares = extra * strictCap;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const usage = new Array(poolSize).fill(0);
    const more = new Set(extra ? shuffle([...Array(poolSize).keys()], rng).slice(0, extra) : []);
    // Try perfect balance first; if the title rule makes that impossible,
    // allow one extra appearance per song (least-used still goes first).
    const cap = strictCap + (attempt >= STRICT_ATTEMPTS ? 1 : 0);
    const target = id => cap - (extra && !more.has(id) ? 1 : 0); // uses this song should end up with
    const cards = [];       // Set of song ids per card
    const cardTitles = [];  // Set of title groups per card
    let ok = true;

    for (let c = 0; c < cardCount && ok; c++) {
      // Urgency: a title group whose remaining appearances can only fit if it
      // goes on (almost) every remaining card must be placed now. Example:
      // 4 versions of "Santa Baby" x 3 appearances = 12 -> one on every card.
      const cardsLeft = cardCount - c;
      const groupLeft = new Map();
      groups.forEach((g, id) => groupLeft.set(g, (groupLeft.get(g) || 0) + Math.max(0, target(id) - usage[id])));
      const urgency = id => Math.max(
        allowVersions ? 0 : groupLeft.get(groups[id]) / cardsLeft,
        (target(id) - usage[id]) / cardsLeft,
      );
      // Most urgent first, then least used, random tie-break -> balance
      const order = shuffle([...Array(poolSize).keys()], rng)
        .sort((x, y) => (urgency(y) >= 1) - (urgency(x) >= 1) || usage[x] - usage[y]);
      const chosen = new Set();
      const titles = new Set();
      const overlap = cards.map(() => 0);
      // This card's share of the more-used songs' squares, rounded so the shares add up exactly
      const share = (k) => (extra ? Math.round((moreSquares * k) / cardCount) : 0);
      const want = { more: share(c + 1) - share(c) };
      want.rest = cells - want.more;
      const taken = { more: 0, rest: 0 };
      const kind = (id) => (more.has(id) ? 'more' : 'rest');

      // First pass keeps to the share (urgent songs always go); the second fills what the rules left open
      for (const keepShare of [true, false]) for (const id of order) {
        if (chosen.size === cells) break;
        if (chosen.has(id) || usage[id] >= cap) continue;
        if (keepShare && urgency(id) < 1 && taken[kind(id)] >= want[kind(id)]) continue;
        const g = groups[id];
        if (!allowVersions && titles.has(g)) continue; // second version of a title on this card
        // Would this title push any earlier card past the overlap limit?
        let blocked = false;
        if (!titles.has(g)) {
          for (let k = 0; k < cards.length; k++) {
            if (cardTitles[k].has(g) && overlap[k] + 1 > maxOverlap) { blocked = true; break; }
          }
        }
        if (blocked) continue;
        if (!titles.has(g)) cardTitles.forEach((t, k) => { if (t.has(g)) overlap[k]++; });
        chosen.add(id);
        titles.add(g);
        taken[kind(id)]++;
      }

      if (chosen.size < cells) { ok = false; break; }
      chosen.forEach(id => usage[id]++);
      cards.push(chosen);
      cardTitles.push(titles);
    }
    if (ok) return cards.map(set => shuffle([...set], rng)); // random positions
  }
  return null;
}

/** Keeps one song per title group. mode: first | oldest | newest */
function pickOneVersion(songs, mode) {
  const best = new Map();
  for (const s of songs) {
    const cur = best.get(s.group);
    if (!cur) { best.set(s.group, s); continue; }
    const y = parseInt(s.year, 10), cy = parseInt(cur.year, 10);
    if (mode === 'oldest' && y < (isNaN(cy) ? Infinity : cy)) best.set(s.group, s);
    if (mode === 'newest' && y > (isNaN(cy) ? -Infinity : cy)) best.set(s.group, s);
  }
  const keep = new Set(best.values());
  return songs.filter(s => keep.has(s));
}

// ---------- Main ----------
function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const k of ['input', 'output', 'number', 'grid', 'format', 'seed', 'max-overlap']) {
    if (args[k] === true) fail(`--${k} needs a value`);
  }
  const input = typeof args.input === 'string' ? args.input : fail('--input <file.csv> is required');
  const output = typeof args.output === 'string' ? args.output : fail('--output <file.csv> is required');
  const cardCount = Number(args.number ?? 10);
  if (!Number.isInteger(cardCount) || cardCount < 1) fail('--number must be a whole number of 1 or more');
  const gridMatch = String(args.grid || '5x5').toLowerCase().match(/^([1-9]\d*)x([1-9]\d*)$/);
  if (!gridMatch) fail('--grid must look like 5x5');
  const rows = +gridMatch[1], cols = +gridMatch[2], cells = rows * cols;
  const format = (args.format || '{artist} - {song}').replace(/\\n/g, '\n'); // typed "\n" = line break in the cell
  const seed = args.seed || String(Date.now());

  if (!fs.existsSync(input)) fail(`input file not found: ${input}`);
  const data = parseCsv(fs.readFileSync(input, 'utf8'));
  if (data.length < 2) fail('input CSV needs a header row and at least one song');

  const header = data[0].map(h => h.trim().toLowerCase());
  const col = name => header.indexOf(name);
  if (col('artist') < 0 || col('song') < 0) fail('input CSV header must contain "artist" and "song"');

  const clean = args['clean-titles'] !== undefined;
  const allowVersions = args['allow-versions'] !== undefined;
  const oneVersion = args['one-version'] === true ? 'first' : args['one-version'];
  if (oneVersion && !['first', 'oldest', 'newest'].includes(oneVersion)) fail('--one-version must be first, oldest or newest');

  let songs = data.slice(1).map((r, i) => {
    const raw = (r[col('song')] || '').trim();
    const album = col('album') >= 0 ? (r[col('album')] || '').trim() : '';
    return {
      id: i + 1, // song number in the input list (stable across filters)
      line: r.line,
      artist: (r[col('artist')] || '').trim(),
      song: clean ? cleanTitle(raw) : raw,
      album: clean ? cleanTitle(album) : album,
      year: col('year') >= 0 ? (r[col('year')] || '').trim() : '',
      key: titleKey(raw),
    };
  });

  // Same artist + same title ("X - Remastered" next to "X" too): keep the first, so a played song matches one key id
  const seen = new Map();
  songs = songs.filter(s => {
    if (!s.key) fail(`input line ${s.line} has no song title`);
    const k = `${s.artist.toLowerCase()}|${s.key}`;
    if (!seen.has(k)) { seen.set(k, s.line); return true; }
    console.warn(`Skipped duplicate on input line ${s.line} (same as line ${seen.get(k)}): ${s.artist} - ${s.song}`);
    return false;
  });

  // Title groups (versions of the same song share a group)
  const groupIds = new Map();
  songs.forEach(s => { if (!groupIds.has(s.key)) groupIds.set(s.key, groupIds.size); s.group = groupIds.get(s.key); });
  const versionGroups = [...groupIds.keys()]
    .map(k => songs.filter(s => s.key === k)).filter(v => v.length > 1);

  const totalInput = songs.length;
  if (oneVersion) songs = pickOneVersion(songs, oneVersion);
  const titleCount = new Set(songs.map(s => s.group)).size;
  if ((allowVersions ? songs.length : titleCount) < cells) {
    fail(`need at least ${cells} different ${allowVersions ? 'songs' : 'titles'} for a ${rows}x${cols} grid, got ${allowVersions ? songs.length : titleCount}`);
  }

  // Auto overlap limit (counted in titles): expected overlap of two random cards, plus headroom
  const expected = (cells * cells) / titleCount;
  const fixedOverlap = args['max-overlap'] !== undefined;
  let maxOverlap = fixedOverlap
    ? Number(args['max-overlap'])
    : Math.min(cells - 1, Math.ceil(expected) + 2);
  // NaN would never block anything and silently disable the limit
  if (!Number.isInteger(maxOverlap) || maxOverlap < 0) fail('--max-overlap must be a whole number of 0 or more');

  const rng = makeRng(seed);
  const groupsArr = songs.map(s => s.group);
  let cards = generateCards({ groups: groupsArr, cardCount, cells, maxOverlap, allowVersions, rng });
  // Auto mode: loosen the overlap limit step by step (more cards = more pairs to keep apart)
  while (!cards && !fixedOverlap && maxOverlap < cells - 1) {
    maxOverlap++;
    cards = generateCards({ groups: groupsArr, cardCount, cells, maxOverlap, allowVersions, rng });
  }
  if (!cards) fail(`could not satisfy --max-overlap ${maxOverlap}; raise it or add songs`);

  const outDir = path.dirname(output);
  const base = path.basename(output, path.extname(output));
  const pad = String(cardCount).length < 2 ? 2 : String(cardCount).length;
  fs.mkdirSync(outDir, { recursive: true });

  // Function replacer: a "$$" or "$'" in a title must not act as a replace pattern
  const render = s => format.replace(/\{(artist|song|album|year|id)\}/g, (_, f) => s[f]);

  const keyLines = ['card,' + Array.from({ length: cells }, (_, i) => `r${Math.floor(i / cols) + 1}c${(i % cols) + 1}`).join(',')];

  cards.forEach((ids, n) => {
    const cardNo = String(n + 1).padStart(pad, '0');
    const lines = [];
    for (let r = 0; r < rows; r++) {
      lines.push(ids.slice(r * cols, (r + 1) * cols).map(id => csvCell(render(songs[id]))).join(','));
    }
    fs.writeFileSync(path.join(outDir, `${base}_${cardNo}.csv`), lines.join('\n') + '\n');
    keyLines.push(`${cardNo},` + ids.map(id => songs[id].id).join(','));
  });
  fs.writeFileSync(path.join(outDir, `${base}_key.csv`), keyLines.join('\n') + '\n');
  // Warn, never delete: cards from an earlier, bigger run are not in this key
  const written = new Set(cards.map((_, n) => `${base}_${String(n + 1).padStart(pad, '0')}.csv`));
  const stale = fs.readdirSync(outDir).filter(f =>
    f.startsWith(`${base}_`) && /^\d+\.csv$/.test(f.slice(base.length + 1)) && !written.has(f));
  if (stale.length) console.warn(`Warning: not in this key, from an earlier run: ${stale.join(', ')}`);

  // Mystery song: drawn after the cards, so the option never changes them; only songs on a card can be drawn.
  // The log never names it: nobody, not even the host, should know it before the first full card.
  const giftFile = path.join(outDir, `${base}_gift.csv`);
  if (args.gift !== undefined) {
    const onCards = [...new Set(cards.flat())];
    fs.writeFileSync(giftFile, `song\n${songs[onCards[Math.floor(rng() * onCards.length)]].id}\n`);
  } else fs.rmSync(giftFile, { force: true }); // a replaced set must not keep the old secret

  // Report + self-check
  const titleSets = cards.map(ids => new Set(ids.map(id => songs[id].group)));
  let maxSeen = 0, minSeen = cells;
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const o = [...titleSets[i]].filter(g => titleSets[j].has(g)).length;
    maxSeen = Math.max(maxSeen, o); minSeen = Math.min(minSeen, o);
  }
  const cardsWithVersions = titleSets.filter(t => t.size < cells).length;
  const usage = new Array(songs.length).fill(0);
  cards.flat().forEach(id => usage[id]++);

  console.log(`Generated ${cardCount} cards (${rows}x${cols})`);
  console.log(`Input: ${totalInput} songs, ${groupIds.size} unique titles, ${versionGroups.length} titles with multiple versions`);
  if (oneVersion) console.log(`--one-version ${oneVersion}: using ${songs.length} songs`);
  console.log(`Seed: ${seed}`);
  if (cards.length > 1) console.log(`Shared titles between any two cards: ${minSeen}-${maxSeen} (limit ${maxOverlap})`);
  console.log(`Each song appears on ${Math.min(...usage)}-${Math.max(...usage)} cards`);
  console.log(`Cards with two versions of one title: ${cardsWithVersions}${allowVersions ? ' (--allow-versions)' : ''}`);
  if (args.gift !== undefined) console.log('Mystery song: hidden, revealed on Check bingo after the first full card');
  if (args['show-versions'] !== undefined) {
    versionGroups.forEach(v => console.log(`  ${v.length}x ${v[0].song}: ${v.map(s => s.artist).join(' / ')}`));
  }
  console.log(`Files: ${base}_01.csv .. ${base}_${String(cardCount).padStart(pad, '0')}.csv + ${base}_key.csv`);
}

// Run as a CLI; playlists.mjs imports cleanTitle for export
if (require.main === module) main();
module.exports = { cleanTitle, makeRng, shuffle };
