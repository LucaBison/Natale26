// Regole del gioco. Nessun DOM e nessuna rete: gira uguale nel browser e nei test.

export const RULES = {
  cards: 5, // lettere a testa
  writeMs: 10_000, // tempo per scrivere la parola, se chi crea la stanza non lo cambia
  minWrite: 5, // secondi
  maxWrite: 60,
  graceMs: 1_500, // margine per le parole ancora in viaggio sulla rete
  countMs: 3_000, // 3, 2, 1
  places: 3, // risposte che passano a ogni turno
  maxPlaces: 6,
  settleMs: 800, // attesa dopo l'ultimo voto o l'ultimo posto, per i tocchi sbagliati e la rete
  lagMs: 1_500, // ritardo di rete massimo che si riconosce a chi risponde
  specialEvery: 3, // ogni quanti turni arriva un round speciale, se chi crea la stanza non cambia
  maxEvery: 10,
  doubleTime: 1.5, // «Vale doppio!»: quanto tempo in più
  offers: 3, // «Swap!»: lettere fra cui scegliere
  contestMin: 2, // «non vale» che servono almeno per annullare, oltre alla maggioranza
  minPlayers: 2,
  maxPlayers: 12,
  maxWord: 60,
  maxName: 14,
};

/** Modalità scommesse: importi in centesimi. Il gioco tiene i conti, non muove soldi. */
export const STAKES = {
  entry: 200, minEntry: 100, maxEntry: 2000, // con quanto si entra
  ante: .25, // parte della quota più bassa che ognuno mette nel palio
  renew: .05, // cambiare le lettere, in proporzione al palio
  aid: .15, // un aiuto
  time: .5, // «Tempo»: quanto si allunga il turno di chi lo compra
  coin: 5, // si arrotonda ai 5 centesimi
};
const coins = (cents) => Math.max(STAKES.coin, Math.round(cents / STAKES.coin) * STAKES.coin);
/** Gli aiuti che si comprano mentre si scrive. */
export const AIDS = ['idea', 'time', 'jolly'];

// Peso di ogni iniziale: circa quante parole italiane comuni cominciano così.
const LETTERS = {
  A: 9, B: 7, C: 11, D: 7, E: 5, F: 8, G: 7, I: 6, L: 7, M: 9, N: 5,
  O: 5, P: 11, R: 8, S: 11, T: 8, U: 2, V: 7, Q: 1, Z: 2,
};
const HARD = new Set(['Q', 'U', 'Z']);

/**
 * Punti di ogni lettera, come a Scarabeo ma per difficoltà come iniziale: a pari voti passa la più alta.
 * I, L e U valgono poco perché basta partire da un articolo, la E perché basta «È…».
 */
const POINTS = {
  A: 1, C: 1, I: 1, L: 1, P: 1, S: 1, D: 2, E: 2, M: 2, R: 2, T: 2, U: 2,
  B: 3, F: 3, G: 3, V: 3, N: 4, O: 4, Z: 8, Q: 10,
};
/** In «Al contrario!» le vocali con cui finiscono quasi tutte le parole valgono il minimo. */
export const points = (letter, special = '') =>
  special === 'reverse' && 'AEIO'.includes(letter) ? 1 : POINTS[letter] ?? 0;
/** Quanto vale una risposta a pari voti. Con il jolly la lettera non è tua, quindi niente punti. */
export const worth = (e, special) => (e.jolly ? 0 : points(e.letter, special));
const total = (hand) => hand.reduce((sum, l) => sum + points(l), 0);

export const clean = (text, max) =>
  String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);

const key = (text) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

const alpha = (text) => key(text).replace(/[^A-Z]/g, '');
const plain = (text) => key(text).replace(/[^A-Z0-9]/g, '');

/** Due risposte sono uguali se cambiano solo maiuscole, accenti, spazi o punteggiatura. */
const same = (a, b) => plain(a) === plain(b);

