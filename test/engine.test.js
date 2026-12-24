import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES, checkWord, deal, placesFor, writeTime } from '../js/engine.js';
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
const hands = (g) => g.s.players.map((p) => p.cards.length);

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

// Fa scrivere `words` (null = niente) e arriva al voto.
const toVote = (g, words, t = 0) => {
  t = toWrite(g, t);
  words.forEach((w, i) => w && g.word('p' + (i + 1), w));
  t += g.s.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  return t;
};
const idOf = (g, text) => g.s.entries.find((e) => e.text === text).id;
const voteAll = (g, voter, ...yes) => g.s.entries.forEach((e) => g.vote(voter, e.id, yes.includes(e.text)));
const settle = (g, t) => { g.tick(t); g.tick(t + RULES.settleMs); };

test('il turno arriva sempre in fondo, anche se hanno già risposto tutti', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  ['ape', 'bue', 'cane'].forEach((w, i) => assert.ok(g.word('p' + (i + 1), w)));
  alive(g, t + RULES.writeMs);
  g.tick(t + RULES.writeMs);
  assert.equal(g.s.phase, 'write');
  g.tick(t + RULES.writeMs + RULES.graceMs);
  assert.equal(g.s.phase, 'vote');
});

test('passano le 3 risposte con più sì', () => {
  assert.deepEqual([2, 3, 4, 5, 12].map(placesFor), [1, 2, 3, 3, 3]);
  const g = setup(5);
  const t = toVote(g, ['ape', 'bue', 'cane', 'dado', 'edera']);
  voteAll(g, 'p1', 'bue', 'cane', 'dado', 'edera');
  voteAll(g, 'p2', 'ape', 'cane', 'dado', 'edera');
  voteAll(g, 'p3', 'ape', 'bue', 'dado', 'edera');
  voteAll(g, 'p4', 'ape', 'edera', 'cane');
  voteAll(g, 'p5', 'dado', 'cane');
  settle(g, t + 1); // cane 4, dado 4, edera 4, ape 3, bue 2
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [5, 5, 4, 4, 4]);
  const by = Object.fromEntries(g.s.entries.map((e) => [e.text, [e.valid, e.win]]));
  assert.deepEqual(by, { cane: [true, true], dado: [true, true], edera: [true, true], ape: [true, false], bue: [false, false] });
});

test('a pari voti passa chi ha risposto prima', () => {
  const g = setup(5);
  let t = toWrite(g, 0);
  [['p4', 'dado'], ['p2', 'bue'], ['p5', 'edera'], ['p1', 'ape'], ['p3', 'cane']].forEach(([p, w]) => g.word(p, w));
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5']) voteAll(g, p, 'ape', 'bue', 'cane', 'dado', 'edera');
  settle(g, t + 1);
  assert.deepEqual(g.s.entries.map((e) => e.text), ['dado', 'bue', 'edera', 'ape', 'cane']);
  assert.deepEqual(hands(g), [5, 4, 5, 4, 4]);
});

test('senza maggioranza non passa nemmeno la più votata', () => {
  const g = setup(5);
  const t = toVote(g, ['ape', 'bue', null, null, null]);
  voteAll(g, 'p1');
  voteAll(g, 'p2', 'ape');
  voteAll(g, 'p3', 'ape');
  voteAll(g, 'p4');
  voteAll(g, 'p5');
  settle(g, t + 1); // ape 2 a 2, bue 0 a 4
  assert.deepEqual(hands(g), [5, 5, 5, 5, 5]);
});

test('in parità, o senza voti, la risposta non passa', () => {
  const g = setup(3);
  const t = toVote(g, ['ape', 'bue', null]);
  g.vote('p2', idOf(g, 'ape'), true);
  g.vote('p3', idOf(g, 'ape'), false);
  const later = t + 60 * 60 * 1000; // nessun limite di tempo
  alive(g, later);
  g.tick(later);
  assert.equal(g.s.phase, 'vote');
  g.force(later);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [5, 5, 5]);
});

