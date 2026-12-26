// The web page's guards, against a real server on a free port with a temp output folder. Never touches Music.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './playlists.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = mkdtempSync(path.join(tmpdir(), 'bingo-ui-'));

const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// One request; host and content type can be set, which fetch does not allow for Host
function ask(port, method, url, { body, host = `127.0.0.1:${port}`, type = 'application/json' } = {}) {
  return new Promise((ok, fail) => {
    const req = http.request({ port, host: '127.0.0.1', method, path: url, headers: { host, 'content-type': type } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c)).on('end', () => ok({ status: res.statusCode, text, json: () => JSON.parse(text) }));
    });
    req.on('error', fail);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

test('ui: the server answers only this Mac, stays in output/ and keeps the mystery song secret', async (t) => {
  writeFileSync(path.join(OUT, 'list.csv'), ['artist,song', ...Array.from({ length: 30 }, (_, i) => `Artist ${i},Song ${i}`)].join('\n'));
  const made = spawnSync(process.execPath, [path.join(HERE, 'generate_cards.js'), '--input', path.join(OUT, 'list.csv'), '--output', path.join(OUT, 'Set.csv'), '--number', '2', '--grid', '3x3', '--seed', 'ui', '--gift'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);

  const port = await freePort();
  const server = spawn(process.execPath, [path.join(HERE, 'ui.mjs')], { env: { ...process.env, PORT: String(port), BINGO_OUT: OUT } });
  t.after(() => server.kill());
  await new Promise((ok, fail) => { server.stdout.on('data', (d) => /Music bingo/.test(d) && ok()); server.on('exit', fail); });

  assert.equal((await ask(port, 'GET', '/')).status, 200);
  assert.equal((await ask(port, 'GET', '/', { host: 'evil.example' })).status, 403, 'a foreign Host (DNS rebinding) is refused');
  assert.deepEqual((await ask(port, 'GET', '/api/sets')).json(), ['Set']);

  for (const file of ['../README.md', '.gitignore', '/etc/hosts']) {
    const r = await ask(port, 'GET', `/api/list?file=${encodeURIComponent(file)}`);
    assert.equal(r.status, 400, `${file} must stay out of reach`);
    assert.match(r.json().error, /bad file name/);
  }

  assert.equal((await ask(port, 'POST', '/api/generate', { body: 'name=x', type: 'application/x-www-form-urlencoded' })).status, 415, 'a cross-site form post is refused');
  const bad = await ask(port, 'POST', '/api/generate', { body: { name: '../x', input: 'list.csv' } });
  assert.match(bad.json().error, /card set name/);
  const again = await ask(port, 'POST', '/api/generate', { body: { name: 'Set', input: 'list.csv' } });
  assert.equal(again.status, 400);
  assert.match(again.json().error, /already exists/, 'printed cards are never replaced without Replace');

  const before = (await ask(port, 'POST', '/api/gift', { body: { set: 'Set', played: [] } })).json();
  assert.deepEqual(before, { gift: true }, 'no song is named before a card is full');
  const card = parseCsv(readFileSync(path.join(OUT, 'Set_01.csv'), 'utf8')).filter((r) => r.join('').trim()).flat();
  const after = (await ask(port, 'POST', '/api/gift', { body: { set: 'Set', played: card } })).json();
  assert.equal(after.gift, true);
  assert.ok(after.song && after.cards.length, 'a full card reveals the song and the cards that hold it');
});
