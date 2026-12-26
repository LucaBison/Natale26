import { RULES, STAKES, checkPlay, clean, minus, placesFor, points, worth, writeTime } from './engine.js';
import { GuestSession, HostSession, forgetRoom, savedRoom } from './net.js';
import { qrcode } from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const screens = ['home', 'lobby', 'table', 'play', 'vote', 'guess'];

let session = null;
let view = null;
let step = ''; // turno + fase: cambia solo quando cambia la scena
let endsAt = 0;
let tapped = -1; // turno per cui ho già toccato "Ci sono"
let outbox = []; // risposte di questo turno, da rimandare se la rete cade in quel momento
let handKey = '';
let trade = {}; // scelte in corso: scambio, regalo, scarto
let tradeKind = '';
let hunches = {}; // risposta -> chi penso l'abbia scritta
let refusals = 0;
let chosen = null; // puntata o quota appena scelta, finché chi ospita non risponde
let timeUp = -1; // turno in cui il tempo è scaduto
let editing = false; // sto cambiando una risposta già inviata
let denied = ''; // l'ultima modifica rifiutata, perché l'ha già scritta un altro
let picks = {}; // risposta -> sì o no
let topicAt = 0; // quando ho visto l'argomento
let confirmedAt = 0;
let lock = null;

// ---------------------------------------------------------------- utilità

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null));
  return el;
}
const list = (names) =>
  names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' e ' + names.at(-1);
/** Gli importi viaggiano in centesimi. */
const euro = (cents) => `${(Math.abs(cents) / 100).toFixed(2).replace('.', ',')}\u00a0€`;
const signed = (cents) => (cents < 0 ? '−' : '+') + euro(cents);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function show(id) {
  if (!$(id).hidden) return;
  for (const s of screens) $(s).hidden = s !== id;
  $(id).scrollTop = 0;
}

/** I punti servono solo a pari voti, quindi solo in chill. */
const scored = () => view.mode !== 'race';

/** Una carta: il numero lo disegna il CSS, così il testo resta la sola lettera. */
function card(tag, letter, props, special) {
  const el = h(tag, { textContent: letter, ...props });
  if (scored()) el.dataset.points = points(letter, special);
  return el;
}

function cards(letters, mark = () => '', special = '') {
  const all = [...letters];
  const out = all.map((l) => card('div', l, { className: `card ${mark(l)}` }, special));
  while (out.length < RULES.cards) out.push(h('div', { className: 'card gone', ariaHidden: 'true' }));
  return out;
}

/** Con regali e pescate si possono avere più di cinque carte: si stringono. */
function fillHand(el, letters, mark, special) {
  el.style.setProperty('--n', Math.max(RULES.cards, letters.length));
  el.classList.toggle('many', letters.length > RULES.cards);
  el.replaceChildren(...cards(letters, mark, special));
}

/** Dice sì una volta sola per ogni lettera della lista: con i doppioni serve. */
function once(letters) {
  const left = [...letters];
  return (l) => left.includes(l) && !!left.splice(left.indexOf(l), 1);
}

const remember = {
  get name() { try { return localStorage.getItem('scartalettere-nome') ?? ''; } catch { return ''; } },
  set name(v) { try { localStorage.setItem('scartalettere-nome', v); } catch { /* privata */ } },
  // Serve a rientrare da soli se la pagina si ricarica.
  get seat() { try { return JSON.parse(sessionStorage.getItem('posto')); } catch { return null; } },
  set seat(v) { try { v ? sessionStorage.setItem('posto', JSON.stringify(v)) : sessionStorage.removeItem('posto'); } catch { /* privata */ } },
};

async function keepAwake() {
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session && lock?.released !== false) keepAwake();
});

// La tastiera copre metà schermo: la scena di scrittura usa solo la parte visibile.
const vv = window.visualViewport;
function fit() {
  document.documentElement.style.setProperty('--vh', `${vv.height}px`);
  document.documentElement.style.setProperty('--top', `${vv.offsetTop}px`);
  keepKeys();
}

// Mentre si gioca la tastiera resta aperta. Una pagina non può impedire di chiuderla, ma può riaprirla subito.
let low = Infinity; // l'altezza con la tastiera aperta
let wide = 0;
const playing = () => !$('play').hidden && !document.hidden && ['count', 'write'].includes(view?.phase) && timeUp !== view.round;
const openKeys = () => { if (playing()) $('word').focus({ preventScroll: true }); };
function keepKeys() {
  if (!playing() || vv.width !== wide) { low = vv.height; wide = vv.width; return; }
  if (vv.height > low + 100) { openKeys(); setTimeout(openKeys, 300); }
  low = Math.min(low, vv.height);
}
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit(); }
addEventListener('resize', () => sizeTopic());

/** Lo spazio sopra il campo è fisso: è il testo che prende la misura più grande che ci sta. */
function sizeTopic() {
  if ($('play').hidden) return;
  const topic = $('topic');
  const room = $('play-top').clientHeight - ($('special').offsetHeight ? $('special').offsetHeight + 6 : 0);
  let size = $('play').dataset.step === 'count' ? room / .8 : Math.min(44, Math.max(26, innerWidth * .08));
  do topic.style.setProperty('--fs', `${size}px`);
  while ((topic.offsetHeight > room || topic.scrollWidth > topic.clientWidth) && (size -= 1) >= 14);
}

// ----------------------------------------------------------------- inizio

const FAIL = {
  room: 'Non trovo questa stanza. Controlla il codice, o chiedi a chi l’ha creata se è ancora aperta.',
  taken: 'In questa stanza c’è già qualcuno con questo nome. Scegline un altro.',
  full: `La stanza è piena: ci stanno ${RULES.maxPlayers} giocatori.`,
  name: 'Scrivi il tuo nome.',
  code: 'Il codice della stanza ha quattro cifre.',
  time: `Scegli un tempo da ${RULES.minWrite} a ${RULES.maxWrite} secondi.`,
  places: `Scegli quante risposte passano, da 1 a ${RULES.maxPlaces}.`,
  often: `Scegli ogni quanti turni arriva un round speciale, da 0 a ${RULES.maxEvery}.`,
  closed: 'Chi ha creato la stanza l’ha chiusa.',
  version: 'Il gioco è stato aggiornato. Ricaricate la pagina su tutti i telefoni e create una stanza nuova.',
  network: 'Non riesco a collegarmi alla stanza. Controlla la connessione e riprova.',
};
const STATUS = {
  server: 'Non riesco ad aprire la stanza, riprovo. Controlla la connessione.',
  lost: 'Connessione persa, riprovo.',
};

function fail(why) {
  $('home-error').textContent = FAIL[why] ?? FAIL.network;
  $('home-error').hidden = false;
}

function status(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
}

