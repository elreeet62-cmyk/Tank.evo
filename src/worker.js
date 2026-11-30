// Servidor: sala en tiempo real (Room) + cuentas con progreso guardado (Saves, una por usuario).
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function H(pw, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256));
}

export class Saves {
  constructor(state) { this.st = state.storage; }
  async fetch(req) {
    const { op, pw, data } = await req.json();
    let rec = await this.st.get('a');
    if (!rec) {
      if (op !== 'load') return J({ err: 'pass' });
      const salt = crypto.randomUUID();
      rec = { salt, h: await H(pw, salt), d: null };
      await this.st.put('a', rec);
      return J({ ok: 1, data: null, nuevo: 1 });
    }
    if (rec.h !== (await H(pw, rec.salt))) return J({ err: 'pass' });
    if (op === 'save') { rec.d = data; rec.t = Date.now(); await this.st.put('a', rec); return J({ ok: 1 }); }
    return J({ ok: 1, data: rec.d });
  }
}

export class Room {
  constructor(state, env) { this.s = new Map(); this.n = 0; }
  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Solo WebSocket', { status: 426 });
    if (this.s.size >= 30) return new Response('Sala llena', { status: 503 });
    const [cli, srv] = Object.values(new WebSocketPair());
    srv.accept();
    const id = ++this.n;
    this.s.set(id, srv);
    srv.send(JSON.stringify({ t: 'hi', id }));
    const bc = (o) => { const m = JSON.stringify(o); for (const [k, w] of this.s) if (k !== id) { try { w.send(m); } catch (e) {} } };
    srv.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || e.data.length > 4000) return;
      let d; try { d = JSON.parse(e.data); } catch (_) { return; }
      d.i = id; bc(d);
    });
    const bye = () => { if (this.s.delete(id)) bc({ i: id, x: 1 }); };
    srv.addEventListener('close', bye);
    srv.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: cli });
  }
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/ws') return env.ROOM.get(env.ROOM.idFromName('main')).fetch(req);
    if (u.pathname === '/api/load' || u.pathname === '/api/save') {
      if (req.method !== 'POST') return J({ err: 'metodo' }, 405);
      let b; try { b = await req.json(); } catch (_) { return J({ err: 'json' }, 400); }
      if (!/^[A-Za-z0-9_]{3,12}$/.test(b.u || '') || typeof b.pw !== 'string' || b.pw.length < 3 || b.pw.length > 40) return J({ err: 'datos' }, 400);
      const save = u.pathname === '/api/save';
      if (save && (typeof b.data !== 'string' || b.data.length > 200000)) return J({ err: 'datos' }, 400);
      return env.SAVES.get(env.SAVES.idFromName(b.u.toLowerCase())).fetch('https://s/', { method: 'POST', body: JSON.stringify({ op: save ? 'save' : 'load', pw: b.pw, data: b.data }) });
    }
    return env.ASSETS.fetch(req);
  }
};