/** Per la telepatia «il gatto», «un gatto» e «gatto» sono la stessa risposta. */
const bare = (text) => plain(key(text).replace(/^((IL|LO|LA|I|GLI|LE|UN|UNO|UNA)\s+|(L|UN)\s*['’]\s*)(?=\S)/, ''));

/**
 * La risposta decide quale carta si gioca.
 * start: conta la prima lettera. end: una delle ultime due. free: le lettere non contano.
 */
export function checkWord(text, cards, rule = 'start') {
  const word = clean(text, RULES.maxWord);
  const all = alpha(word);
  if (!all) return { ok: false, letter: '', letters: [], why: 'empty' };
  const letters = rule === 'free' ? [] : rule === 'end' ? [...all.slice(-2)] : [all[0]];
  const letter = letters.find((l) => cards.includes(l)) ?? '';
  if (rule !== 'free' && !letter) return { ok: false, letter: letters.at(-1), letters, why: 'letter' };
  if (all.length < 2) return { ok: false, letter, letters, why: 'short' };
  return { ok: true, letter, letters, word };
}

/** Come checkWord, ma con il jolly va bene ogni lettera e si gioca la carta più difficile. */
export function checkPlay(text, cards, rule, jolly = false) {
  const c = checkWord(text, cards, rule);
  if (!jolly || c.why !== 'letter' || !cards.length) return c;
  const free = checkWord(text, cards, 'free');
  const [letter] = [...cards].sort((a, b) => points(b) - points(a) || LETTERS[a] - LETTERS[b]);
  return free.ok ? { ...free, letter, jolly: true } : free;
}

/** L'indizio di «Idea»: solo l'inizio di ogni parola, il resto sono puntini. Al contrario si vede anche la fine. */
export function mask(text, rule = 'start') {
  const words = clean(text, RULES.maxWord).split(' ');
  return words.map((w, i) => {
    const letters = [...w];
    const spots = letters.flatMap((c, k) => (/\p{L}|\d/u.test(c) ? [k] : []));
    if (spots.length < 4) return w;
    const shown = new Set(rule === 'end' && i === words.length - 1
      ? [spots[0], ...spots.slice(-2)] : spots.slice(0, Math.ceil(spots.length * .35)));
    return letters.map((c, k) => (spots.includes(k) && !shown.has(k) ? '•' : c)).join('');
  }).join(' ');
}

/** `cards` senza `letters`, una copia alla volta: con i regali si possono avere doppioni. */
export function minus(cards, letters) {
  const out = [...cards];
  for (const l of letters) if (out.includes(l)) out.splice(out.indexOf(l), 1);
  return out;
}

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Cinque lettere tutte diverse, al massimo una difficile. */
export const deal = (n = RULES.cards, rng = Math.random) => draw(n, rng);

/**
 * Una mano diversa a testa, tutte con lo stesso totale di punti.
 * Se ne pescano tante e si sceglie un totale che basta per tutti; `sum` lo impone a chi entra dopo.
 */
export function dealEven(players, rng = Math.random, sum = 0) {
  const groups = new Map();
  for (let i = 0; i < 400; i++) {
    const hand = draw(RULES.cards, rng);
    const t = total(hand);
    if (!groups.has(t)) groups.set(t, new Map());
    groups.get(t).set(hand.join(''), hand);
  }
  const all = [...groups].map(([t, hands]) => ({ t, hands: [...hands.values()] }));
  const fit = all.filter((g) => g.hands.length >= players);
  const pick = fit.flatMap((g) => g.hands.map(() => g)); // i totali più comuni escono più spesso
  const { t, hands } = sum ? all.sort((a, b) => Math.abs(a.t - sum) - Math.abs(b.t - sum))[0]
    : pick[Math.floor(rng() * pick.length)] ?? all.sort((a, b) => b.hands.length - a.hands.length)[0];
  return { total: t, hands: Array.from({ length: players }, (_, i) => hands[i % hands.length]) };
}

/** `n` lettere diverse, mai fra quelle in `without`. */
function draw(n, rng, without = []) {
  const hand = [];
  const pool = { ...LETTERS };
  for (const l of without) delete pool[l];
  while (hand.length < n) {
    const entries = Object.entries(pool);
    let r = rng() * entries.reduce((s, [, w]) => s + w, 0);
    const [letter] = entries.find(([, w]) => (r -= w) < 0) ?? entries[entries.length - 1];
    hand.push(letter);
    delete pool[letter];
    if (HARD.has(letter)) for (const h of HARD) delete pool[h];
  }
  return hand.sort();
}

/** I secondi scelti da chi crea la stanza, o null se fuori dai limiti. */
export function writeTime(value) {
  const s = Number(value);
  return Number.isInteger(s) && s >= RULES.minWrite && s <= RULES.maxWrite ? s * 1000 : null;
}

/** Quante risposte passano: almeno un giocatore deve poter restare fuori. */
export const placesFor = (players, wanted = RULES.places) => Math.min(wanted, Math.max(1, players - 1));

/**
 * chill: si arriva in fondo al tempo, poi si vota ogni risposta.
 * race: il turno si chiude alle prime risposte arrivate, che si possono contestare.
 */
export const MODES = ['chill', 'race'];

/**
 * I round speciali.
 * double: due risposte a testa. swap: chi passa può cambiare una carta. complete: frase con un buco.
 * gift: chi passa regala una carta. telepathy: passa chi scrive la stessa cosa di un altro.
 * allin: chi rischia scarta due carte o ne pesca una. reverse: conta la fine della parola.
 * guess: chi passa senza farsi scoprire scarta un'altra carta.
 */
export const SPECIALS = ['double', 'swap', 'complete', 'gift', 'telepathy', 'allin', 'reverse', 'guess'];

/** Cambia quando stanze salvate o pagine vecchie non sono più compatibili con le regole nuove. */
export const VERSION = 13;

const fresh = () => ({
  topic: '', vibe: '', deadline: 0, entries: [], votes: {}, guesses: {}, contest: null, places: 0, from: 0, closeAt: 0, base: 0,
  special: '', next: '',
});
const decks = () => ({ bag: [], deck: [], gapDeck: [], teleDeck: [], vibeDeck: [] });

export class Game {
  constructor({ code, topics, gaps = [], tele = [], vibes = [], writeMs = RULES.writeMs, mode = 'chill', wanted = RULES.places, adult = false, stakes = false, every = RULES.specialEvery, idea = () => '', rng = Math.random, state = null }) {
    this.rng = rng;
    Object.assign(this, { topics, gaps, tele, vibes, idea });
    this.s = state ?? {
      code, writeMs, turnMs: writeMs, mode, wanted, adult, stakes, every, phase: 'lobby', round: 0,
      players: [], seat: 0, total: 0, version: VERSION, pot: 0, bank: 0, ante: 0, ideas: [], ...fresh(), ...decks(),
    };
    this.s.every ??= RULES.specialEvery; // stanze salvate prima che si potesse scegliere
    if (this.s.version !== VERSION) { // stanza salvata da una versione precedente del gioco
      const { phase, players, writeMs: ms = RULES.writeMs, mode: m = 'chill', wanted: w = RULES.places, adult: a = false, stakes: k = false, pot = 0 } = this.s;
      Object.assign(this.s, fresh(), decks(), {
        version: VERSION, total: 0, stakes: k, pot, bank: pot, base: pot, ideas: [], writeMs: ms, turnMs: ms, mode: m, wanted: w, adult: a, phase: phase === 'lobby' ? 'lobby' : 'deal',
      });
      for (const p of players) Object.assign(p, blank());
    }
    this.dirty = true;
  }

  get on() { return this.s.players.filter((p) => p.on); }
  player(id) { return this.s.players.find((p) => p.id === id); }

  // ---- entrare e uscire -------------------------------------------------

  /** `secret` riconosce chi ricarica la pagina; il nome chi rientra da un'altra scheda. */
  join(secret, rawName, now, host = false) {
    const name = clean(rawName, RULES.maxName);
    if (!name) return { error: 'name' };
    const twin = this.s.players.find((p) => key(p.name) === key(name));
    let p = this.s.players.find((q) => q.secret === secret);
    if (!p && twin) {
      if (twin.on) return { error: 'taken' };
      p = twin;
      p.secret = secret;
    }
    if (!p) {
      if (this.s.players.length >= RULES.maxPlayers) return { error: 'full' };
      p = { id: 'p' + ++this.s.seat, secret, name, host, cards: [], entry: STAKES.entry, bought: 0, purse: 0, had: 0, ...blank() };
      if (!['lobby', 'end'].includes(this.s.phase)) {
        p.cards = dealEven(1, this.rng, this.s.total).hands[0];
        if (this.s.stakes) this.#payIn(p);
      }
      this.s.players.push(p);
    }
    p.on = true;
    p.seen = now;
    this.dirty = true;
    return { id: p.id };
  }

  seen(id, now) {
    const p = this.player(id);
    if (!p) return;
    p.seen = now;
    if (!p.on) { p.on = true; this.dirty = true; }
  }

  leave(id) {
    const p = this.player(id);
    if (!p || p.host) return;
    if (this.s.phase === 'lobby') this.s.players = this.s.players.filter((q) => q !== p);
    else p.on = false;
    this.dirty = true;
  }

  // ---- mosse ------------------------------------------------------------

  start() {
    if (!['lobby', 'end'].includes(this.s.phase) || this.on.length < RULES.minPlayers) return false;
    this.s.players = this.on;
    const even = dealEven(this.s.players.length, this.rng);
    this.s.players.forEach((p, i) => Object.assign(p, blank(), { cards: even.hands[i] }));
    Object.assign(this.s, fresh(), { phase: 'deal', round: 0, next: this.#upcoming(1), total: even.total, pot: 0, bank: 0, ante: this.#ante(), ideas: [] });
    if (this.s.stakes) for (const p of this.s.players) this.#payIn(p);
    return (this.dirty = true);
  }

  // ---- scommesse --------------------------------------------------------

  /** Quanto mette ognuno nel palio: uguale per tutti, in base alla quota più bassa. */
  #ante() { return this.on.length ? coins(Math.min(...this.on.map((p) => p.entry)) * STAKES.ante) : 0; }

  #payIn(p) {
    p.entry = Math.max(p.entry, this.s.ante);
    p.bought = p.entry;
    p.purse = p.had = p.entry - this.s.ante;
    this.s.pot += this.s.ante;
    this.s.bank += this.s.ante;
    this.s.base = this.s.pot;
  }

  /** Con quanto si entra: si sceglie nella stanza, o a fine partita per la prossima. */
  enter(id, cents) {
    const p = this.player(id);
    if (!p || !this.s.stakes || !['lobby', 'end'].includes(this.s.phase) || !Number.isFinite(cents)) return false;
    p.entry = Math.min(STAKES.maxEntry, Math.max(STAKES.minEntry, coins(cents)));
    return (this.dirty = true);
  }

  /** Quanto punto sul mio prossimo turno. */
  stake(id, cents) {
    const p = this.player(id);
    if (!p || !this.s.stakes || p.ready || !['deal', 'result'].includes(this.s.phase) || !Number.isFinite(cents)) return false;
    p.nextStake = Math.min(p.purse, Math.max(0, Math.round(cents)));
    return (this.dirty = true);
  }

  /** I prezzi seguono il palio che c'era all'inizio della fase, così non cambiano mentre si compra. */
  price(what) { return this.s.stakes ? coins(this.s.base * (what === 'renew' ? STAKES.renew : STAKES.aid)) : 0; }

  /** Quello che si paga va nel palio. */
  buy(id, what, now) {
    const p = this.player(id);
    const { phase, special, stakes } = this.s;
    if (!p?.on || !stakes) return false;
    const cost = this.price(what);
    if (what === 'renew') {
      if (!['deal', 'result'].includes(phase) || p.ready || this.#owes(p) || this.#finished() || cost > p.purse) return false;
      p.renewed = p.cards = draw(p.cards.length, this.rng, [...p.cards, ...(p.offer ?? [])]);
      p.spent += cost; // una contestazione può ancora riportare indietro il turno, e allora si rimborsa
    } else {
      if (!AIDS.includes(what) || p.aids[what] || cost > p.purse - p.stake) return false;
      if (phase !== 'write' || this.#answered(p) || now > this.s.deadline + p.bonus) return false;
      if (special === 'telepathy' && what !== 'time') return false;
      const hand = minus(p.cards, p.answers.map((a) => a.letter));
      if (what === 'idea') {
        const text = this.idea(this.s.topic, hand, this.rule, [...this.s.ideas, ...this.#answers().map((a) => a.text)], this.rng);
        if (!text) return false;
        this.s.ideas.push(text);
        p.aids.idea = mask(text, this.rule); // la risposta intera non esce da questo telefono
      } else p.aids[what] = true;
      if (what === 'time') p.bonus = Math.ceil((this.s.turnMs * STAKES.time) / 1000) * 1000;
      p.had -= cost;
      this.s.bank += cost;
    }
    p.purse -= cost;
    this.s.pot += cost;
    p.nextStake = Math.min(p.nextStake, p.purse);
    return (this.dirty = true);
  }

  /** Chi passa prende dal palio quanto ha puntato, o la sua parte se non basta. Chi non passa ce lo mette. */
  #wagers() {
    if (!this.s.stakes) return;
    const { players } = this.s;
    const sum = (ps) => ps.reduce((n, p) => n + p.stake, 0);
    const due = sum(players.filter((p) => p.passed));
    const pot = this.s.bank + sum(players.filter((p) => !p.passed));
    let left = this.s.bank;
    for (const p of players) {
      p.gain = !p.stake ? 0 : !p.passed ? -p.stake : due > pot ? Math.floor((p.stake * pot) / due) : p.stake;
      left -= p.gain;
      p.purse = p.had + p.gain;
      p.nextStake = 0;
      p.refund = p.spent; // si arriva qui dopo un acquisto solo con una contestazione
      p.spent = 0;
      p.renewed = null;
    }
    this.s.pot = this.s.base = left;
  }

  /** Chi ha finito le carte prende tutto il palio. */
  #end() {
    const winners = this.s.players.filter((p) => !p.cards.length);
    if (this.s.stakes && winners.length) {
      const each = Math.floor(this.s.pot / winners.length);
      winners.forEach((p, i) => {
        p.prize = each + (i ? 0 : this.s.pot - each * winners.length);
        p.purse += p.prize;
      });
      this.s.pot = 0;
    }
    this.#go('end');
  }

  ready(id) {
    const p = this.player(id);
    if (!p || !['deal', 'result'].includes(this.s.phase) || p.ready || this.#owes(p)) return;
    p.ready = true;
    this.dirty = true;
  }

  /** L'host va avanti anche se manca qualcuno. */
  force(now) {
    if (this.s.phase === 'vote') this.#closeVote();
    else if (this.s.phase === 'guess') this.#closeGuess();
    else if (['deal', 'result'].includes(this.s.phase)) this.#proceed(now);
  }

  /** Cosa conta della parola in questo turno: vedi checkWord. */
  get rule() { return { reverse: 'end', telepathy: 'free' }[this.s.special] ?? 'start'; }

  /**
   * `ms` è il tempo misurato sul telefono di chi risponde, da quando ha visto l'argomento:
   * così una rete lenta non fa perdere il posto. `at` è il posto della risposta fra le mie: se lì
   * ce n'è già una la sostituisce, e conta il tempo nuovo.
   */
  word(id, text, now, ms = NaN, at = NaN) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'write') return false;
    const old = p.answers[at];
    if (!old && this.#answered(p)) return false;
    if (now > this.s.deadline + (this.#answered(p) ? 0 : p.bonus) + RULES.graceMs) return false;
    const c = checkPlay(text, minus(p.cards, p.answers.filter((a) => a !== old).map((a) => a.letter)), this.rule, p.aids.jolly);
    if (!c.ok || old?.text === c.word) return false;
    const before = this.#answers().filter((a) => a !== old);
    if (this.s.special !== 'telepathy' && before.some((a) => same(a.text, c.word))) {
      p.refused = { word: c.word, n: (p.refused?.n ?? 0) + 1 };
      return !(this.dirty = true);
    }
    const arrived = now - this.s.from;
    const took = Math.max(0, arrived - RULES.lagMs, Math.min(arrived, Number.isFinite(ms) ? ms : arrived));
    p.answers[old ? at : p.answers.length] = { text: c.word, letter: c.letter, jolly: !!c.jolly, ms: Math.min(took, this.s.turnMs + p.bonus), nth: before.length };
    // A tempo si chiude ai primi posti; per la telepatia invece bisogna aspettare tutti.
    if (this.s.mode === 'race' && this.s.special !== 'telepathy' && before.length + 1 >= this.s.places) {
      this.s.closeAt ||= now + RULES.settleMs;
    }
    return (this.dirty = true);
  }

  #answers() { return this.s.players.flatMap((p) => p.answers); }
  #limit(p) { return Math.min(this.s.special === 'double' ? 2 : 1, p.cards.length); }
  #answered(p) { return p.answers.length >= this.#limit(p); }

  /** A tempo: chi non è convinto di una risposta passata la mette ai voti. */
  contest(id, entryId) {
    const e = this.s.entries.find((x) => x.id === entryId);
    if (this.s.mode !== 'race' || this.s.special === 'telepathy') return false;
    if (this.s.phase !== 'result' || !this.player(id)?.on) return false;
    if (!e?.win || e.contested || e.by === id) return false;
    this.s.contest = { entry: e.id, by: id };
    this.s.votes = { [id]: { [e.id]: false } };
    this.s.closeAt = 0;
    this.#go('vote');
    return true;
  }

  /** Un sì o un no per ogni risposta altrui. Si può cambiare finché non hanno votato tutti. */
  vote(id, entryId, yes) {
    const e = this.s.phase === 'vote' && this.#ballot().find((x) => x.id === entryId);
    if (!e || !this.player(id) || !this.#mayVote(id, e)) return false;
    (this.s.votes[id] ??= {})[e.id] = !!yes;
    return (this.dirty = true);
  }

  /** Cosa si sta votando: tutte le risposte, o solo quella contestata. */
  #ballot() {
    const { entries, contest } = this.s;
    return contest ? entries.filter((e) => e.id === contest.entry) : entries;
  }

  #voted(id) {
    return this.#ballot().every((e) => !this.#mayVote(id, e) || e.id in (this.s.votes[id] ?? {}));
  }

  /** La propria risposta non si vota. In due, però, una contestazione vale solo se l'autore ammette. */
  #mayVote(id, e) { return e.by !== id || (!!this.s.contest && this.on.length <= 2); }

  /** «Chi l'ha detto?»: chi pensi che abbia scritto una risposta passata. */
  guess(id, entryId, who) {
    const e = this.s.phase === 'guess' && this.#asked().find((x) => x.id === entryId);
    if (!e || !this.player(id) || e.by === id || who === id || !this.player(who)?.answers.length) return false;
    (this.s.guesses[id] ??= {})[e.id] = who;
    return (this.dirty = true);
  }

  #asked() { return this.s.entries.filter((e) => e.asked); }
  #guessed(id) {
    return this.#asked().every((e) => e.by === id || e.id in (this.s.guesses[id] ?? {}));
  }

  /** «Tutto o niente!»: si decide prima di vedere l'argomento. */
  bet(id, on) {
    const p = this.player(id);
    if (!p || p.ready || this.s.next !== 'allin' || !['deal', 'result'].includes(this.s.phase)) return false;
    p.nextBet = !!on;
    return (this.dirty = true);
  }

  /** «Swap!»: chi è passato cambia una carta rimasta con una delle lettere offerte. */
  swap(id, out, into) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'result' || p.swap) return false;
    if (!p.offer?.includes(into) || !p.cards.includes(out)) return false;
    p.swap = { out, into };
    p.cards = exchange(p.cards, p.swap);
    return (this.dirty = true);
  }

  /** «Regalo avvelenato!»: chi è passato dà una sua carta a un altro. L'ultima non si regala. */
  gift(id, card, toId) {
    const p = this.player(id);
    const to = this.player(toId);
    if (!p?.mayGift || p.gift || this.s.phase !== 'result' || !to?.cards.length || to === p) return false;
    if (!this.#giftable(p).includes(card)) return false;
    p.gift = { card, to: toId };
    this.#deliver(p);
    return (this.dirty = true);
  }

  #received(p) { return this.s.players.filter((q) => q.gift?.to === p.id); }
  /** Non si rigira un regalo appena ricevuto. */
  #giftable(p) { return minus(p.cards, this.#received(p).map((q) => q.gift.card)); }
  #deliver(p) {
    const to = this.player(p.gift.to);
    p.cards = minus(p.cards, [p.gift.card]);
    to.cards = [...to.cards, p.gift.card].sort();
  }

  /** La carta in più da scartare, quando un round speciale la concede. */
  drop(id, letter) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'result' || !this.#owes(p) || !p.cards.includes(letter)) return false;
    p.picked = letter;
    p.cards = minus(p.cards, [letter]);
    return (this.dirty = true);
  }

  #owes(p) { return this.s.phase === 'result' && p.extra && !p.picked && !this.#finished(); }

  // ---- orologio ---------------------------------------------------------

  tick(now, timeout = 9_000) {
    for (const p of [...this.s.players]) {
      if (p.on && !p.host && now - p.seen > timeout) this.leave(p.id);
    }
    const { phase, deadline } = this.s;
    const on = this.on;
    if (phase === 'deal' || phase === 'result') {
      if (on.length && on.every((p) => p.ready)) this.#proceed(now);
    } else if (phase === 'count') {
      if (now >= deadline) {
        this.s.from = now;
        this.#go('write', now + this.s.turnMs);
      }
    } else if (phase === 'write') {
      const full = this.s.mode === 'race'
        && ((this.s.closeAt && now >= this.s.closeAt) || on.every((p) => this.#answered(p)));
      const bonus = Math.max(0, ...on.filter((p) => !this.#answered(p)).map((p) => p.bonus)); // si aspetta chi ha comprato tempo
      if (full || now >= deadline + bonus + RULES.graceMs) this.#closeWrite();
    } else if (phase === 'vote') {
      if (this.#settled(now, on.every((p) => this.#voted(p.id)))) this.#closeVote();
    } else if (phase === 'guess') {
      if (this.#settled(now, on.every((p) => this.#guessed(p.id)))) this.#closeGuess();
    }
  }

  /** Hanno finito tutti, e da un attimo: così l'ultimo tocco si può ancora correggere. */
  #settled(now, all) {
    if (!all) this.s.closeAt = 0;
    else this.s.closeAt ||= now + RULES.settleMs;
    return !!this.s.closeAt && now >= this.s.closeAt;
  }

  /** A tempo si vince solo adesso: fino a qui una risposta si può ancora contestare. */
  #proceed(now) {
    if (this.s.phase === 'result' && this.#finished()) return this.#end();
    // Chi è andato via senza scegliere scarta la lettera più rara.
    for (const p of this.s.players.filter((q) => this.#owes(q))) {
      this.drop(p.id, [...p.cards].sort((a, b) => LETTERS[a] - LETTERS[b])[0]);
    }
    this.#count(now);
  }

  #finished() { return this.s.players.some((p) => !p.cards.length); }

  #go(phase, deadline = 0) {
    this.s.phase = phase;
    this.s.deadline = deadline;
    this.dirty = true;
  }

  #count(now) {
    const { next, writeMs, pot } = this.s;
    const round = this.s.round + 1;
    Object.assign(this.s, fresh(), {
      round, bank: pot, base: pot,
      special: next,
      next: this.#upcoming(round + 1),
      topic: next === 'complete' ? this.#drawFrom('gapDeck', this.gaps)
        : next === 'telepathy' ? this.#drawFrom('teleDeck', this.tele)
        : this.#drawFrom('deck', this.topics),
      vibe: next === 'telepathy' || !this.vibes.length ? ''
        : (this.s.lastVibe = this.#drawFrom('vibeDeck', this.vibes, this.s.lastVibe)),
      turnMs: next === 'double' ? Math.ceil((writeMs * RULES.doubleTime) / 1000) * 1000 : writeMs,
      places: placesFor(this.on.length, this.s.wanted),
    });
    for (const p of this.s.players) Object.assign(p, blank(), {
      bet: next === 'allin' && p.nextBet, had: p.purse, stake: p.on ? Math.min(p.nextStake, p.purse) : 0,
    });
    if (next === 'double') { // il doppio dei posti, ma una risposta può sempre restare fuori
      const total = this.on.reduce((n, p) => n + this.#limit(p), 0);
      this.s.places = Math.min(this.s.places * 2, Math.max(1, total - 1));
    }
    this.#go('count', now + RULES.countMs);
  }

  /** `last` è l'ultimo uscito: a mazzo finito non deve ripartire da quello. */
  #drawFrom(name, list, last) {
    this.s[name] = (this.s[name] ?? []).filter((i) => i < list.length); // l'elenco può essersi accorciato
    if (!this.s[name].length) {
      this.s[name] = shuffle(list.keys(), this.rng);
      if (list[this.s[name].at(-1)] === last) this.s[name].reverse();
    }
    return list[this.s[name].pop()];
  }

  /** Il round speciale del turno `round`, se gli tocca. Con 0 non ce ne sono, con 1 lo sono tutti. */
  #upcoming(round) { return this.s.every && round % this.s.every === 0 ? this.#drawSpecial() : ''; }

  /** Escono tutti prima di ripetersi, e mai due volte di fila lo stesso. */
  #drawSpecial() {
    if (!this.s.bag.length) {
      // In due si sa già chi ha scritto cosa.
      const missing = { complete: !this.gaps.length, telepathy: !this.tele.length, guess: this.on.length < 3 };
      this.s.bag = shuffle(SPECIALS.filter((x) => !missing[x]), this.rng);
      if (this.s.bag.at(-1) === this.s.last) this.s.bag.reverse();
    }
    return (this.s.last = this.s.bag.pop());
  }

  #closeWrite() {
    const { mode, special } = this.s;
    for (const p of this.s.players) p.hand = p.cards;
    const wrote = this.s.players.flatMap((p) => p.answers.map((a) => ({ ...a, by: p.id })));
    // Per il voto le risposte si mescolano: non si deve capire di chi sono.
    this.s.entries = (mode === 'chill' ? shuffle(wrote, this.rng) : wrote)
      .map((a, i) => ({ id: 'r' + i, ...a, valid: mode === 'race' }));
    if (special === 'telepathy') {
      this.#match();
      this.#settle();
    } else if (mode === 'chill' && wrote.length) this.#go('vote');
    else {
      this.#order();
      this.#afterPass();
    }
  }

  #closeVote() {
    const { contest, votes } = this.s;
    for (const e of this.#ballot()) {
      const v = Object.values(votes).map((x) => x[e.id]);
      e.yes = v.filter((x) => x === true).length;
      e.no = v.filter((x) => x === false).length;
      // Nel voto normale serve la maggioranza per passare, in una contestazione per annullare.
      e.valid = contest ? !(e.no > e.yes && e.no >= RULES.contestMin) : e.yes > e.no;
      e.contested = !!contest;
    }
    this.s.contest = null;
    this.#order();
    if (contest) this.#settle();
    else this.#afterPass();
  }

  /** In chill contano i voti, a parità i punti della lettera e poi il tempo; a tempo conta solo il tempo. */
  #order() {
    const { entries, places, mode, special } = this.s;
    const faster = (a, b) => a.ms - b.ms || a.nth - b.nth;
    if (mode === 'race') entries.sort(faster);
    else entries.sort((a, b) => b.valid - a.valid || b.yes - a.yes || a.no - b.no || worth(b, special) - worth(a, special) || faster(a, b));
    let free = places;
    for (const e of entries) e.win = e.valid && free-- > 0;
  }

  /** Telepatia: passano tutte le risposte che ha scritto anche qualcun altro. */
  #match() {
    const { entries } = this.s;
    for (const e of entries) {
      e.mates = entries.filter((x) => x !== e && bare(x.text) === bare(e.text)).map((x) => x.by);
      e.win = e.valid = e.mates.length > 0;
    }
    entries.sort((a, b) => b.mates.length - a.mates.length || bare(a.text).localeCompare(bare(b.text)) || a.ms - b.ms);
  }

  #afterPass() {
    const passed = this.s.entries.filter((e) => e.win);
    if (this.s.special !== 'guess' || !passed.length) return this.#settle();
    for (const e of passed) e.asked = true;
    this.s.closeAt = 0;
    this.#go('guess');
  }

  #closeGuess() {
    for (const e of this.#asked()) {
      const all = Object.values(this.s.guesses).map((g) => g[e.id]).filter(Boolean);
      e.found = all.filter((who) => who === e.by).length;
      e.hidden = all.length > 0 && !e.found;
    }
    this.#settle();
  }

  /**
   * Le carte di tutti dopo questo turno, sempre ricalcolate da quelle che avevano all'inizio:
   * così una contestazione annulla anche scambi, regali e scarti in più.
   */
  #settle() {
    const { entries, players, special, mode } = this.s;
    for (const p of players) {
      p.ready = false;
      p.hand ??= p.cards;
      const won = entries.filter((e) => e.by === p.id && e.win);
      p.passed = won.length > 0;
      p.cards = minus(p.hand, won.map((e) => e.letter));
      p.extra = p.passed && (special === 'telepathy' || (special === 'allin' && p.bet)
        || (special === 'guess' && won.some((e) => e.hidden)));
      if (special === 'allin' && p.bet && !p.passed) {
        p.drawn ??= draw(1, this.rng, p.hand)[0];
        p.cards = [...p.cards, p.drawn].sort();
      }
      if (p.extra && p.cards.length < 2) { // non c'è niente da scegliere
        p.picked = p.cards[0] ?? null;
        p.cards = [];
      } else if (p.extra && p.picked) p.cards = minus(p.cards, [p.picked]);
      else p.picked = null;
    }
    this.#wagers();
    const over = this.#finished();
    for (const p of players) {
      const may = p.passed && !over;
      p.offer = special === 'swap' && may ? p.offer ?? draw(RULES.offers, this.rng, p.hand) : null;
      p.swap = p.offer ? p.swap : null;
      if (p.swap) p.cards = exchange(p.cards, p.swap);
      p.mayGift = special === 'gift' && may && p.cards.length > 1;
      p.gift = p.mayGift ? p.gift : null;
    }
    for (const p of players) if (p.gift) this.#deliver(p);
    if (mode === 'chill' && over) this.#end();
    else this.#go('result');
  }

  // ---- cosa vede ciascuno -----------------------------------------------

  view(id, now) {
    const s = this.s;
    const me = this.player(id);
    const name = (pid) => this.player(pid)?.name ?? '';
    return {
      code: s.code, phase: s.phase, round: s.round, version: VERSION, total: s.total,
      writeMs: s.writeMs, turnMs: s.turnMs, special: s.special, next: s.next, rule: this.rule,
      topic: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.topic,
      vibe: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.vibe,
      left: Math.max(0, s.deadline + (me && !this.#answered(me) ? me.bonus : 0) - now),
      stakes: s.stakes, pot: s.pot, ante: s.phase === 'lobby' ? this.#ante() : s.ante,
      prices: s.stakes && { renew: this.price('renew'), aid: this.price('aid') },
      longer: s.phase === 'write' ? s.players.filter((p) => p.bonus && !this.#answered(p) && p.id !== id).map((p) => p.name) : [],
      every: s.every, mode: s.mode, adult: s.adult, wanted: s.wanted, places: s.places,
      free: Math.max(0, s.places - this.#answers().length),
      contest: s.contest && { by: name(s.contest.by), author: name(this.#ballot()[0].by), opened: s.contest.by === id },
      players: s.players.map((p) => ({
        id: p.id, name: p.name, host: p.host, on: p.on, cards: p.cards.length,
        done: s.phase === 'write' ? this.#answered(p) : s.phase === 'vote' ? this.#voted(p.id)
          : s.phase === 'guess' ? this.#guessed(p.id) : p.ready,
        ...(s.stakes && { entry: p.entry, bought: p.bought, purse: p.purse, gain: p.gain, prize: p.prize }),
      })),
      suspects: s.phase === 'guess'
        ? s.players.filter((p) => p.answers.length && p.id !== id).map((p) => ({ id: p.id, name: p.name })) : [],
      me: me && {
        id, name: me.name, host: me.host, cards: me.cards, ready: me.ready,
        answers: me.answers, limit: this.#limit(me), refused: me.refused,
        votes: s.votes[id] ?? {}, guesses: s.guesses[id] ?? {},
        offer: me.offer, swap: me.swap,
        giftable: me.mayGift && !me.gift ? this.#giftable(me) : null,
        gift: me.gift && { card: me.gift.card, to: name(me.gift.to) },
        received: this.#received(me).map((q) => ({ card: q.gift.card, from: q.name })),
        owes: !!this.#owes(me), picked: me.picked, bet: me.bet, nextBet: me.nextBet, drawn: me.passed ? null : me.drawn,
        ...(s.stakes && { entry: me.entry, bought: me.bought, purse: me.purse, stake: me.stake, nextStake: me.nextStake,
          gain: me.gain, prize: me.prize, refund: me.refund, renewed: me.renewed }),
        aids: me.aids, bonus: me.bonus,
      },
      entries: s.phase === 'vote' ? this.#ballot().map((e) => ({ id: e.id, text: e.text, mine: e.by === id, open: this.#mayVote(id, e) }))
        : s.phase === 'guess' ? this.#asked().map((e) => ({ id: e.id, text: e.text, mine: e.by === id }))
        : s.entries.map(({ by, mates, ...e }) => ({
          ...e, by: name(by), mine: by === id, bet: !!this.player(by)?.bet, ...(mates && { mates: mates.map(name) }),
        })),
    };
  }
}

const blank = () => ({
  ready: false, answers: [], refused: null, passed: false,
  offer: null, swap: null, mayGift: false, gift: null, extra: false, picked: null, bet: false, nextBet: false, drawn: null,
  stake: 0, nextStake: 0, gain: 0, prize: 0, spent: 0, refund: 0, renewed: null, aids: {}, bonus: 0,
});
const exchange = (cards, { out, into }) => [...minus(cards, [out]), into].sort();