function home(why) {
  session = view = null;
  step = '';
  remember.seat = null;
  lock?.release?.().catch(() => {});
  status('');
  busy(false);
  const code = location.hash.slice(1);
  if (/^\d{4}$/.test(code)) { // aperto da un link o da un QR
    $('code').value = code;
    setMode('join');
  } else setMode(mode());
  $('name').value ||= remember.name;
  $('home-error').hidden = true;
  if (why) fail(why);
  show('home');
}

const mode = () => $('enter').elements.mode.value;

function setMode(m) {
  $('enter').elements.mode.value = m;
  $('create-fields').hidden = m !== 'create';
  $('join-fields').hidden = m !== 'join';
  $('go').textContent = m === 'join' ? 'Entra nella stanza' : 'Crea una stanza';
  const saved = savedRoom();
  $('resume').hidden = !saved || m !== 'create';
  if (saved) $('resume').textContent = `Riprendi la stanza ${saved.code}`;
}
for (const r of $('enter').elements.mode) {
  r.addEventListener('change', () => { $('home-error').hidden = true; setMode(mode()); });
}

/** Le modalità di gioco: chill, race o stakes. Con le scommesse si sceglie anche come si passa il turno. */
const style = () => $('enter').elements.style.value;
const judge = () => (style() === 'stakes' ? $('enter').elements.judge.value : style());
function setStyle() {
  $('places-field').hidden = judge() !== 'race';
  $('judge-field').hidden = style() !== 'stakes';
  $('style-note').textContent = style() === 'stakes'
    ? 'Entri con la quota che vuoi e a ogni turno punti su te stesso. Chi finisce le carte vince il palio. Il gioco tiene solo i conti.'
    : style() === 'race'
    ? 'Il turno si blocca alle prime risposte. Se una non ti convince, la contesti e si vota.'
    : 'Si arriva in fondo al tempo, poi si vota ogni risposta. Passano le 3 più votate.';
}
for (const r of [...$('enter').elements.style, ...$('enter').elements.judge]) r.addEventListener('change', setStyle);
for (const r of $('enter').elements.topics) r.addEventListener('change', () => { $('topics-note').hidden = !$('topics-18').checked; });
setStyle();

function busy(on, button, label) {
  for (const b of $('enter').querySelectorAll('button, input')) b.disabled = on;
  if (on) button.textContent = label;
}

/** Il codice resta nell'indirizzo: se si ricarica la pagina si ritrova. */
const setHash = (code) =>
  history.replaceState(null, '', location.pathname + location.search + (code ? `#${code}` : ''));

const callbacks = {
  onView: render,
  onStatus: (s) => status(STATUS[s] ?? ''),
  onFail: (why) => { session?.close(); home(why); },
};

function host(name, { rules, saved } = {}) {
  session = new HostSession({ name, rules, saved, ...callbacks });
  keepAwake();
}
function join(code, name) {
  session = new GuestSession({ code, name, ...callbacks });
  keepAwake();
}

$('enter').addEventListener('submit', (e) => {
  e.preventDefault();
  if (session) return;
  $('home-error').hidden = true;
  const go = mode();
  const name = clean($('name').value, RULES.maxName);
  const code = $('code').value.trim();
  if (!name) { fail('name'); $('name').focus(); return; }
  remember.name = name;
  if (go === 'join') {
    if (!/^\d{4}$/.test(code)) { fail('code'); $('code').focus(); return; }
    setHash(code);
    busy(true, $('go'), 'Entro…');
    join(code, name);
  } else {
    const writeMs = writeTime($('time').value);
    if (!writeMs) { fail('time'); $('time').focus(); return; }
    const wanted = Number($('places').value);
    if (judge() === 'race' && !(Number.isInteger(wanted) && wanted >= 1 && wanted <= RULES.maxPlaces)) { fail('places'); $('places').focus(); return; }
    const every = Number($('often').value);
    if ($('often').value === '' || !(Number.isInteger(every) && every >= 0 && every <= RULES.maxEvery)) { fail('often'); $('often').focus(); return; }
    setHash('');
    busy(true, $('go'), 'Apro la stanza…');
    host(name, { rules: { writeMs, mode: judge(), stakes: style() === 'stakes', wanted, every, adult: $('topics-18').checked } });
  }
});
for (const b of document.querySelectorAll('[data-step-by]')) {
  b.addEventListener('click', () => {
    const field = $(b.dataset.for);
    const next = Number(field.value === '' ? field.defaultValue : field.value) + Number(b.dataset.stepBy);
    $('home-error').hidden = true;
    field.value = Math.min(field.max, Math.max(field.min, next));
    field.dispatchEvent(new Event('input'));
  });
}
const often = (n) => (n === 0 ? 'Nessun round speciale.' : n === 1 ? 'Ogni turno è un round speciale.' : `Un round speciale ogni ${n} turni.`);
function setOften() {
  const { value, max } = $('often');
  $('often-note').textContent = value === '' || !Number.isInteger(+value) || +value < 0 || +value > +max ? '' : often(+value);
}
$('often').addEventListener('input', setOften);
setOften();
$('resume').addEventListener('click', () => {
  const saved = savedRoom();
  if (!saved) return home();
  busy(true, $('resume'), 'Riapro la stanza…');
  host(remember.name, { saved });
});
addEventListener('hashchange', () => { if (!session) home(); });

for (const b of document.querySelectorAll('.leave')) {
  b.addEventListener('click', () => {
    if (session?.isHost && !confirm('Se esci, la stanza si chiude per tutti. Vuoi uscire?')) return;
    session?.leave();
    setHash('');
    $('code').value = '';
    home();
  });
}

// ------------------------------------------------------------------ scene

function render(v, back = false) {
  const first = !view;
  view = v;
  endsAt = performance.now() + v.left;
  const now = `${v.round}/${v.phase}`;
  const fresh = first || now !== step;
  step = now;
  if (fresh) chosen = null;
  $('play').classList.toggle('staked', !!v.stakes);
  if (v.phase === 'lobby' || v.phase === 'deal') timeUp = -1; // partita nuova, i turni ripartono da uno
  if (first) remember.seat = { code: v.code, name: v.me.name, host: session.isHost };

  if (back) {
    if (chosen != null && !fresh) session.act(['lobby', 'end'].includes(v.phase) ? 'enter' : 'stake', chosen);
    if (tapped === v.round && !v.me.ready) session.act('ready');
    if (v.phase === 'write' && !fresh) for (const a of pending()) session.act('word', a);
    if (v.phase === 'guess' && !fresh) for (const [id, who] of Object.entries(hunches)) session.act('guess', { id, who });
    if (v.phase === 'vote' && !fresh) for (const [id, yes] of Object.entries(picks)) session.act('vote', { id, yes });
  }
  if (v.phase === 'lobby') lobby(fresh);
  else if (v.phase === 'deal' || v.phase === 'result') {
    if ((v.me.ready || tapped === v.round) && !lastCall()) waiting(); else table(fresh);
  } else if (v.phase === 'count' || v.phase === 'write') write(fresh);
  else if (v.phase === 'vote') vote(fresh);
  else if (v.phase === 'guess') guessing(fresh);
  else table(fresh);
  if (!['deal', 'result'].includes(v.phase)) tapped = -1;
}

