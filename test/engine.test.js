import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES, checkWord, deal, podiumFor, writeTime } from '../js/engine.js';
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

test('passano in 3, ma qualcuno può sempre restare fuori', () => {
  assert.deepEqual([2, 3, 4, 5, 8].map(podiumFor), [1, 2, 3, 3, 3]);
});

test('le prime 3 parole scartano la carta e il turno si chiude', () => {
  const g = setup(5);
  const t = toWrite(g, 0);
  assert.ok(g.word('p4', 'dado', t + 2000));
  assert.ok(g.word('p2', 'bue', t + 2500));
  g.tick(t + 2600);
  assert.equal(g.view('p1', t).places, 1);
  assert.ok(g.word('p5', 'edera', t + 3000));
  g.tick(t + 3000 + RULES.settleMs - 1);
  assert.equal(g.s.phase, 'write');
  g.tick(t + 3000 + RULES.settleMs);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [5, 4, 5, 4, 4]);
  assert.ok(!g.player('p4').cards.includes('D'));
});

test('chi arriva quarto riprende la carta', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  ['ape', 'bue', 'cane', 'dado'].forEach((w, i) => g.word('p' + (i + 1), w, t + 1000 + i));
  g.tick(t + 1010);
  assert.deepEqual(g.s.entries.map((e) => [e.text, e.win]), [['ape', true], ['bue', true], ['cane', true], ['dado', false]]);
  assert.deepEqual(hands(g), [4, 4, 4, 5]);
  assert.ok(g.player('p4').cards.includes('D'));
});

test('conta il tempo sul telefono di chi scrive, ma non si può barare oltre il ritardo ammesso', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t + 3000, 3000);
  g.word('p2', 'bue', t + 3100, 3100);
  g.word('p3', 'cane', t + 3200, 3200);
  g.word('p4', 'dado', t + 3600, 2900); // scritta prima, arrivata dopo
  g.tick(t + 3600);
  assert.deepEqual(g.s.entries.map((e) => e.text), ['dado', 'ape', 'bue', 'cane']);
  assert.deepEqual(hands(g), [4, 4, 5, 4]);
  const h = setup(3);
  const u = toWrite(h, 0);
  h.word('p1', 'ape', u + 5000, -9999);
  assert.equal(h.player('p1').at, u + 5000 - RULES.lagMs);
  h.word('p2', 'bue', u + 5000, 99999);
  assert.equal(h.player('p2').at, u + 5000);
});

test('valgono solo risposte diverse, e chi ripete può riprovare', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  assert.ok(g.word('p1', 'Caffè nero', t + 100));
  assert.equal(g.word('p2', 'caffe  nero!', t + 200), false);
  assert.deepEqual(g.view('p2', t).me.refused, { word: 'caffe nero!', n: 1 });
  assert.equal(g.view('p2', t).places, 2);
  assert.ok(g.word('p2', 'bue', t + 300));
  assert.ok(g.word('p3', 'ape', t + 400));
  g.tick(t + 400 + RULES.settleMs);
  assert.deepEqual(hands(g), [4, 4, 4, 5]);
});

const played = (n, hand) => {
  const g = setup(n, hand);
  const t = toWrite(g, 0);
  ['ape', 'bue', 'cane', 'dado', 'edera'].slice(0, n).forEach((w, i) => g.word('p' + (i + 1), w, t + i));
  g.tick(t + 10);
  return [g, t + 10];
};

