// Bingo odds for a card set, by simulation: play every song once in random order, many times over,
// and record when the first line (row, column, diagonal) and the first full card fall, and on which cards.
import { makeRng, shuffle } from './generate_cards.js';

// Lines as cell indexes into a row-major grid; diagonals only on a square grid (as Check bingo counts them)
export function gridLines(rows, cols) {
  const at = (r, c) => r * cols + c, n = [...Array(Math.max(rows, cols)).keys()];
  const lines = [
    ...n.slice(0, rows).map((r) => n.slice(0, cols).map((c) => at(r, c))),
    ...n.slice(0, cols).map((c) => n.slice(0, rows).map((r) => at(r, c))),
  ];
  if (rows === cols) lines.push(n.slice(0, rows).map((i) => at(i, i)), n.slice(0, rows).map((i) => at(i, cols - 1 - i)));
  return lines;
}

// grids: one 2D array of cell texts per card. Songs on no card are not in the draw (they only make the game longer).
export function odds(grids, { runs = 20000, seed = 'odds' } = {}) {
  const songs = [...new Set(grids.flat(2).filter(Boolean))];
  const songNo = new Map(songs.map((s, i) => [s, i]));
  const onSong = songs.map(() => []); // per song: [card, line ids it is in]
  const lineSize = [], cardSize = [];
  grids.forEach((g, card) => {
    const cols = Math.max(...g.map((r) => r.length)), cells = g.flatMap((r) => [...r, ...Array(cols - r.length).fill('')]);
    const cellsPerLine = gridLines(g.length, cols);
    const base = lineSize.length; // this card's lines get ids base, base + 1, ...
    for (const line of cellsPerLine) lineSize.push(line.filter((i) => cells[i]).length); // an empty cell counts as free
    cardSize.push(cells.filter(Boolean).length);
    cells.forEach((text, i) => {
      if (text) onSong[songNo.get(text)].push([card, cellsPerLine.flatMap((line, j) => (line.includes(i) ? [base + j] : []))]);
    });
  });

  const N = songs.length, K = grids.length, rng = makeRng(String(seed));
  const stat = () => ({ at: Array(N + 1).fill(0), ties: 0, share: Array(K).fill(0) });
  const line = stat(), full = stat();
  let sameCard = 0;
  const order = [...Array(N).keys()];
  for (let run = 0; run < runs; run++) {
    const lineLeft = lineSize.slice(), cardLeft = cardSize.slice();
    let lineWinners = null;
    shuffle(order, rng);
    for (let k = 0; k < N; k++) {
      const lineNow = new Set(), fullNow = new Set();
      for (const [card, ids] of onSong[order[k]]) {
        if (--cardLeft[card] === 0) fullNow.add(card);
        for (const id of ids) if (--lineLeft[id] === 0) lineNow.add(card);
      }
      if (!lineWinners && lineNow.size) {
        lineWinners = lineNow;
        record(line, k + 1, lineNow);
      }
      if (fullNow.size) {
        record(full, k + 1, fullNow);
        if (fullNow.size === 1 && lineWinners.size === 1 && fullNow.has([...lineWinners][0])) sameCard++;
        break;
      }
    }
  }
  function record(s, k, winners) {
    s.at[k]++;
    if (winners.size > 1) s.ties++;
    for (const c of winners) s.share[c] += 1 / winners.size; // a tie splits the win
  }
  const summary = (s) => {
    let sum = 0, mean = 0;
    const byK = s.at.map((n, k) => { sum += n; mean += k * n; return sum / runs; }); // P(it has happened by song k)
    const pct = (p) => byK.findIndex((v) => v >= p);
    return { byK, mean: mean / runs, p10: pct(0.1), p50: pct(0.5), p90: pct(0.9), first: s.at.findIndex(Boolean), tie: s.ties / runs, share: s.share.map((v) => v / runs) };
  };
  return { runs, songs: N, cards: K, line: summary(line), full: summary(full), sameCard: sameCard / runs };
}

// ids: per card, the playlist song numbers from the set's key file. How the set uses its playlist.
export function keyStats(ids) {
  const uses = new Map();
  for (const card of ids) for (const id of new Set(card)) uses.set(id, (uses.get(id) ?? 0) + 1);
  const counts = [...uses.values()];
  let shared = 0; // most songs any two cards have in common
  ids.forEach((a, i) => {
    const has = new Set(a);
    for (const b of ids.slice(i + 1)) shared = Math.max(shared, new Set(b.filter((id) => has.has(id))).size);
  });
  return { onCard: uses.size, maxId: Math.max(0, ...uses.keys()), uses: [Math.min(...counts), Math.max(...counts)], shared };
}