function lobby(fresh) {
  const { code, players, me } = view;
  if (fresh) {
    const url = `${location.origin}${location.pathname}#${code}`;
    $('room-code').textContent = code;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    $('share').onclick = () => share(url);
  }
  const missing = RULES.minPlayers - players.length;
  $('lobby-count').textContent = count(players.length, 'giocatore', 'giocatori');
  const time = `${view.writeMs / 1000} secondi per rispondere`;
  const places = placesFor(players.length, view.wanted);
  const bets = view.stakes ? ' con scommesse' : '';
  $('lobby-time').textContent = view.mode === 'race'
    ? `Modalità a tempo${bets}: ${places === 1 ? 'passa solo la prima risposta' : `passano le prime ${places} risposte`}, ${time}.`
    : `Modalità chill${bets}: ${time}, poi si vota.`;
  $('lobby-time').textContent += ` ${often(view.every ?? RULES.specialEvery)}`;
  if (view.adult) $('lobby-time').textContent += ' Argomenti 18+, solo per adulti.';
  $('lobby-players').replaceChildren(
    ...players.map((p) => h('li', { textContent: p.name + (view.stakes ? ` ${euro(p.id === me.id ? chosen ?? p.entry : p.entry)}` : ''), className: p.id === me.id ? 'me' : '' })),
  );
  $('entry-box').hidden = !view.stakes;
  if (view.stakes) {
    const mine = dial('entry', 'enter', me.entry, STAKES.minEntry, STAKES.maxEntry, entryStep, lobby);
    $('entry-note').textContent = `${euro(view.ante)} nel palio, ${euro(Math.max(0, mine - view.ante))} per giocare.`;
  }
  $('start').hidden = !me.host;
  $('start').disabled = missing > 0;
  $('lobby-wait').textContent = missing > 0
    ? `Per iniziare ${missing === 1 ? 'manca 1 giocatore' : `mancano ${missing} giocatori`}.`
    : me.host ? '' : `${players.find((p) => p.host).name} sta per dare le carte.`;
  show('lobby');
}

// ------------------------------------------------------------- scommesse

const stakeStep = (max) => () => (max <= 300 ? 10 : max <= 1000 ? 50 : 100);
const entryStep = (v) => (v < 500 ? 50 : v < 1000 ? 100 : 500);

/** I tasti − e + con l'importo in mezzo. Restituisce la cifra mostrata. */
function dial(id, kind, value, min, max, stepAt, redraw) {
  const now = Math.min(max, Math.max(min, chosen ?? value));
  $(id).textContent = euro(now);
  for (const b of $(`${id}-box`).querySelectorAll('button')) {
    const dir = Number(b.dataset.dir);
    b.disabled = dir < 0 ? now <= min : now >= max;
    b.onclick = () => {
      const by = stepAt(dir < 0 ? now - 1 : now);
      chosen = Math.min(max, Math.max(min, (dir < 0 ? Math.ceil(now / by) - 1 : Math.floor(now / by) + 1) * by));
      session.act(kind, chosen);
      redraw(false);
    };
  }
  return now;
}

/** Sul tavolo: la puntata per il prossimo turno, le lettere da cambiare e, alla fine, la prossima quota. */
function wagers(over, closing, ready) {
  const { me, phase, pot, prices, stakes } = view;
  const open = !!stakes && !closing && !ready;
  $('stake-box').hidden = !open;
  $('pot-rules').hidden = !open || phase !== 'deal';
  $('renew-box').hidden = !open || over || me.owes;
  if (!open) return 0;
  if (over) {
    dial('stake', 'enter', me.entry, STAKES.minEntry, STAKES.maxEntry, entryStep, table);
    $('stake-note').textContent = 'La tua prossima quota';
    return 0;
  }
  $('pot-title').textContent = `Il palio parte da ${euro(pot)}`;
  const n = me.cards.length;
  $('renew').textContent = `Cambia ${n === 1 ? 'lettera' : 'lettere'}: ${euro(prices.renew)}`;
  $('renew').disabled = prices.renew > me.purse;
  $('renew-note').textContent = prices.renew > me.purse ? 'Non hai abbastanza soldi.' : '';
  const stake = dial('stake', 'stake', me.nextStake, 0, me.purse, stakeStep(me.purse), table);
  $('stake-note').replaceChildren(`Palio ${euro(pot)}`, h('br'), me.purse ? `Hai ${euro(me.purse)}` : 'Hai finito i soldi');
  return stake;
}
$('renew').addEventListener('click', () => session.act('buy', 'renew'));

const AID = {
  idea: ['Idea', 'Un indizio su una possibile risposta'],
  time: ['Tempo', 'Metà tempo in più'],
  jolly: ['Jolly', 'Puoi scrivere qualsiasi parola'],
};
/** Gli aiuti sotto il campo. */
function aids() {
  const { me, stakes, prices, special, phase } = view;
  $('aids').hidden = !stakes;
  if (!stakes) return;
  const spare = me.purse - me.stake;
  $('aids').replaceChildren(...Object.entries(AID).map(([id, [name, label]]) => {
    const got = me.aids[id];
    const off = special === 'telepathy' && id !== 'time';
    const b = h('button', { type: 'button', textContent: got ? 'Attivo' : `${name} ${euro(prices.aid)}` });
    b.disabled = phase !== 'write' || off || timeUp === view.round || got || prices.aid > spare;
    b.setAttribute('aria-label', got ? `${name}: ${b.textContent}` : `${label}, costa ${euro(prices.aid)}`);
    b.addEventListener('click', () => session.act('buy', id));
    return b;
  }));
}

const tally = (e) => `${e.yes} sì, ${e.no} no`; // spazi che non vanno a capo
const letters = (es) => list(es.map((e) => `la ${e.letter}`));
const secs = (e) => `${(e.ms / 1000).toFixed(1).replace('.', ',')} s`;

/** L'ultima risposta passata, se ha gli stessi voti di `e`: allora hanno deciso i punti o il tempo. */
function outrun(e, top) {
  const last = top.at(-1);
  return view.mode !== 'race' && !e.win && e.valid && last?.yes === e.yes && last.no === e.no ? last : null;
}