test('contestazione: a maggioranza la carta torna e passa la quarta risposta', () => {
  const [g, t] = played(5);
  assert.deepEqual(hands(g), [4, 4, 4, 5, 5]);
  assert.equal(g.contest('p1', 'r0', t), false); // la propria
  assert.equal(g.contest('p2', 'r3', t), false); // non è passata
  assert.ok(g.contest('p5', 'r0', t));
  assert.equal(g.s.phase, 'contest');
  assert.equal(g.view('p1', t).contest.mine, true);
  assert.equal(g.judge('p1', true), false); // l'autore non vota
  assert.equal(g.judge('p5', true), false); // chi contesta ha già votato
  g.judge('p2', false);
  g.judge('p3', true);
  g.tick(t + 1);
  assert.equal(g.s.phase, 'contest');
  g.judge('p4', false);
  g.tick(t + 2);
  assert.equal(g.s.phase, 'result');
  const e = g.view('p1', t).entries[0];
  assert.deepEqual([e.void, e.no, e.yes, e.win], [true, 3, 1, false]);
  assert.deepEqual(hands(g), [5, 4, 4, 4, 5]);
  assert.equal(g.contest('p5', 'r0', t), false); // una volta sola
});

test('contestazione: in parità, o con un solo voto contrario, la risposta vale', () => {
  const [g, t] = played(5);
  g.contest('p5', 'r0', t);
  g.judge('p2', false); g.judge('p3', true); g.judge('p4', true);
  g.tick(t + 1);
  assert.deepEqual(hands(g), [4, 4, 4, 5, 5]);
  g.contest('p5', 'r1', t);
  const late = t + RULES.contestMs + RULES.graceMs;
  alive(g, late);
  g.tick(late);
  assert.equal(g.s.phase, 'result');
  assert.equal(g.s.entries[1].win, true);
});

test('una vittoria contestata si annulla', () => {
  const [g, t] = played(3, [['A'], ['B', 'C'], ['C', 'D']]);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [0, 1, 2]);
  ['p1', 'p2'].forEach((p) => g.ready(p));
  g.contest('p3', 'r0', t);
  g.judge('p2', false);
  g.tick(t + 1);
  assert.deepEqual(hands(g), [1, 1, 1]); // passa anche la terza
  ['p1', 'p2', 'p3'].forEach((p) => g.ready(p));
  g.tick(t + 2);
  assert.equal(g.s.phase, 'count');
});

test('scaduto il tempo passa chi ha scritto, gli altri tengono le carte', () => {
  const g = setup(4);
  let t = toWrite(g, 0);
  g.word('p1', 'ape', t + 50);
  assert.equal(g.word('p2', 'zebra', t + 60), false);
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [4, 5, 5, 5]);
});

test('se nessuno scrive restano tutte le carte', () => {
  const g = setup(3);
  let t = toWrite(g, 0);
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'result');
  assert.equal(g.s.entries.length, 0);
  assert.deepEqual(hands(g), [5, 5, 5]);
});

test('vince chi finisce le carte, poi si può rigiocare', () => {
  const g = setup(3, [['A'], ['B', 'C'], ['C', 'D']]);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t);
  g.word('p2', 'bue', t + 1);
  g.word('p3', 'cane', t + 2);
  g.tick(t + 3);
  assert.equal(g.s.phase, 'result'); // si può ancora contestare
  ['p1', 'p2', 'p3'].forEach((p) => g.ready(p));
  g.tick(t + 4);
  assert.equal(g.s.phase, 'end');
  assert.deepEqual(hands(g), [0, 1, 2]);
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

test('le parole altrui restano segrete fino al risultato', () => {
  const g = setup(4);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t);
  assert.ok(!JSON.stringify(g.view('p2', t)).includes('ape'));
  ['bue', 'cane', 'dado'].forEach((w, i) => g.word('p' + (i + 2), w, t));
  g.tick(t + 1);
  const seen = g.view('p2', t).entries.find((e) => e.text === 'ape');
  assert.deepEqual([seen.by, seen.mine, seen.win], ['G0', false, true]);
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
  const { writeMs, contest, ...old } = g.s;
  const back = new Game({ code: '1', topics: TOPICS, state: { ...old, phase: 'vote' } });
  assert.equal(back.s.writeMs, RULES.writeMs);
  assert.equal(back.s.phase, 'deal');
});
