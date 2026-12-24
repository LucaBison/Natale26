// Collegamento di riserva, per quando i telefoni non riescono a parlarsi direttamente
// (succede spesso in 4G e 5G). I messaggi passano da un server MQTT pubblico e gratuito:
// chiunque lo ascolti può leggerli, quindi ci viaggiano solo nomi e parole della partita.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const testPort = local && new URLSearchParams(location.search).get('relay');

export const BROKERS = testPort
  ? [`ws://localhost:${testPort}/mqtt`]
  : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

const ROOT = 'lucabison-natale26';
const KEEPALIVE = 30; // secondi
const utf8 = new TextEncoder();
const text = new TextDecoder();
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, '0')).join('');

/** Il minimo di MQTT 3.1.1 che serve qui: ascoltare un canale e scrivere su altri. */
class Mqtt {
  constructor(url, topic, { onReady, onMessage, onClose }) {
    this.ready = false;
    let rest = new Uint8Array();
    const ws = (this.ws = new WebSocket(url, 'mqtt'));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => this.packet(0x10, [
      ...str('MQTT'), 4, 2, 0, KEEPALIVE, ...str('sl' + randomId()),
    ]);
    ws.onmessage = ({ data }) => {
      rest = new Uint8Array([...rest, ...new Uint8Array(data)]);
      for (let p; (p = read(rest)); rest = p.rest) {
        if (p.type === 2) { // CONNACK
          if (p.body[1] !== 0) return ws.close();
          this.packet(0x82, [0, 1, ...str(topic), 0]);
        } else if (p.type === 9) { // SUBACK
          if (p.body[2] > 2) return ws.close();
          this.ready = true;
          this.beat = setInterval(() => this.packet(0xc0, []), (KEEPALIVE * 1000) / 2);
          onReady();
        } else if (p.type === 3) { // PUBLISH
          const n = (p.body[0] << 8) | p.body[1];
          let m = null;
          try { m = JSON.parse(text.decode(p.body.subarray(2 + n))); } catch { /* non è nostro */ }
          if (m) onMessage(m);
        }
      }
    };
    ws.onclose = () => {
      this.ready = false;
      clearInterval(this.beat);
      onClose();
    };
  }
  packet(head, body) {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const size = [];
    let n = body.length;
    do { size.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
    this.ws.send(new Uint8Array([head, ...size, ...body]));
  }
  send(topic, m) { this.packet(0x30, [...str(topic), ...utf8.encode(JSON.stringify(m))]); }
  close() { this.ws.close(); }
}

function str(s) {
  const b = utf8.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
}

/** Il primo pacchetto completo in `buf`, o null se deve ancora arrivare tutto. */
function read(buf) {
  let size = 0;
  for (let i = 1, f = 1; i < buf.length && i < 5; i++, f *= 128) {
    size += (buf[i] & 127) * f;
    if (buf[i] < 128) {
      const end = i + 1 + size;
      return end > buf.length ? null
        : { type: buf[0] >> 4, body: buf.subarray(i + 1, end), rest: buf.slice(end) };
    }
  }
  return null;
}

/** Si usa come una connessione di PeerJS: on, send, close, open. */
class Conn {
  constructor(send, end) { Object.assign(this, { open: false, handlers: {}, send, end }); }
  on(event, fn) { (this.handlers[event] ??= []).push(fn); }
  emit(event, v) { for (const fn of this.handlers[event] ?? []) fn(v); }
  close() {
    if (this.done) return;
    this.done = true;
    this.open = false;
    this.end();
    this.emit('close');
  }
}

const hostTopic = (code) => `${ROOT}/${code}/stanza`;
const guestTopic = (code, id) => `${ROOT}/${code}/${id}`;

/** Chi ospita ascolta su tutti i server; scrive solo a chi entra da qui. */
export function listen(code, { onConn, onReady }) {
  const links = BROKERS.map((url) => {
    const conns = new Map();
    const link = { closed: false };
    const start = () => {
      if (link.closed) return;
      link.mqtt = new Mqtt(url, hostTopic(code), {
        onReady,
        onMessage({ id, m, end }) {
          if (typeof id !== 'string' || !/^\w{10,40}$/.test(id)) return;
          const to = guestTopic(code, id);
          let conn = conns.get(id);
          if (end) return conn?.close();
          if (!conn) {
            // Un ospite di prima che la pagina si ricaricasse: deve ripresentarsi.
            if (m?.t !== 'hello') return link.mqtt.send(to, { end: 1 });
            conn = new Conn(
              (v) => link.mqtt.send(to, { m: v }),
              () => { conns.delete(id); link.mqtt.send(to, { end: 1 }); },
            );
            conn.open = true;
            conns.set(id, conn);
            onConn(conn);
          }
          conn.emit('data', m);
        },
        onClose() { if (!link.closed) link.retry = setTimeout(start, 3_000); },
      });
    };
    link.close = () => { link.closed = true; clearTimeout(link.retry); link.mqtt?.close(); };
    start();
    return link;
  });
  return { close: () => links.forEach((l) => l.close()) };
}

/** Chi si unisce passa da un server solo. */
export function dial(url, code) {
  const id = randomId();
  const to = hostTopic(code);
  let mqtt;
  const conn = new Conn(
    (m) => mqtt.send(to, { id, m }),
    () => { mqtt.send(to, { id, end: 1 }); mqtt.close(); },
  );
  mqtt = new Mqtt(url, guestTopic(code, id), {
    onReady() { conn.open = true; conn.emit('open'); },
    onMessage({ m, end }) { if (end) conn.close(); else conn.emit('data', m); },
    onClose() { conn.close(); },
  });
  return conn;
}