function row(e, top) {
  const { special, phase, mode: style } = view;
  const race = style === 'race';
  const tele = special === 'telepathy';
  const rival = !tele && outrun(e, top);
  const value = (x) => worth(x, special);
  const letter = [` la ${e.letter}`, scored() && !e.jolly ? h('sub', { textContent: value(e) }) : null, e.jolly ? ' con il jolly' : null];
  const fate = tele ? [e.win ? ' scarta una carta' : ' tiene le sue carte']
    : e.bet ? (e.win ? [' rischia e scarta due carte'] : [' rischiava: riprende', ...letter, ' e pesca una carta'])
    : [e.win ? ' scarta' : ' riprende', ...letter];
  const why = e.contested ? (e.valid ? `. Contestata ma valida: ${tally(e)}` : `. Non vale: ${tally(e)}`)
    : rival && value(rival) > value(e)
      ? `. Pari voti con ${rival.by}, ma la ${rival.letter} vale ${value(rival)} e ${e.jolly ? 'il jolly' : `la ${e.letter}`} ${value(e)}`
    : rival ? `. Pari voti e punti con ${rival.by}, ma più tempo`
    : e.win && e.hidden ? '. Nessuno ha indovinato: via un’altra carta'
    : e.win && e.found ? `. ${e.found === 1 ? 'Ha indovinato una persona' : `Hanno indovinato in ${e.found}`}`
    : race && !tele && !e.win ? '. Posti finiti' : '';
  const verdict = tele ? (e.win ? `Come ${list(e.mates)}` : 'Nessun altro') : race ? secs(e) : tally(e);
  const li = h('li', { className: e.win ? 'win' : e.valid || tele ? 'near' : 'lost' },
    h('span', { className: 'w', textContent: e.text }),
    h('span', { className: 'v', textContent: verdict }),
    h('span', { className: 'by' }, e.by, ...fate, why));
  if (tele) return li;
  if (!race) li.append(h('span', { className: 't', textContent: secs(e) }));
  else if (phase === 'result' && e.win && !e.mine && !e.contested) {
    const b = h('button', { type: 'button', className: 'contest', textContent: 'Contesta' });
    b.setAttribute('aria-label', `Contesta ${e.text}, di ${e.by}`);
    b.addEventListener('click', () => session.act('contest', e.id));
    li.append(b);
  }
  return li;
}

async function share(url) {
  const text = `Giochiamo a Send it. Stanza ${view.code}:`;
  try {
    if (navigator.share) return await navigator.share({ title: 'Send it', text, url });
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Link copiato';
    setTimeout(() => { $('share').textContent = 'Manda il link'; }, 2_000);
  } catch (e) {
    if (e.name !== 'AbortError') prompt('Copia il link della stanza:', url);
  }
}
$('start').addEventListener('click', () => session.act('start'));

/** Titolo e spiegazione di com'è andato il turno per me. */
function outcome() {
  const { phase, me, entries, players, special, mode: style } = view;
  const own = entries.filter((e) => e.mine);
  const won = own.filter((e) => e.win);
  const lost = own.filter((e) => !e.win);
  const mine = lost[0] ?? own[0]; // con due risposte si spiega quella non passata
  const top = entries.filter((e) => e.win);
  const race = style === 'race';

  if (phase === 'end') {
    const winners = players.filter((p) => !p.cards);
    const champion = winners.some((p) => p.id === me.id);
    return [
      champion && winners.length === 1 ? 'Hai vinto!'
        : winners.length === 1 ? `Vince ${winners[0].name}` : `Vincono ${list(winners.map((p) => p.name))}`,
      (champion ? `Carte finite in ${count(view.round, 'turno', 'turni')}.`
        : `A te ${me.cards.length === 1 ? 'è rimasta 1 carta' : `sono rimaste ${me.cards.length} carte`}.`)
      + (view.stakes ? ` ${jackpot(winners, me)}` : ''),
    ];
  }
  if (phase === 'deal') {
    return ['Le tue cinque lettere', 'Quando siete tutti pronti esce l’argomento. Rispondi con una parola o una frase breve che inizia con una di queste.'
      + (scored() ? ` Il numero dice quanto è difficile la lettera: a pari voti passa quella che vale di più.${view.total ? ` Partite tutti con ${view.total} punti.` : ''}` : '')];
  }

  const left = !me.cards.length ? 'Se nessuno contesta, hai vinto.'
    : me.cards.length === 1 ? 'Ti resta una sola carta.' : `Ti restano ${me.cards.length} carte.`;
  let title;
  let sub;
  if (!mine) {
    title = 'Tieni tutte le carte';
    sub = race && special !== 'telepathy' && top.length ? `${top.length === 1 ? 'Il posto è finito' : 'I posti sono finiti'} in ${secs(top.at(-1))}.`
      : me.refused ? `«${me.refused.word}» c’era già.`
      : entries.length ? 'Non hai inviato una risposta in tempo.' : 'Nessuno ha inviato una risposta in tempo.';
  } else if (special === 'telepathy') {
    title = mine.win ? `Telepatia con ${list(mine.mates)}!` : 'Nessuna telepatia';
    sub = !mine.win ? 'Nessuno ha scritto la tua stessa risposta.'
      : me.owes ? 'Scegli quale carta scartare.' : me.picked ? `Hai scartato la ${me.picked}. ${left}` : left;
  } else if (mine.win) {
    title = me.cards.length ? `Hai scartato ${letters(won)}` : 'Hai finito le carte!';
    sub = left;
  } else {
    const rival = outrun(mine, top);
    const value = (x) => worth(x, special);
    title = won.length ? `Hai scartato ${letters(won)}, ${letters(lost)} no`
      : lost.length > 1 ? `${letters(lost).replace('la', 'La')} tornano da te` : `La ${mine.letter} torna da te`;
    sub = race && !mine.valid ? (view.players.filter((p) => p.on).length < 3 ? 'Siete d’accordo: la risposta non vale.' : `Per gli altri la tua risposta non vale: ${tally(mine)}.`)
      : race ? `Tu ${secs(mine)}, ma l’ultimo posto è andato a ${top.at(-1).by} in ${secs(top.at(-1))}.`
      : rival && value(rival) > value(mine)
        ? `Stessi voti di ${rival.by}, ma la sua ${rival.letter} vale ${value(rival)} e ${mine.jolly ? 'il jolly' : `la tua ${mine.letter}`} ${value(mine)}.`
      : rival ? `Stessi voti e stessi punti di ${rival.by}, ma più tempo: tu ${secs(mine)}, ${rival.by} ${secs(rival)}.`
      : mine.valid ? `Valida, ma fuori dalle prime ${top.length}: ${tally(mine)}.`
      : mine.yes + mine.no ? `Non ha la maggioranza: ${tally(mine)}.` : 'Nessuno ha votato la tua risposta.';
  }

  const more = [];
  if (me.stake) {
    more.push(me.gain < 0 ? `La puntata di ${euro(me.stake)} va nel palio.`
      : me.gain < me.stake ? `Vinci ${euro(me.gain)}: nel palio non c’era di più.` : `Vinci ${euro(me.gain)} dal palio.`);
  }
  if (me.refund) more.push(`La contestazione annulla il cambio di lettere: ti tornano ${euro(me.refund)}.`);
  const extra = me.owes ? 'scegli un’altra carta da scartare.' : me.picked ? `via anche la ${me.picked}.` : '';
  const asked = won.find((e) => e.asked);
  if (me.bet && won.length && extra) more.push(`Hai rischiato: ${extra}`);
  if (me.bet && me.drawn) more.push(`Hai rischiato: peschi la ${me.drawn}.`);
  if (asked?.hidden && extra) more.push(`Nessuno ti ha scoperto: ${extra}`);
  if (asked?.found) more.push(asked.found === 1 ? 'Ti ha scoperto una persona.' : `Ti hanno scoperto in ${asked.found}.`);
  if (me.swap) more.push(`Hai cambiato la ${me.swap.out} con la ${me.swap.into}.`);
  if (me.gift) more.push(`Hai regalato la ${me.gift.card} a ${me.gift.to}.`);
  more.push(...gifts());
  const almost = players.filter((p) => !p.cards && p.id !== me.id).map((p) => p.name);
  if (lastCall() && almost.length && me.cards.length) {
    more.push(`Se nessuno contesta, ${almost.length > 1 ? 'vincono' : 'vince'} ${list(almost)}.`);
  }
  return [title, [sub, ...more].join(' ')];
}
/** Come sono finiti i soldi, a partita chiusa. */
function jackpot(winners, me) {
  const all = winners.reduce((n, p) => n + p.prize, 0);
  const net = me.purse - me.bought;
  const won = winners.some((p) => p.id === me.id);
  return `${won ? `Prendi ${winners.length > 1 ? `la tua parte del palio, ${euro(me.prize)}` : `il palio: ${euro(all)}`}`
    : `Il palio di ${euro(all)} va a ${list(winners.map((p) => p.name))}`}. ${net ? `In tutto ${net > 0 ? 'vinci' : 'perdi'} ${euro(net)}.` : 'Tu finisci in pari.'}`;
}
const gifts = () => view.me.received.map((g) => `${g.from} ti ha regalato la ${g.card}.`);

