import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES, SPECIALS, STAKES, checkPlay, checkWord, deal, dealEven, mask, placesFor, points, writeTime } from '../js/engine.js';
import { IDEAS, idea } from '../js/ideas.js';
import { GAPS, GAPS_18, TELE, TELE_18, TOPICS, TOPICS_18 } from '../js/topics.js';

const setup = (n, hands, rules = {}) => {
  const g = new Game({ code: '1234', topics: TOPICS, gaps: GAPS, tele: TELE, ...rules });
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
  words.forEach((w, i) => w && g.word('p' + (i + 1), w, t + 100 + i));
  t += g.s.turnMs + RULES.graceMs;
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
  ['ape', 'bue', 'cane'].forEach((w, i) => assert.ok(g.word('p' + (i + 1), w, t + i)));
  alive(g, t + RULES.writeMs);
  g.tick(t + RULES.writeMs);
  assert.equal(g.s.phase, 'write');
  g.tick(t + RULES.writeMs + RULES.graceMs);
  assert.equal(g.s.phase, 'vote');
});

test('passano le 3 risposte con più sì', () => {
  assert.deepEqual([2, 3, 4, 5, 12].map((n) => placesFor(n)), [1, 2, 3, 3, 3]);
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

test('a pari voti passa la lettera che vale di più, poi la più veloce', () => {
  const g = setup(5);
  let t = toWrite(g, 0);
  // [chi, risposta, arrivo, tempo sul suo telefono]
  [['p4', 'dado', 2000, 2000], ['p2', 'bue', 3000, 2900], ['p5', 'edera', 5000, 4900], ['p1', 'ape', 5200, 4000], ['p3', 'cane', 6000, 6000]]
    .forEach(([p, w, at, ms]) => g.word(p, w, t + at, ms));
  t += RULES.writeMs + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5']) voteAll(g, p, 'ape', 'bue', 'cane', 'dado', 'edera');
  settle(g, t + 1);
  assert.deepEqual(g.s.entries.map((e) => [e.text, e.ms]), [['bue', 2900], ['dado', 2000], ['edera', 4900], ['ape', 4000], ['cane', 6000]]);
  assert.deepEqual(hands(g), [5, 4, 5, 4, 4]);
});

test('il tempo dichiarato non può superare il ritardo ammesso', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t + 5000, -50);
  g.word('p2', 'bue', t + 5000, 99999);
  g.word('p3', 'cane', t + 5000);
  assert.deepEqual(g.s.players.map((p) => p.answers[0].ms), [5000 - RULES.lagMs, 5000, 5000]);
});

// ---- a tempo

const race = (n, hands, wanted = 3) => setup(n, hands, { mode: 'race', wanted });
const rush = (g, words) => { // risposte a un secondo l'una dall'altra
  const t = toWrite(g, 0);
  words.forEach((w, i) => g.word('p' + (i + 1), w, t + 1000 * (i + 1), 1000 * (i + 1)));
  return t + 1000 * words.length;
};
const allReady = (g, t) => { g.s.players.forEach((p) => g.ready(p.id)); g.tick(t); };

test('a tempo: il turno si chiude alle prime risposte, senza voto', () => {
  const g = race(5);
  const t = rush(g, ['ape', 'bue']);
  g.tick(t + 100);
  assert.equal(g.s.phase, 'write');
  assert.equal(g.view('p1', t).free, 1);
  g.word('p3', 'cane', t + 200, 2100);
  g.tick(t + 200 + RULES.settleMs - 1);
  assert.equal(g.s.phase, 'write');
  g.tick(t + 200 + RULES.settleMs);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [4, 4, 4, 5, 5]);
});

test('a tempo: si sceglie quante risposte passano, ma uno resta sempre fuori', () => {
  assert.deepEqual([placesFor(5, 1), placesFor(5, 6), placesFor(3, 3)], [1, 4, 2]);
  const g = race(5, null, 1);
  const t = rush(g, ['ape']);
  g.tick(t + RULES.settleMs);
  assert.deepEqual(hands(g), [4, 5, 5, 5, 5]);
});

