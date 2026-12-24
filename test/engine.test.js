import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES, checkWord, deal, podiumFor, votesFor, writeTime } from '../js/engine.js';
import { TOPICS } from '../js/topics.js';

const setup = (n, hands) => {
  const g = new Game({ code: '1234', topics: TOPICS });
  for (let i = 0; i < n; i++) g.join('s' + i, 'G' + i, 0, i === 0);
  g.start();
  g.s.players.forEach((p, i) => { p.cards = [...(hands?.[i] ?? ['A', 'B', 'C', 'D', 'E'])]; });
  return g;
};
const alive = (g, t) => g.s.players.forEach((p) => p.on && g.seen(p.id, t));
const toWrite = (g, t) => {
  alive(g, t);
  g.s.players.forEach((p) => g.ready(p.id));
  g.tick(t);
  assert.equal(g.s.phase, 'count');
  t += RULES.countMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'write');
  return t;
};
const idOf = (g, text) => g.s.entries.find((e) => e.text === text).id;

test('si ricevono 5 lettere diverse, al massimo una difficile', () => {
  for (let i = 0; i < 3000; i++) {
    const h = deal();
    assert.equal(new Set(h).size, 5);
    assert.ok(h.filter((l) => 'QUZ'.includes(l)).length <= 1);
  }
});

test('la prima lettera decide la carta, accenti compresi', () => {
  assert.equal(checkWord(' èlica ', ['E']).letter, 'E');
  assert.equal(checkWord('L’Aquila', ['L']).ok, true);
  assert.equal(checkWord('zebra', ['A']).why, 'letter');
  assert.equal(checkWord('a', ['A']).why, 'short');
  assert.equal(checkWord('  ', ['A']).why, 'empty');
});

test('podio e voti si adattano ai giocatori', () => {
  assert.deepEqual([2, 3, 4, 5, 8].map(podiumFor), [1, 2, 3, 3, 3]);
  assert.equal(votesFor(2, 2), 1); // in 3
  assert.equal(votesFor(3, 3), 2); // in 4
  assert.equal(votesFor(3, 4), 3); // in 5
  assert.equal(votesFor(3, 0), 0);
});

test('in 5: le 3 parole più votate scartano, le altre riprendono la carta', () => {
  const g = setup(5);
  let t = toWrite(g, 100);
  ['ape', 'bue', 'cane', 'dado', 'edera'].forEach((w, i) => assert.ok(g.word('p' + (i + 1), w, t + i)));
  g.tick(t + 10);
  assert.equal(g.s.phase, 'vote');
  const v = (id, ...w) => g.vote(id, w.map((x) => idOf(g, x)));
  v('p1', 'bue', 'cane', 'dado');
  v('p2', 'ape', 'cane', 'dado');
  v('p3', 'ape', 'dado');
  v('p4', 'ape', 'cane');
  v('p5', 'ape', 'cane', 'dado');
  g.tick(t + 20);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(g.s.players.map((p) => p.cards.length), [4, 5, 4, 4, 5]);
  assert.ok(!g.player('p1').cards.includes('A'));
  assert.ok(g.player('p2').cards.includes('B'));
});

test('non si vota la propria parola né più del consentito', () => {
  const g = setup(5);
  const t = toWrite(g, 0);
  ['ape', 'bue', 'cane', 'dado', 'edera'].forEach((w, i) => g.word('p' + (i + 1), w, t + i));
  g.tick(t + 10);
  g.vote('p1', ['ape', 'bue', 'cane', 'dado', 'edera'].map((w) => idOf(g, w)));
  assert.equal(g.player('p1').voted.length, 3);
  assert.ok(!g.player('p1').voted.includes(idOf(g, 'ape')));
});

test('a parità di voti passa chi ha scritto prima', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t + 300);
  g.word('p2', 'bue', t + 100);
  g.word('p3', 'cane', t + 200);
  g.tick(t + 301);
  g.vote('p1', [idOf(g, 'bue')]);
  g.vote('p2', [idOf(g, 'cane')]);
  g.vote('p3', [idOf(g, 'ape')]);
  g.tick(t + 400);
  assert.deepEqual(g.s.entries.map((e) => [e.text, e.win]), [['bue', true], ['cane', true], ['ape', false]]);
});