function table(fresh) {
  const { phase, me, entries, players, topic } = view;
  const over = phase === 'end';
  const top = entries.filter((e) => e.win);
  $('table').classList.toggle('ended', over);
  const [title, sub] = outcome();
  $('table-title').textContent = title;
  $('table-sub').textContent = sub;

  const key = `${step} ${me.cards}`;
  if (fresh || key !== handKey) {
    handKey = key;
    $('table-hand').hidden = over && !me.cards.length;
    const back = once(me.renewed ? [] : entries.filter((e) => e.mine && !e.win).map((e) => e.letter));
    const got = once([...(me.renewed ?? []), me.swap?.into, me.drawn, ...me.received.map((g) => g.card)].filter(Boolean));
    fillHand($('table-hand'), me.cards, (l) => (phase === 'deal' && !me.renewed ? '' : got(l) ? 'new' : back(l) ? 'back' : ''), view.next);
  }
  if (fresh) {
    $('table-words').hidden = !entries.length;
    $('table-topic').textContent = topic;
    $('words').replaceChildren(...entries.map((e) => row(e, top)));
  }
  $('standings').replaceChildren(...[...players].sort((a, b) => a.cards - b.cards).map((p) =>
    h('li', { className: p.on ? '' : 'off' },
      h('span', {}, p.name + (p.on ? '' : ' (non collegato)'), money(p, over)),
      h('span', { className: 'pips', role: 'img', ariaLabel: count(p.cards, 'carta', 'carte') },
        ...Array.from({ length: Math.max(RULES.cards, p.cards) }, (_, i) => h('i', { className: i < p.cards ? '' : 'no' }))))));

  $('standings-title').textContent = view.stakes ? 'Carte e soldi' : 'Carte rimaste';

  choiceBox(fresh);
  announce();
  const closing = lastCall();
  const ready = me.ready || tapped === view.round;
  const stake = wagers(over, closing, ready && !over);
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  const enough = players.filter((p) => p.on).length >= RULES.minPlayers;
  $('ready').hidden = over && !me.host;
  $('ready').textContent = over ? 'Gioca ancora'
    : !closing ? (stake ? `Ci sono, punto ${euro(stake)}` : view.stakes && me.purse ? 'Ci sono, senza puntare' : 'Ci sono')
    : !ready ? 'Conferma il risultato' : me.host ? 'Chiudi senza aspettare' : 'Confermato';
  $('ready').disabled = over ? !enough : me.owes || (closing && ready && !me.host);
  $('table-wait').textContent = over
    ? me.host ? (enough ? '' : `Servono almeno ${RULES.minPlayers} giocatori collegati.`) : `Per un’altra partita, aspetta ${players.find((p) => p.host).name}.`
    : me.owes ? 'Prima scegli la carta da scartare.'
    : closing && ready ? (missing.length ? `Aspettiamo ${list(missing)}.` : '')
    : missing.length === 0 ? 'Gli altri aspettano te.' : '';
  show('table');
  if (fresh) $('table-title').focus({ preventScroll: true });
}

$('ready').addEventListener('click', () => {
  if (view.phase === 'end') return session.act('start');
  if (lastCall()) {
    const again = tapped === view.round; // l'host chiude senza aspettare
    if (again && performance.now() - confirmedAt < 1_500) return; // doppio tocco
    tapped = view.round;
    confirmedAt = performance.now();
    return session.act(again && view.me.host ? 'force' : 'ready');
  }
  tapped = view.round;
  waiting();
  // Il focus deve partire da questo tocco, o su iPhone la tastiera non si apre.
  $('word').value = '';
  $('word').focus({ preventScroll: true });
  session.act('ready');
});

/** I soldi di un giocatore: quanto ha e com'è andato il turno, o tutta la partita alla fine. */
function money(p, over) {
  if (!view.stakes) return null;
  const diff = over ? p.purse - p.bought : p.gain;
  return h('small', { textContent: `${euro(p.purse)}${diff ? ` (${signed(diff)})` : ''}` });
}

/** A tempo, quando qualcuno finisce le carte: prima di chiudere si può ancora contestare. */
function lastCall() {
  return view.phase === 'result' && view.players.some((p) => !p.cards);
}

/** Il round speciale che sta per arrivare. */
function announce() {
  const next = view.phase === 'end' ? null : SPECIAL[view.next];
  $('next').hidden = !next;
  if (!next) return;
  $('next-name').textContent = `Prossimo turno: ${next.name}`;
  $('next-text').textContent = next.text + (view.next === 'reverse' && scored() ? ' Solo in questo turno E e O valgono 1 punto.' : '');
  $('bet').hidden = view.next !== 'allin';
  $('bet-safe').setAttribute('aria-pressed', String(!view.me.nextBet));
  $('bet-risk').setAttribute('aria-pressed', String(!!view.me.nextBet));
}

for (const [id, on] of [['bet-safe', false], ['bet-risk', true]]) {
  $(id).addEventListener('click', () => session.act('bet', on));
}