test('a tempo: una contestazione accolta annulla e fa passare la risposta dopo', () => {
  const g = race(5);
  const t = rush(g, ['ape', 'bue', 'cane', 'dado', 'edera']);
  g.tick(t);
  assert.deepEqual(hands(g), [4, 4, 4, 5, 5]);
  assert.equal(g.contest('p1', 'r0'), false); // la propria
  assert.equal(g.contest('p2', 'r3'), false); // non è passata
  assert.ok(g.contest('p5', 'r0'));
  const v = g.view('p2', t);
  assert.deepEqual([v.phase, v.contest.by, v.contest.author, v.entries.map((e) => e.text)], ['vote', 'G4', 'G0', ['ape']]);
  assert.equal(g.vote('p1', 'r0', true), false); // l'autore non vota
  assert.equal(g.vote('p2', 'r1', false), false); // si vota solo la contestata
  g.vote('p2', 'r0', false); g.vote('p3', 'r0', true); g.vote('p4', 'r0', false);
  settle(g, t + 1);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(hands(g), [5, 4, 4, 4, 5]);
  assert.equal(g.contest('p5', 'r0'), false); // una volta sola
  g.contest('p5', 'r1');
  g.vote('p1', 'r1', true); g.vote('p3', 'r1', true); g.vote('p4', 'r1', false); // 2 a 2
  settle(g, t + 5000);
  assert.deepEqual(hands(g), [5, 4, 4, 4, 5]); // in parità vale
});

test('a tempo: la vittoria si può contestare finché non confermano tutti', () => {
  const g = race(3, [['A'], ['B', 'C'], ['C', 'D']]);
  const t = rush(g, ['ape', 'bue']);
  g.tick(t + RULES.settleMs);
  assert.equal(g.s.phase, 'result');
  g.contest('p3', 'r0');
  g.vote('p2', 'r0', false);
  settle(g, t + 2000);
  assert.deepEqual(hands(g), [1, 1, 2]);
  allReady(g, t + 4000);
  assert.equal(g.s.phase, 'count');
  const h = race(3, [['A'], ['B', 'C'], ['C', 'D']]);
  const u = rush(h, ['ape', 'bue']);
  h.tick(u + RULES.settleMs);
  allReady(h, u + 2000);
  assert.equal(h.s.phase, 'end');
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
  assert.deepEqual(Object.keys(seen), ['id', 'text', 'mine', 'open']);
  voteAll(h, 'p1'); voteAll(h, 'p2', 'ape'); voteAll(h, 'p3', 'ape');
  settle(h, t + 1);
  const e = h.view('p2', t).entries[0];
  assert.deepEqual([e.text, e.by, e.yes, e.no, e.win], ['ape', 'G0', 2, 0, true]);
});