test('scaduto il tempo si vota lo stesso, e chi non ha scritto tiene le carte', () => {
  const g = setup(4);
  let t = toWrite(g, 0);
  g.word('p1', 'ape', t + 50);
  assert.equal(g.word('p2', 'zebra', t + 60), false);
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'vote');
  g.vote('p2', [idOf(g, 'ape')]);
  g.vote('p3', []);
  g.vote('p4', []);
  g.tick(t + 1);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(g.s.players.map((p) => p.cards.length), [4, 5, 5, 5]);
});

test('se nessuno scrive si salta il voto', () => {
  const g = setup(3);
  let t = toWrite(g, 0);
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'result');
  assert.equal(g.s.entries.length, 0);
});

test('stessa parola: gli autori la condividono', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  g.word('p1', 'Ape', t + 1);
  g.word('p2', 'apè', t + 2);
  g.word('p3', 'cane', t + 3);
  g.word('p4', 'dado', t + 4);
  g.tick(t + 5);
  assert.equal(g.s.entries.length, 3);
  g.vote('p1', [idOf(g, 'Ape')]); // propria: ignorata
  g.vote('p2', []);
  g.vote('p3', [idOf(g, 'Ape')]);
  g.vote('p4', []);
  g.tick(t + 6);
  assert.deepEqual(g.s.players.map((p) => p.cards.length), [4, 4, 5, 5]);
});

test('vince chi finisce le carte, poi si può rigiocare', () => {
  const g = setup(3, [['A'], ['B', 'C'], ['C', 'D']]);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t);
  g.word('p2', 'bue', t + 1);
  g.word('p3', 'cane', t + 2);
  g.tick(t + 3);
  g.vote('p1', []);
  g.vote('p2', [idOf(g, 'ape')]);
  g.vote('p3', [idOf(g, 'ape')]);
  g.tick(t + 4);
  assert.equal(g.s.phase, 'end');
  assert.equal(g.player('p1').cards.length, 0);
  assert.ok(g.start());
  assert.ok(g.s.players.every((p) => p.cards.length === 5));
});

test('chi cade non blocca il turno e rientra con le sue carte', () => {
  const g = setup(4);
  g.player('p4').cards = ['F'];
  let t = 20_000;
  ['p1', 'p2', 'p3'].forEach((p) => { g.seen(p, t); g.ready(p); });
  g.tick(t);
  assert.equal(g.player('p4').on, false);
  assert.equal(g.s.phase, 'count');
  assert.deepEqual(g.join('altra-scheda', 'g3', t), { id: 'p4' });
  assert.deepEqual(g.player('p4').cards, ['F']);
  assert.deepEqual(g.join('intruso', 'G1', t), { error: 'taken' });
});

test('le parole altrui e gli autori restano segreti fino al risultato', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t);
  assert.ok(!JSON.stringify(g.view('p2', t)).includes('ape'));
  ['bue', 'cane', 'dado'].forEach((w, i) => g.word('p' + (i + 2), w, t));
  g.tick(t + 1);
  const seen = g.view('p2', t).entries.find((e) => e.text === 'ape');
  assert.deepEqual(Object.keys(seen), ['id', 'text', 'mine']);
});

test('si gioca solo da 3 in su e nessun argomento è doppio', () => {
  const g = new Game({ code: '1', topics: TOPICS });
  g.join('a', 'A', 0, true);
  g.join('b', 'B', 0);
  assert.equal(g.start(), false);
  assert.equal(new Set(TOPICS).size, TOPICS.length);
});

test('chi crea la stanza sceglie il tempo per scrivere', () => {
  assert.deepEqual(['5', '20', '60', '4', '61', '', '7.5', 'x'].map(writeTime),
    [5000, 20000, 60000, null, null, null, null, null]);
  const g = new Game({ code: '1', topics: TOPICS, writeMs: 20_000 });
  ['a', 'b', 'c'].forEach((s, i) => g.join(s, s, 0, i === 0));
  g.start();
  const t = toWrite(g, 0);
  assert.equal(g.view('p2', t).left, 20_000);
  alive(g, t + 15_000);
  g.tick(t + 15_000);
  assert.equal(g.s.phase, 'write');
  alive(g, t + 20_000 + RULES.graceMs);
  g.tick(t + 20_000 + RULES.graceMs);
  assert.equal(g.s.phase, 'result');
  // Una stanza salvata prima di questa opzione resta a dieci secondi.
  const { writeMs, ...old } = g.s;
  assert.equal(new Game({ code: '1', topics: TOPICS, state: old }).s.writeMs, RULES.writeMs);
});