/** Cosa posso scegliere adesso: uno scambio, un regalo o una carta in più da scartare. */
function choice() {
  const { me, phase, players, special } = view;
  if (phase !== 'result') return null;
  if (me.owes) {
    return {
      kind: 'drop', title: special === 'telepathy' ? 'Scegli la carta da scartare' : 'Scarta un’altra carta',
      rows: [['card', '', me.cards]], label: (t) => t.card && `Scarta la ${t.card}`,
    };
  }
  if (me.offer && !me.swap) {
    return {
      kind: 'swap', title: 'Swap! Cambia una carta',
      rows: [['out', 'Dai via', me.cards], ['into', 'Prendi', me.offer]],
      label: (t) => t.out && t.into && `Cambia la ${t.out} con la ${t.into}`,
    };
  }
  if (me.giftable?.length) {
    const others = players.filter((p) => p.id !== me.id && p.cards);
    return {
      kind: 'gift', title: 'Regala una carta',
      rows: [['card', 'Quale carta?', me.giftable], ['to', 'A chi?', others]],
      label: (t) => t.card && t.to && `Regala la ${t.card} a ${others.find((p) => p.id === t.to)?.name}`,
    };
  }
  return null;
}

function choiceBox(fresh) {
  const c = choice();
  $('choice').hidden = !c;
  if (fresh || c?.kind !== tradeKind) trade = {};
  tradeKind = c?.kind ?? '';
  if (!c) return;
  $('choice-title').textContent = c.title;
  $('choice-rows').replaceChildren(...c.rows.flatMap(([side, title, options]) => {
    const people = typeof options[0] === 'object';
    const box = h('div', { className: people ? 'chips' : 'hand' });
    box.append(...(people ? options : [...new Set(options)].map((l) => ({ id: l, name: l }))).map((o) => {
      const b = people ? h('button', { type: 'button', className: 'chip', textContent: o.name })
        : card('button', o.name, { type: 'button', className: 'card' });
      b.setAttribute('aria-pressed', String(trade[side] === o.id));
      b.addEventListener('click', () => { trade[side] = o.id; choiceBox(false); });
      return b;
    }));
    return title ? [h('p', { textContent: title }), box] : [box];
  }));
  const label = c.label(trade);
  $('choice-go').disabled = !label;
  $('choice-go').textContent = label || (c.kind === 'gift' ? 'Scegli carta e persona' : c.kind === 'swap' ? 'Scegli le due lettere' : 'Scegli una lettera');
}
$('choice-go').addEventListener('click', () => session.act(tradeKind, trade));

function waiting() {
  const { players, me } = view;
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  $('play').dataset.step = 'wait';
  $('topic').textContent = !missing.length ? 'Si parte'
    : missing.length > 3 ? `Mancano ${missing.length} giocatori` : `Aspettiamo ${list(missing)}`;
  $('seconds').textContent = '';
  const next = SPECIAL[view.next];
  const stake = view.stakes ? chosen ?? me.nextStake : 0;
  $('special').textContent = [next?.name, stake ? `Puntata: ${euro(stake)}` : ''].filter(Boolean).join(' ');
  const risk = view.next === 'allin' && (me.nextBet ? 'Rischi: due carte via, o una in più.' : 'Giochi sul sicuro.');
  $('hint').textContent = gifts().join(' ') || risk || next?.short || 'Si parte quando ci siete tutti.';
  const got = once(me.received.map((g) => g.card));
  fillHand($('play-hand'), me.cards, (l) => (got(l) ? 'new' : ''), view.next);
  $('force').hidden = !me.host || !missing.length;
  $('fill').style.transform = '';
  delete $('play').dataset.edit;
  aids();
  show('play');
  sizeTopic();
}
$('force').addEventListener('click', () => {
  $('word').focus({ preventScroll: true });
  session.act('force');
});

// ---------------------------------------------------------- round speciali

const SPECIAL = {
  double: {
    name: 'Vale doppio!',
    text: 'Hai il 50% di tempo in più e puoi dare due risposte, con due lettere diverse. Scarti una carta per ogni risposta che passa.',
    short: 'Più tempo e due risposte.',
  },
  swap: {
    name: 'Swap!',
    text: 'Se la tua risposta passa, scarti la carta e puoi cambiarne un’altra. Ti proponiamo tre lettere nuove, tu ne scegli una.',
    short: 'Chi scarta può cambiare una carta.',
  },
  complete: {
    name: 'Completa!',
    text: 'Al posto dell’argomento esce una frase con un buco. Scrivi solo quello che manca, iniziando con una delle tue lettere.',
    short: 'Riempi il buco nella frase.',
  },
  gift: {
    name: 'Regalo avvelenato!',
    text: 'Se la tua risposta passa, ti liberi di due carte: una la scarti, l’altra la dai a un giocatore a tua scelta. Se te ne resta una sola, non puoi regalarla.',
    short: 'Chi scarta può regalare una carta.',
  },
  telepathy: {
    name: 'Telepatia!',
    text: 'Le tue lettere non contano: scrivi la risposta che secondo te daranno anche gli altri. Se almeno un altro scrive la stessa, scegli una carta e la scarti.',
    short: 'Scrivi la stessa risposta degli altri.',
  },
  allin: {
    name: 'Tutto o niente!',
    text: 'Scegli adesso, prima di vedere l’argomento. Se rischi e la tua risposta passa, scarti due carte invece di una. Se non passa, ne peschi una in più.',
    short: 'Rischi? Due carte via, o una in più.',
  },
  reverse: {
    name: 'Al contrario!',
    text: 'La tua lettera deve stare in fondo alla parola, non all’inizio: ultima o penultima. Per esempio, con la T va bene «gatto».',
    short: 'La tua lettera: ultima o penultima.',
  },
  guess: {
    name: 'Chi l’ha detto?',
    text: 'Prima dei risultati si indovina chi ha scritto le risposte che passano. Se una è tua e nessuno fa il tuo nome, scarti un’altra carta.',
    short: 'Non farti riconoscere dagli altri.',
  },
};

/** Le risposte già date, comprese quelle che l'host non ha ancora confermato. */
function given() {
  const all = [...view.me.answers];
  for (const o of outbox) all[o.at] = o;
  return all;
}
/** Inviate da qui, ma chi ospita non le ha ancora confermate. */
const pending = () => outbox.filter((o) => view.me.answers[o.at]?.text !== o.text);
const done = () => given().length >= view.me.limit;
/** Il posto della risposta che sto scrivendo: la prossima, o l'ultima se le ho già date tutte. */
const slot = () => (done() ? given().length - 1 : given().length);
const spare = () => minus(view.me.cards, given().filter((_, i) => i !== slot()).map((a) => a.letter));