test('si gioca da 2 in su e nessun argomento è doppio', () => {
  const g = new Game({ code: '1', topics: TOPICS });
  g.join('a', 'A', 0, true);
  assert.equal(g.start(), false);
  g.join('b', 'B', 0);
  assert.equal(g.start(), true);
  const all = [...TOPICS, ...TOPICS_18, ...GAPS, ...GAPS_18, ...TELE, ...TELE_18];
  assert.equal(new Set(all).size, all.length);
  assert.ok(TOPICS.length >= 500 && TOPICS_18.length >= 300);
  assert.deepEqual(all.filter((t) => t.length > 58), []);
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

// ---- round speciali

const special = (type, n, hands, rules) => { const g = setup(n, hands, rules); g.s.next = type; return g; };

test('un round speciale ogni 3, tutti i tipi prima di ripetersi', () => {
  const g = setup(3);
  const seen = [];
  let t = 0;
  for (let round = 1; round <= 48; round++) {
    const announced = g.view('p1', t).next;
    t = toVote(g, [null, null, null], t) + 1;
    assert.equal(g.s.special, announced); // annunciato nel turno prima
    assert.equal(!!g.s.special, round % 3 === 0);
    if (g.s.special) seen.push(g.s.special);
    if (g.s.special === 'complete') assert.ok(GAPS.includes(g.s.topic));
    else if (g.s.special === 'telepathy') assert.ok(TELE.includes(g.s.topic));
    else assert.ok(TOPICS.includes(g.s.topic));
  }
  assert.deepEqual([...seen.slice(0, 8)].sort(), [...SPECIALS].sort());
  assert.deepEqual([...seen.slice(8, 16)].sort(), [...SPECIALS].sort());
  assert.ok(seen.every((x, i) => x !== seen[i - 1]));
});

test('vale doppio: metà tempo in più, due risposte, due carte scartate', () => {
  const g = special('double', 3, null, { writeMs: 20_000 });
  let t = toWrite(g, 0);
  assert.equal(g.view('p1', t).left, 30_000);
  assert.ok(g.word('p1', 'ape', t + 100));
  assert.equal(g.word('p1', 'aereo', t + 200), false); // la A è già usata
  assert.ok(g.word('p1', 'bue', t + 25_000));
  assert.equal(g.word('p1', 'cane', t + 25_100), false); // al massimo due
  g.word('p2', 'dado', t + 300);
  t += 30_000 + RULES.graceMs;
  alive(g, t);
  g.tick(t);
  assert.equal(g.s.phase, 'vote');
  assert.equal(g.vote('p1', idOf(g, 'bue'), true), false);
  voteAll(g, 'p1', 'dado');
  voteAll(g, 'p2', 'ape', 'bue');
  voteAll(g, 'p3', 'ape', 'bue');
  settle(g, t + 1);
  assert.deepEqual(hands(g), [3, 5, 5]);
  assert.deepEqual(g.player('p1').cards, ['C', 'D', 'E']);
});

test('vale doppio: con una carta sola si dà una risposta, e da 15 secondi si passa a 23', () => {
  const g = special('double', 3, [['A'], ['B', 'C'], ['D', 'E']], { writeMs: 15_000 });
  const t = toWrite(g, 0);
  assert.equal(g.s.turnMs, 23_000);
  assert.deepEqual(['p1', 'p2'].map((p) => g.view(p, t).me.limit), [1, 2]);
});

test('vale doppio a tempo: il turno si chiude con il doppio dei posti', () => {
  const g = special('double', 5, null, { mode: 'race', wanted: 2 });
  const t = toWrite(g, 0);
  [['p1', 'ape'], ['p1', 'bue'], ['p2', 'cane']].forEach(([p, w], i) => g.word(p, w, t + i));
  g.tick(t + 2000);
  assert.equal(g.s.phase, 'write');
  g.word('p3', 'dado', t + 3000);
  g.tick(t + 3000 + RULES.settleMs);
  assert.deepEqual(hands(g), [3, 4, 4, 5, 5]);
});

test('swap: solo chi passa cambia una carta, una volta, con una delle tre offerte', () => {
  const g = special('swap', 3);
  const t = toVote(g, ['ape', 'bue', null]);
  voteAll(g, 'p1');
  voteAll(g, 'p2', 'ape');
  voteAll(g, 'p3', 'ape');
  settle(g, t + 1);
  const { offer } = g.view('p1', t).me;
  assert.equal(new Set(offer).size, 3);
  assert.ok(offer.every((l) => !'ABCDE'.includes(l)));
  assert.equal(g.view('p2', t).me.offer, null);
  assert.equal(g.swap('p2', 'B', offer[0]), false);
  assert.equal(g.swap('p1', 'A', offer[0]), false); // già scartata
  assert.ok(g.swap('p1', 'E', offer[1]));
  assert.deepEqual(g.player('p1').cards, ['B', 'C', 'D', offer[1]].sort());
  assert.equal(g.swap('p1', 'B', offer[0]), false);
});

test('swap a tempo: se la risposta viene annullata, salta anche lo scambio', () => {
  const g = special('swap', 5, null, { mode: 'race', wanted: 2 });
  const t = rush(g, ['ape', 'bue', 'cane', 'dado', 'edera']);
  g.tick(t);
  g.swap('p1', 'E', g.player('p1').offer[0]);
  g.swap('p2', 'E', g.player('p2').offer[0]);
  const kept = [...g.player('p2').cards];
  g.contest('p5', 'r0');
  ['p2', 'p3', 'p4'].forEach((p) => g.vote(p, 'r0', false));
  settle(g, t + 1);
  assert.deepEqual(g.player('p1').cards, ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(g.player('p2').cards, kept);
  assert.equal(g.player('p3').offer.length, 3); // è passata la terza
});

test('regalo avvelenato: chi passa dà una carta a un altro, mai l’ultima', () => {
  const g = special('gift', 3, [['A', 'Q', 'Z'], ['B', 'Q'], ['C', 'D']]);
  const t = toVote(g, ['ape', 'bue', null]);
  voteAll(g, 'p1', 'bue'); voteAll(g, 'p2', 'ape'); voteAll(g, 'p3', 'ape', 'bue');
  settle(g, t + 1);
  assert.deepEqual(hands(g), [2, 1, 2]);
  assert.deepEqual(g.view('p1', t).me.giftable, ['Q', 'Z']);
  assert.equal(g.view('p2', t).me.giftable, null); // gli resta una carta sola
  assert.equal(g.gift('p1', 'Q', 'p1'), false);
  assert.equal(g.gift('p3', 'C', 'p1'), false); // non è passato
  assert.ok(g.gift('p1', 'Q', 'p2'));
  assert.deepEqual(g.s.players.map((p) => p.cards), [['Z'], ['Q', 'Q'], ['C', 'D']]);
  assert.deepEqual(g.view('p2', t).me.received, [{ card: 'Q', from: 'G0' }]);
  assert.equal(g.gift('p1', 'Z', 'p3'), false); // un regalo solo
});

test('con due carte uguali se ne scarta una per volta', () => {
  const g = setup(3, [['Q', 'Q'], ['B', 'C'], ['D', 'E']]);
  const t = toVote(g, ['quadro', null, null]);
  voteAll(g, 'p2', 'quadro'); voteAll(g, 'p3', 'quadro');
  settle(g, t + 1);
  assert.deepEqual(g.player('p1').cards, ['Q']);
});

test('regalo a tempo: una contestazione accolta fa tornare indietro il regalo', () => {
  const g = special('gift', 4, null, { mode: 'race', wanted: 1 });
  const t = rush(g, ['ape']);
  g.tick(t + RULES.settleMs);
  g.gift('p1', 'E', 'p2');
  assert.deepEqual(hands(g), [3, 6, 5, 5]);
  g.contest('p2', 'r0'); g.vote('p3', 'r0', false); g.vote('p4', 'r0', false);
  settle(g, t + 5000);
  assert.deepEqual(hands(g), [5, 5, 5, 5]);
});

test('telepatia: passa chi scrive la stessa cosa, e sceglie cosa scartare', () => {
  const g = special('telepathy', 4);
  const t = toVote(g, ['Il Rosso', 'rosso', 'blu', null]); // le lettere non contano, si salta il voto
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(g.view('p1', t).entries.map((e) => [e.by, e.win, e.mates]), [['G0', true, ['G1']], ['G1', true, ['G0']], ['G2', false, []]]);
  assert.deepEqual(hands(g), [5, 5, 5, 5]);
  g.ready('p1');
  assert.equal(g.player('p1').ready, false); // prima deve scegliere
  assert.equal(g.drop('p3', 'A'), false);
  assert.ok(g.drop('p1', 'C'));
  g.ready('p1');
  assert.deepEqual([g.player('p1').cards.join(''), g.player('p1').ready], ['ABDE', true]);
  g.force(t); // chi non ha scelto scarta la lettera più rara
  assert.deepEqual(g.player('p2').cards, ['A', 'B', 'C', 'D']);
});

test('telepatia: con una carta sola si vince subito, e a tempo si aspettano tutti', () => {
  const g = special('telepathy', 3, [['A'], ['B', 'C'], ['D', 'E']]);
  toVote(g, ['sole', 'sole', 'luna']);
  assert.equal(g.s.phase, 'end');
  const h = special('telepathy', 4, null, { mode: 'race', wanted: 1 });
  const t = rush(h, ['sole', 'luna', 'sole']);
  h.tick(t + 2000);
  assert.equal(h.s.phase, 'write');
  h.word('p4', 'mare', t + 2100);
  h.tick(t + 2101);
  assert.equal(h.s.phase, 'result');
  assert.equal(h.contest('p2', h.s.entries[0].id), false);
});

test('tutto o niente: chi rischia scarta due carte o ne pesca una', () => {
  const g = special('allin', 4);
  assert.ok(g.bet('p1', true)); g.bet('p2', true); g.bet('p4', true); g.bet('p4', false);
  const t = toVote(g, ['ape', 'bue', 'cane', null]);
  assert.equal(g.bet('p3', true), false); // troppo tardi
  voteAll(g, 'p1', 'cane'); voteAll(g, 'p2', 'ape', 'cane'); voteAll(g, 'p3', 'ape'); voteAll(g, 'p4', 'ape', 'cane');
  settle(g, t + 1);
  assert.deepEqual(hands(g), [4, 6, 4, 5]);
  assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map((p) => g.view(p, t).me.owes), [true, false, false, false]);
  assert.ok(!'ABCDE'.includes(g.view('p2', t).me.drawn));
  g.drop('p1', 'E');
  assert.deepEqual(hands(g), [3, 6, 4, 5]);
});

test('tutto o niente: con due carte chi rischia e passa ha vinto', () => {
  const g = special('allin', 3, [['A', 'B'], ['C', 'D'], ['E', 'F']]);
  g.bet('p1', true);
  const t = toVote(g, ['ape', null, null]);
  voteAll(g, 'p2', 'ape'); voteAll(g, 'p3', 'ape');
  settle(g, t + 1);
  assert.equal(g.s.phase, 'end');
});

test('al contrario: conta una delle ultime due lettere', () => {
  assert.equal(checkWord('burrata', ['T'], 'end').letter, 'T');
  assert.equal(checkWord('perché!', ['E'], 'end').letter, 'E');
  assert.equal(checkWord('burrata', ['B', 'R'], 'end').ok, false);
  assert.deepEqual(checkWord('cane', ['Z'], 'end').letters, ['N', 'E']);
  const g = special('reverse', 3, [['T', 'Z'], ['B', 'C'], ['D', 'F']]);
  const t = toWrite(g, 0);
  assert.equal(g.word('p1', 'zucca', t), false);
  assert.ok(g.word('p1', 'gatto', t));
  assert.equal(g.player('p1').answers[0].letter, 'T');
});

test('chi l’ha detto: chi passa senza farsi scoprire scarta un’altra carta', () => {
  const g = special('guess', 4);
  const t = toVote(g, ['ape', 'bue', 'cane', null]);
  voteAll(g, 'p1', 'bue'); voteAll(g, 'p2', 'ape'); voteAll(g, 'p3', 'ape', 'bue'); voteAll(g, 'p4', 'ape', 'bue');
  settle(g, t + 1);
  assert.equal(g.s.phase, 'guess');
  const v = g.view('p4', t);
  assert.deepEqual(v.entries.map((e) => e.text).sort(), ['ape', 'bue']); // solo quelle passate, senza autore
  assert.ok(v.entries.every((e) => !('by' in e)));
  assert.deepEqual(v.suspects.map((x) => x.name), ['G0', 'G1', 'G2']); // chi non ha scritto non è sospetto
  const [ape, bue] = ['ape', 'bue'].map((w) => idOf(g, w));
  assert.equal(g.guess('p1', ape, 'p2'), false);
  assert.equal(g.guess('p1', bue, 'p4'), false);
  g.guess('p1', bue, 'p2'); g.guess('p2', ape, 'p3'); g.guess('p3', ape, 'p2'); g.guess('p3', bue, 'p1');
  g.guess('p4', ape, 'p3'); g.guess('p4', bue, 'p3');
  settle(g, t + 5000);
  assert.equal(g.s.phase, 'result');
  assert.deepEqual(['p1', 'p2'].map((p) => g.view(p, t).me.owes), [true, false]); // bue è stata scoperta da G0
  g.drop('p1', 'B');
  assert.deepEqual(hands(g), [3, 4, 5, 5]);
});

test('in due: se valgono tutte e due passa la lettera più difficile', () => {
  const g = setup(2);
  const t = toVote(g, ['ape', 'bue']); // ape scritta un attimo prima
  g.vote('p1', idOf(g, 'bue'), true);
  g.vote('p2', idOf(g, 'ape'), true);
  settle(g, t + 1);
  assert.deepEqual(hands(g), [5, 4]);
});

test('in due a tempo: si annulla solo se è d’accordo anche l’autore', () => {
  for (const [author, cards] of [[true, [4, 5]], [false, [5, 5]]]) {
    const g = race(2);
    const t = rush(g, ['ape']);
    g.tick(t + RULES.settleMs);
    assert.deepEqual(hands(g), [4, 5]);
    g.contest('p2', 'r0');
    assert.equal(g.view('p1', t).entries[0].open, true);
    g.tick(t + 2000);
    assert.equal(g.s.phase, 'vote'); // manca il voto dell'autore
    assert.ok(g.vote('p1', 'r0', author));
    settle(g, t + 3000);
    assert.deepEqual(hands(g), cards);
  }
});

test('in due «Chi l’ha detto?» non esce mai', () => {
  const g = setup(2);
  let t = 0;
  const seen = new Set();
  for (let i = 0; i < 48; i++) { t = toVote(g, [null, null], t) + 1; seen.add(g.s.special); }
  assert.ok(!seen.has('guess') && seen.has('gift') && seen.has('telepathy'));
});

test('ogni lettera del mazzo ha un punteggio', () => {
  const seen = new Set(Array.from({ length: 2000 }, () => deal()).flat());
  assert.equal(seen.size, 20);
  for (const l of seen) assert.ok(points(l) >= 1 && points(l) <= 10, l);
});

test('tutti partono con mani diverse e lo stesso totale di punti', () => {
  const sum = (h) => h.reduce((t, l) => t + points(l), 0);
  for (const n of [2, 6, 12]) {
    for (let k = 0; k < 40; k++) {
      const g = new Game({ code: '1234', topics: TOPICS });
      for (let i = 0; i < n; i++) g.join('s' + i, 'G' + i, 0, i === 0);
      assert.ok(g.start());
      const all = g.s.players.map((p) => p.cards);
      assert.deepEqual([...new Set(all.map(sum))], [g.s.total]);
      assert.equal(new Set(all.map(String)).size, n);
      for (const h of all) assert.equal(new Set(h).size, RULES.cards);
      if (n < 12) { // chi entra a partita iniziata parte dallo stesso totale
        const { id } = g.join('tardi', 'Tardi', 0);
        assert.equal(g.player(id).cards.length, RULES.cards);
        assert.ok(Math.abs(sum(g.player(id).cards) - g.s.total) <= 3);
      }
    }
  }
});

test('al contrario la E e la O valgono 1, altrimenti 2 e 4', () => {
  assert.deepEqual(['E', 'O', 'T', 'Z'].map((l) => points(l)), [2, 4, 2, 8]);
  assert.deepEqual(['E', 'O', 'T', 'Z'].map((l) => points(l, 'reverse')), [1, 1, 2, 8]);
});

// ---- scommesse
const table = (n, { entries = [], hands: h, ...rules } = {}) => {
  const g = new Game({ code: '1234', topics: TOPICS, gaps: GAPS, tele: TELE, idea, stakes: true, ...rules });
  for (let i = 0; i < n; i++) { g.join('s' + i, 'G' + i, 0, i === 0); if (entries[i]) g.enter('p' + (i + 1), entries[i]); }
  assert.ok(g.start());
  g.s.players.forEach((p, i) => { p.cards = [...(h?.[i] ?? ['A', 'B', 'C', 'D', 'E'])]; });
  return g;
};
const purses = (g) => g.s.players.map((p) => p.purse);
const money = (g) => g.s.pot + purses(g).reduce((a, b) => a + b, 0);

test('scommesse: ognuno mette nel palio la stessa parte e tiene il resto', () => {
  const g = table(3, { entries: [200, 500, 1000] });
  assert.equal(g.s.pot, 150);
  assert.deepEqual(purses(g), [150, 450, 950]);
  assert.equal(g.stake('p1', 9999), true);
  assert.equal(g.player('p1').nextStake, 150); // non più di quello che ha
  assert.equal(setup(3).stake('p1', 10), false); // solo in questa modalità
});

test('scommesse: chi passa vince la puntata dal palio, chi non passa ce la mette', () => {
  const g = table(3);
  g.stake('p1', 50); g.stake('p2', 30);
  const t = toVote(g, ['ape', 'bue', 'cane']);
  voteAll(g, 'p1', 'cane'); voteAll(g, 'p2', 'ape', 'cane'); voteAll(g, 'p3', 'ape');
  settle(g, t + 1);
  assert.deepEqual(purses(g), [200, 120, 150]);
  assert.equal(g.s.pot, 150 - 50 + 30);
  assert.equal(money(g), 600);
});

test('scommesse: se il palio non basta, chi passa se lo divide in proporzione', () => {
  const g = table(3, { entries: [2000, 2000, 100] }); // palio 0,75
  assert.equal(g.s.pot, 75);
  g.stake('p1', 200); g.stake('p2', 100);
  const t = toVote(g, ['ape', 'bue', null]);
  voteAll(g, 'p1', 'bue'); voteAll(g, 'p2', 'ape'); voteAll(g, 'p3', 'ape', 'bue');
  settle(g, t + 1);
  assert.deepEqual(g.s.players.map((p) => p.gain), [50, 25, 0]);
  assert.equal(g.s.pot, 0);
  assert.equal(money(g), 4100);
});

test('scommesse: chi finisce le carte prende tutto il palio', () => {
  const g = table(3, { hands: [['A'], ['B', 'C'], ['C', 'D']] });
  g.stake('p2', 40);
  const t = toVote(g, ['ape', null, null]);
  g.vote('p2', 'r0', true); g.vote('p3', 'r0', true);
  settle(g, t + 1);
  assert.equal(g.s.phase, 'end');
  assert.equal(g.player('p1').prize, 190);
  assert.deepEqual(purses(g), [340, 110, 150]);
  assert.equal(g.s.pot, 0);
  assert.ok(g.enter('p2', 500)); // quota per la prossima
  g.start();
  assert.equal(g.player('p2').purse, 450);
});

test('i prezzi seguono il palio: con 10 € un aiuto costa 1,50 e le lettere 0,50', () => {
  const g = table(2);
  g.s.base = g.s.pot = 1000;
  assert.equal(g.price('renew'), 50);
  assert.equal(g.price('idea'), 150);
});

test('cambiare le lettere: tante quante prima, tutte nuove, e si paga nel palio', () => {
  const g = table(3);
  const before = money(g);
  assert.ok(g.buy('p1', 'renew', 0));
  const p = g.player('p1');
  assert.equal(p.cards.length, 5);
  assert.ok(p.cards.every((l) => !'ABCDE'.includes(l)));
  assert.equal(p.purse, 140);
  assert.equal(g.s.pot, 160);
  assert.equal(money(g), before);
  g.ready('p1');
  assert.equal(g.buy('p1', 'renew', 0), false); // dopo «Ci sono» è tardi
});

test('gli aiuti si comprano mentre si scrive, uno per tipo', () => {
  const g = table(3);
  const all = money(g);
  assert.equal(g.buy('p1', 'idea', 0), false);
  const t = toWrite(g, 0);
  assert.ok(g.buy('p1', 'idea', t + 10));
  assert.equal(g.buy('p1', 'idea', t + 20), false);
  assert.ok(checkWord(g.player('p1').aids.idea, ['A', 'B', 'C', 'D', 'E']).ok);
  assert.ok(g.view('p1', t).me.aids.idea.includes('•'));
  assert.ok(!JSON.stringify(g.view('p1', t)).includes(g.s.ideas[0])); // mai la risposta intera
  assert.ok(g.buy('p2', 'time', t + 30));
  assert.equal(g.view('p2', t).left, RULES.writeMs * 1.5);
  assert.equal(g.view('p1', t).left, RULES.writeMs);
  assert.ok(g.buy('p3', 'jolly', t + 40));
  assert.ok(g.word('p3', 'zebra', t + 50));
  assert.equal(g.player('p3').answers[0].letter, 'B'); // la più difficile fra A B C D E
  const late = t + RULES.writeMs + RULES.graceMs + 100;
  alive(g, late); g.tick(late);
  assert.equal(g.s.phase, 'write'); // si aspetta chi ha comprato tempo
  assert.equal(g.word('p1', 'ape', late), false);
  assert.ok(g.word('p2', 'bue', late));
  g.tick(late);
  assert.equal(g.s.phase, 'vote');
  assert.equal(money(g), all);
  g.vote('p1', idOf(g, 'zebra'), true); g.vote('p1', idOf(g, 'bue'), true);
  g.vote('p2', idOf(g, 'zebra'), true); g.vote('p3', idOf(g, 'bue'), true);
  settle(g, late + 1);
  assert.equal(money(g), all);
  assert.deepEqual(purses(g).map((x) => 150 - x), [25, 25, 25]);
});

test('non si spende quello che si è puntato', () => {
  const g = table(3);
  g.stake('p1', 150);
  const t = toWrite(g, 0);
  assert.equal(g.buy('p1', 'time', t), false);
});

test('una contestazione rifà i conti e rimborsa le lettere cambiate', () => {
  const g = table(3, { mode: 'race' });
  const all = money(g);
  g.stake('p1', 50); g.stake('p3', 20);
  const t = rush(g, ['ape', 'bue']);
  g.tick(t + RULES.settleMs);
  assert.deepEqual(g.s.players.map((p) => p.gain), [50, 0, -20]);
  assert.ok(g.buy('p1', 'renew', t));
  assert.ok(g.contest('p2', 'r0'));
  g.vote('p3', 'r0', false);
  settle(g, t + 2000);
  assert.deepEqual(g.s.players.map((p) => p.gain), [-50, 0, -20]);
  assert.deepEqual(purses(g), [100, 150, 130]);
  assert.deepEqual(g.player('p1').cards, ['A', 'B', 'C', 'D', 'E']);
  assert.ok(g.player('p1').refund > 0);
  assert.equal(money(g), all);
});

test('chi entra a partita iniziata paga la sua parte', () => {
  const g = table(3);
  const { id } = g.join('tardi', 'Tardi', 0);
  assert.equal(g.s.pot, 200);
  assert.equal(g.player(id).purse, 150);
});

test('il jolly gioca la carta più difficile e nei pari voti vale zero', () => {
  assert.equal(checkPlay('zebra', ['A', 'N', 'B'], 'start', true).letter, 'N');
  assert.equal(checkPlay('ape', ['A', 'N'], 'start', true).letter, 'A'); // se la lettera c'è, si gioca quella
  assert.equal(checkPlay('zebra', ['A'], 'start').ok, false);
});

test('le idee iniziano con la loro lettera, senza doppioni', () => {
  const all = Object.values(IDEAS).flat();
  assert.equal(new Set(all).size, all.length);
  for (const l of 'ABCDEFGILMNOPQRSTUVZ') assert.ok(idea(TOPICS[0], [l], 'start').startsWith(l), l);
  assert.ok(STAKES.entry >= STAKES.minEntry);
});

test('l’indizio mostra solo l’inizio delle parole, mai la risposta intera', () => {
  assert.equal(mask('Peperoni a colazione'), 'Pep••••• a cola•••••');
  assert.equal(mask('Peperoni a colazione', 'end'), 'Pep••••• a c••••••ne');
  for (const x of Object.values(IDEAS).flat()) for (const rule of ['start', 'end']) {
    const m = mask(x, rule);
    assert.ok(m.includes('•') && m.length === x.length && m[0] === x[0], `${x} -> ${m}`);
  }
});

test('con il jolly vale qualsiasi parola, anche al contrario e senza la lettera', () => {
  for (const rule of ['start', 'end']) for (const w of ['zebra', 'hotel', 'quadro', 'un gatto blu']) {
    const c = checkPlay(w, ['F'], rule, true);
    assert.ok(c.ok && c.letter === 'F', w);
  }
});

test('la frequenza dei round speciali si sceglie: mai, sempre o ogni N turni', () => {
  for (const every of [0, 1, 2, 5]) {
    const g = setup(3, null, { every });
    let t = 0;
    for (let round = 1; round <= 10; round++) {
      const announced = g.view('p1', t).next;
      t = toVote(g, [null, null, null], t) + 1;
      assert.equal(g.s.special, announced);
      assert.equal(!!g.s.special, every > 0 && round % every === 0, `ogni ${every}, turno ${round}`);
    }
  }
});

test('una stanza salvata prima di questa scelta resta a uno ogni 3', () => {
  const g = setup(3);
  const old = structuredClone(g.s);
  delete old.every;
  assert.equal(new Game({ topics: TOPICS, state: old }).s.every, 3);
});

test('la risposta inviata si può cambiare finché c’è tempo, e conta il tempo nuovo', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  assert.ok(g.word('p1', 'ape', t + 1000, 1000, 0));
  assert.ok(g.word('p2', 'bue', t + 1500, 1500, 0));
  assert.equal(g.word('p1', 'ape', t + 2000, 2000, 0), false); // uguale: resta il tempo di prima
  assert.equal(g.player('p1').answers[0].ms, 1000);
  assert.ok(g.word('p1', 'cane', t + 3000, 3000, 0));
  assert.deepEqual(g.player('p1').answers.map((a) => [a.text, a.letter, a.ms]), [['cane', 'C', 3000]]);
  assert.equal(g.word('p1', 'bue', t + 4000, 4000, 0), false); // l'ha già scritta un altro
  assert.equal(g.player('p1').refused.word, 'bue');
  assert.equal(g.player('p1').answers[0].text, 'cane'); // resta quella di prima
  assert.ok(g.word('p3', 'ape', t + 5000, 5000, 0)); // quella lasciata libera si può riusare
  const late = t + RULES.writeMs + RULES.graceMs + 1;
  assert.equal(g.word('p1', 'dado', late, 9000, 0), false);
});

test('nel doppio si cambia una risposta senza toccare l’altra', () => {
  const g = special('double', 3);
  const t = toWrite(g, 0);
  g.word('p1', 'ape', t + 100, 100, 0);
  g.word('p1', 'bue', t + 200, 200, 1);
  assert.equal(g.word('p1', 'cane', t + 250, 250, 2), false); // non se ne aggiunge una terza
  assert.equal(g.word('p1', 'asino', t + 300, 300, 1), false); // la A è già nell'altra
  assert.ok(g.word('p1', 'cane', t + 400, 400, 1));
  assert.deepEqual(g.player('p1').answers.map((a) => a.text), ['ape', 'cane']);
});

test('una stanza aperta quando c’erano le vibe continua senza', () => {
  const g = setup(3);
  Object.assign(g.s, { vibe: 'meme', lastVibe: 'meme', vibeDeck: [1, 2] });
  const t = toWrite(new Game({ topics: TOPICS, state: g.s }), 0);
  assert.ok(g.s.topic);
  assert.ok(!('vibe' in g.view('p1', t)));
});

test('una parola rimandata non conta due volte e fa ripartire la conferma', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  assert.ok(g.word('p1', 'ape', t + 1000, 1000, 0));
  g.dirty = false;
  assert.equal(g.word('p1', 'ape', t + 1700, 1000, 0), false);
  assert.equal(g.dirty, true);
  assert.deepEqual(g.player('p1').answers.map((a) => [a.text, a.ms]), [['ape', 1000]]);
});

test('allo scadere si chiude appena tutti hanno mandato tutto, altrimenti si aspetta chi ha la rete lenta', () => {
  const g = setup(3);
  const t = toWrite(g, 0);
  const end = t + RULES.writeMs;
  g.word('p1', 'ape', t + 1000, 1000, 0);
  g.over('p1', g.s.round); g.over('p2', g.s.round);
  alive(g, end + 2500); g.tick(end + 2500);
  assert.equal(g.s.phase, 'write'); // manca p3
  assert.ok(g.word('p3', 'bue', end + 2600, 9900, 0)); // in ritardo, ma vale con il suo tempo
  assert.equal(g.player('p3').answers[0].ms, 9900);
  g.over('p3', g.s.round);
  g.tick(end + 2700);
  assert.equal(g.s.phase, 'vote');
  const slow = setup(3);
  const u = toWrite(slow, 0);
  slow.over('p1', 99); // un altro turno: non conta
  assert.equal(slow.player('p1').over, false);
  slow.word('p1', 'ape', u + 100);
  const last = u + RULES.writeMs + RULES.graceMs;
  alive(slow, last); slow.tick(last);
  assert.equal(slow.s.phase, 'vote'); // più di così non si aspetta nessuno
});