test('non si vota la propria, e un voto si può correggere', () => {
  const g = setup(3);
  const t = toVote(g, ['ape', null, null]);
  const ape = idOf(g, 'ape');
  assert.equal(g.vote('p1', ape, true), false);
  g.vote('p2', ape, false);
  g.vote('p3', ape, true);
  g.tick(t + 1);
  assert.equal(g.s.phase, 'vote'); // breve attesa per correggere
  g.vote('p2', ape, true);
  settle(g, t + 2);
  assert.deepEqual(hands(g), [4, 5, 5]);
  assert.deepEqual([g.s.entries[0].yes, g.s.entries[0].no], [2, 0]);
});

test('si può cambiare voto finché manca qualcuno', () => {
  const g = setup(4);
  const t = toVote(g, ['ape', null, null, null]);
  g.vote('p2', 'r0', true);
  g.vote('p3', 'r0', true);
  g.tick(t + 5000);
  assert.ok(g.vote('p2', 'r0', false));
  assert.ok(g.vote('p3', 'r0', false));
  g.vote('p4', 'r0', true);
  settle(g, t + 6000);
  assert.deepEqual([g.s.entries[0].yes, g.s.entries[0].no, g.s.entries[0].win], [1, 2, false]);
  assert.equal(g.vote('p2', 'r0', true), false); // voto chiuso
});

test('valgono solo risposte diverse, e chi ripete può riprovare', () => {
  const g = setup(4);
  toWrite(g, 0);
  assert.ok(g.word('p1', 'Caffè nero'));
  assert.equal(g.word('p2', 'caffe  nero!'), false);
  assert.deepEqual(g.view('p2', 0).me.refused, { word: 'caffe nero!', n: 1 });
  assert.ok(g.word('p2', 'bue'));
});

test('se nessuno risponde si salta il voto e restano tutte le carte', () => {
  const g = setup(3);
  toVote(g, [null, null, null]);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [5, 5, 5]);
});

test('vince chi finisce le carte, poi si può rigiocare', () => {
  const g = setup(3, [['A'], ['B', 'C'], ['C', 'D']]);
  const t = toVote(g, ['ape', 'bue', 'cane']);
  voteAll(g, 'p1');
  voteAll(g, 'p2', 'ape');
  voteAll(g, 'p3', 'ape');
  settle(g, t + 1);
  assert.equal(g.s.phase, 'end');
  assert.deepEqual(hands(g), [0, 2, 2]);
  assert.ok(g.start());
  assert.ok(g.s.players.every((p) => p.cards.length === 5));
});

test('chi cade durante il voto non blocca gli altri', () => {
  const g = setup(4);
  const t = toVote(g, ['ape', null, null, null]);
  g.vote('p2', 'r0', true);
  g.vote('p3', 'r0', true);
  g.leave('p4');
  settle(g, t + 1);
  assert.deepEqual(hands(g), [4, 5, 5, 5]);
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

test('le risposte sono segrete mentre si scrive e anonime mentre si vota', () => {
  const g = setup(4);
  toWrite(g, 0);
  g.word('p1', 'ape');
  assert.ok(!JSON.stringify(g.view('p2', 0)).includes('ape'));
  const h = setup(3);
  const t = toVote(h, ['ape', 'bue', 'cane']);
  const seen = h.view('p2', t).entries.find((e) => e.text === 'ape');
  assert.deepEqual(Object.keys(seen), ['id', 'text', 'mine']);
  voteAll(h, 'p1'); voteAll(h, 'p2', 'ape'); voteAll(h, 'p3', 'ape');
  settle(h, t + 1);
  const e = h.view('p2', t).entries[0];
  assert.deepEqual([e.text, e.by, e.yes, e.no, e.win], ['ape', 'G0', 2, 0, true]);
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
  const { writeMs, version, votes, ...old } = g.s;
  const back = new Game({ code: '1', topics: TOPICS, state: { ...old, phase: 'vote' } });
  assert.equal(back.s.writeMs, RULES.writeMs);
  assert.equal(back.s.phase, 'deal');
});