function write(fresh) {
  const { phase, topic, me, players, special } = view;
  const label = SPECIAL[special]?.name ?? '';
  const n = me.refused?.n ?? 0;
  if (fresh) { outbox = []; editing = false; denied = ''; }
  else if (n > refusals) { // era già stata data: si riprova
    const full = done();
    outbox = outbox.filter((o) => o.text !== me.refused.word);
    editing = false;
    if (done()) denied = me.refused.word; // resta quella di prima
    else if (full) $('word').value = '';
    $('word').focus({ preventScroll: true });
  }
  refusals = n;
  $('force').hidden = true;
  $('special').textContent = [me.bet ? `${label} Rischi` : label, me.stake ? `Puntata: ${euro(me.stake)}` : ''].filter(Boolean).join(' ');
  aids();
  if (fresh) {
    $('word').value = '';
    fillHand($('play-hand'), me.cards, undefined, special);
    if (phase === 'write') {
      if (early) freshKeys();
      topicAt = performance.now() - Math.max(0, view.turnMs - view.left);
      $('topic').textContent = topic;
      if (!done()) navigator.vibrate?.(60);
    }
    show('play');
    if (!done()) $('word').focus({ preventScroll: true });
  }
  $('play').dataset.step = phase === 'count' ? 'count' : done() ? 'sent' : 'write';
  $('send').textContent = done() ? 'Cambia' : 'Invia';
  if (!editing) delete $('play').dataset.edit;
  if (phase === 'count') $('topic').textContent = String(Math.max(1, Math.ceil(view.left / 1000)));
  sizeTopic();
  if (phase === 'count') $('hint').textContent = SPECIAL[special]?.short ?? '';
  else if (done() && !editing) {
    const all = given();
    $('word').value = all.at(-1).text;
    lift('');
    const what = all.length > 1 ? 'Inviate tutte e due' : `Inviata in ${secs(all[0])}`;
    $('hint').textContent = denied ? `«${denied}» c’è già. Resta «${all.at(-1).text}».` : pending().length ? 'Invio in corso…' : `${what}. ${view.mode === 'race' && special !== 'telepathy' ? freePlaces() : view.longer.length ? `${list(view.longer)} ha${view.longer.length > 1 ? 'nno' : ''} comprato tempo.` : timeUp === view.round ? '' : `Puoi ancora cambiar${all.length > 1 ? 'e la seconda' : 'la'}.`}`;
  } else typing();
}

/** Alza le carte già giocate e quella che si sta per giocare. */
function lift(letter) {
  const used = once(given().filter((_, i) => !editing || i !== slot()).map((a) => a.letter));
  const typed = once([letter]);
  for (const c of $('play-hand').children) {
    const up = !!c.textContent && (used(c.textContent) || typed(c.textContent));
    c.classList.toggle('up', up);
    c.classList.toggle('dim', (!!letter || (done() && !editing)) && !up && !c.classList.contains('gone'));
  }
}

function typing() {
  if (!view || view.phase !== 'write' || (done() && !editing)) return;
  if (timeUp === view.round) { $('hint').textContent = 'Tempo scaduto.'; return; }
  const { me, special, mode: style } = view;
  const c = checkPlay($('word').value, spare(), view.rule, me.aids.jolly);
  const first = given()[0];
  const sent = editing ? given()[slot()].text : '';
  const changed = editing && c.ok && c.word !== sent;
  if (changed) $('play').dataset.edit = '1';
  else delete $('play').dataset.edit;
  lift(c.why === 'letter' ? '' : c.letter);
  const mine = spare().join(', ').replace(/, ([A-Z])$/, ' o $1');
  $('hint').textContent = c.why === 'letter' && view.rule === 'end' ? `Finisce con ${c.letters.join('')}: serve ${mine} tra le ultime due.`
    : c.why === 'letter' ? (me.cards.includes(c.letter) ? `La ${c.letter} l’hai già usata.` : `Non hai la ${c.letter}.`) + ` Inizia con ${mine}.`
    : changed ? 'Premi Cambia: conta il tempo nuovo.'
    : editing ? `Per ora vale «${sent}».`
    : c.why === 'empty' && me.refused ? `«${me.refused.word}» c’è già. Cambia risposta.`
    : c.why === 'empty' && me.aids.idea ? `Indizio: ${me.aids.idea}`
    : c.why === 'empty' && me.aids.jolly ? 'Jolly: scrivi la parola che vuoi.'
    : c.why === 'empty' && first ? `Inviata «${first.text}» in ${secs(first)}. Puoi darne un’altra.`
    : c.why === 'empty' ? ({
      complete: 'Riempi il buco con una delle tue lettere.',
      reverse: 'Una tua lettera deve essere tra le ultime due.',
      telepathy: 'Ogni parola va bene: pensa agli altri.',
    }[special] ?? 'Inizia con una delle tue lettere.')
    : c.jolly ? `Vale con il jolly: giochi la ${c.letter}.`
    : style === 'race' && special !== 'telepathy' ? freePlaces() : '';
}

function freePlaces() {
  const n = view.free;
  return n === 0 ? 'Posti finiti.' : n === 1 ? 'Resta 1 posto.' : `Restano ${n} posti.`;
}
$('word').addEventListener('input', () => {
  if (view?.phase !== 'write') { early = true; return; } // il campo si svuota quando esce l'argomento
  if (done()) {
    if (timeUp === view.round) $('word').value = given().at(-1).text;
    else { editing = true; denied = ''; }
  }
  typing();
});

function submit() {
  if (view?.phase !== 'write' || (done() && !editing) || timeUp === view.round) return;
  const c = checkPlay($('word').value, spare(), view.rule, view.me.aids.jolly);
  if (!c.ok) return typing();
  const at = slot();
  if (editing && c.word === given()[at].text) { editing = false; return write(false); }
  const answer = { at, text: c.word, letter: c.letter, ms: Math.min(view.turnMs + view.me.bonus, Math.round(performance.now() - topicAt)) };
  outbox = [...outbox.filter((o) => o.at !== at), answer];
  editing = false;
  $('word').value = '';
  session.act('word', answer);
  if (view.phase !== 'write') return;
  write(false);
  if (!done()) freshKeys();
}
$('write').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
// Si invia appena il dito tocca il tasto: un tocco un po' mosso non diventa un clic e la parola non partirebbe.
$('send').addEventListener('pointerdown', submit);
// Alcune tastiere, al posto di Invio, scrivono un a capo.
$('word').addEventListener('beforeinput', (e) => { if (e.inputType === 'insertLineBreak') { e.preventDefault(); submit(); } });

/** Su Android la tastiera può ricordarsi quello che c'era nel campo e riscriverlo: riprendendo il fuoco riparte da zero. */
let early = false; // qualcuno ha scritto prima che uscisse l'argomento
function freshKeys() {
  early = false;
  if (!/Android/i.test(navigator.userAgent) || document.activeElement !== $('word')) return;
  $('word').blur();
  $('word').focus({ preventScroll: true });
}

/** Una parola senza conferma si rimanda finché arriva; allo scadere si dice a chi ospita che da qui è tutto. */
function resend() {
  if (!session || view?.phase !== 'write') return;
  const late = pending();
  for (const a of late) session.act('word', a);
  if (view?.phase === 'write' && timeUp === view.round) session.act('over', view.round);
  if (late.length) session.check?.();
}
setInterval(resend, 700);
// Toccare altrove non toglie il fuoco al campo, e se lo perde lo riprende: la tastiera resta aperta.
for (const type of ['pointerdown', 'mousedown']) {
  $('play').addEventListener(type, (e) => { if (e.target !== $('word')) e.preventDefault(); });
}
$('play').addEventListener('click', openKeys);
$('word').addEventListener('blur', () => setTimeout(openKeys));

// ------------------------------------------------------------------ voto

const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l5.500 5.500L20 6"/></svg>';

function vote(fresh) {
  const { topic, entries, me, contest, players } = view;
  if (fresh) {
    picks = { ...me.votes };
    $('word').blur();
    $('vote-topic').textContent = topic;
    $('vote-ask').textContent = !contest ? 'Quali risposte valgono?'
      : entries[0].mine ? `${contest.by} contesta la tua risposta. ${entries[0].open ? 'Siete in due: si annulla solo se sei d’accordo.' : 'Decidono gli altri.'}`
      : contest.opened && players.filter((p) => p.on).length < 3 ? `Contesti la risposta di ${contest.author}. Si annulla solo se è d’accordo.`
      : contest.opened ? `Contesti la risposta di ${contest.author}. Decidete insieme.`
      : `${contest.by} contesta la risposta di ${contest.author}. Vale?`;
    $('ballot').replaceChildren(...entries.map((e) => {
      const li = h('li', { className: e.open ? '' : 'mine' }, h('span', { className: 'w', textContent: e.text }));
      li.dataset.id = e.id;
      if (!e.open) li.append(h('span', { className: 'note', textContent: 'la tua' }));
      else for (const [yes, icon, label] of [[false, CROSS, 'Non vale'], [true, CHECK, 'Vale']]) {
        const b = h('button', { type: 'button', className: yes ? 'yes' : 'no', innerHTML: icon });
        b.setAttribute('aria-label', `${label}: ${e.text}`);
        b.addEventListener('click', () => {
          if (view.phase !== 'vote') return;
          picks[e.id] = yes;
          session.act('vote', { id: e.id, yes });
          if (view.phase === 'vote') vote(false);
        });
        li.append(b);
      }
      return li;
    }));
  }
  for (const li of $('ballot').children) {
    const v = picks[li.dataset.id];
    li.classList.toggle('is-yes', v === true);
    li.classList.toggle('is-no', v === false);
    for (const b of li.querySelectorAll('button')) b.setAttribute('aria-pressed', String(v === b.classList.contains('yes')));
  }
  voteNote();
  show('vote');
}
function voteNote() {
  const { entries, players, me } = view;
  const todo = entries.filter((e) => e.open && !(e.id in picks)).length;
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  $('vote-note').textContent = todo ? `Ti ${todo === 1 ? 'manca 1 voto' : `mancano ${todo} voti`}.`
    : missing.length ? `Aspettiamo ${missing.length > 3 ? `${missing.length} giocatori` : list(missing)}.${entries.some((e) => e.open) ? ' Puoi ancora cambiare voto.' : ''}` : 'Hanno votato tutti.';
  $('close-vote').hidden = !me.host || todo > 0 || !missing.length;
}
$('close-vote').addEventListener('click', () => session.act('force'));

// -------------------------------------------------------- chi l'ha detto?

function guessing(fresh) {
  const { topic, entries, suspects, me, players } = view;
  if (fresh) {
    hunches = { ...me.guesses };
    $('word').blur();
    $('guess-topic').textContent = topic;
    $('guess-list').replaceChildren(...entries.map((e) => {
      const li = h('li', {}, h('span', { className: 'w', textContent: e.text }));
      li.dataset.id = e.id;
      if (e.mine) li.append(h('p', { textContent: 'È la tua. Fai finta di niente.' }));
      else li.append(h('div', { className: 'chips' }, ...suspects.map((p) => {
        const b = h('button', { type: 'button', className: 'chip', textContent: p.name });
        b.dataset.who = p.id;
        b.addEventListener('click', () => {
          if (view.phase !== 'guess') return;
          hunches[e.id] = p.id;
          session.act('guess', { id: e.id, who: p.id });
          if (view.phase === 'guess') guessing(false);
        });
        return b;
      })));
      return li;
    }));
  }
  for (const b of $('guess-list').querySelectorAll('.chip')) {
    b.setAttribute('aria-pressed', String(hunches[b.closest('li').dataset.id] === b.dataset.who));
  }
  const todo = entries.filter((e) => !e.mine && !(e.id in hunches)).length;
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  $('guess-note').textContent = todo ? `${todo === 1 ? 'Manca 1 risposta' : `Mancano ${todo} risposte`} da indovinare.`
    : missing.length ? `Aspettiamo ${missing.length > 3 ? `${missing.length} giocatori` : list(missing)}.` : 'Avete finito tutti.';
  $('close-guess').hidden = !me.host || todo > 0 || !missing.length;
  show('guess');
}
$('close-guess').addEventListener('click', () => session.act('force'));

// --------------------------------------------------------------- orologio

const still = matchMedia('(prefers-reduced-motion: reduce)');
function clock() {
  requestAnimationFrame(clock);
  if (!view) return;
  const left = Math.max(0, endsAt - performance.now());
  const s = String(Math.ceil(left / 1000));
  if (view.phase === 'count') {
    if ($('topic').textContent !== s) $('topic').textContent = s === '0' ? '1' : s;
    $('seconds').textContent = '';
    $('fill').style.transform = 'scaleY(0)';
  } else if (view.phase === 'write') {
    const total = view.turnMs + view.me.bonus;
    const part = 1 - (still.matches ? Math.ceil(left / 1000) * 1000 : left) / total;
    $('fill').style.transform = `scaleY(${Math.min(1, Math.max(0, part))})`;
    $('seconds').textContent = Math.min(total / 1000, +s);
    if (!left && timeUp !== view.round) {
      if (view.mode !== 'race' && !done()) submit(); // chi stava ancora scrivendo manda quello che c'è
      timeUp = view.round;
      editing = false; // una modifica non confermata non conta: resta la risposta inviata
      if (done()) write(false);
      else typing();
      aids();
      session.act('over', view.round);
    }
  }
}
requestAnimationFrame(clock);

// ------------------------------------------------------------ si comincia

const seat = remember.seat;
const saved = savedRoom();
home();
if (seat?.host && saved?.code === seat.code) {
  busy(true, $('resume'), 'Riapro la stanza…');
  host(seat.name, { saved });
} else if (seat && !seat.host && ['', `#${seat.code}`].includes(location.hash)) {
  $('code').value = seat.code;
  setMode('join');
  busy(true, $('go'), 'Entro…');
  join(seat.code, seat.name);
}
window.addEventListener('pagehide', () => { if (view?.phase === 'end' && session?.isHost) forgetRoom(); });
