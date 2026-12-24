'use strict';
/**
 * The bench: the cluster and the settings page in a browser, without a car.
 *
 *   node bench/server.js            then open http://localhost:8090
 *
 * It builds the app with the kit (the build the Store runs on the car), runs the built app in the kit's stubbed
 * head unit (run.js) and stands in for cluster-render: a socket speaking its protocol (the parts this app uses),
 * with every layer, picture, uniform and animation passed on to page.html, which draws them in WebGL with the app's
 * own shaders. Anything the real service would refuse is an error in the log.
 *
 *   BENCH_PORT=8090   BENCH_NODE=path/to/node 8.16.2 (runs the app on the car's version)
 * Bench only, nothing here goes to the car.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { fork, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..'), APP = 'artura_cluster', APP_DIR = path.join(ROOT, 'apps', APP), DATA = path.join(__dirname, '.data');
const PORT = Number(process.env.BENCH_PORT) || 8090;
const SOCK = process.platform === 'win32' ? '\\\\.\\pipe\\artura-bench-' + process.pid : path.join(os.tmpdir(), 'artura-bench-' + process.pid + '.sock');
const MAX_LAYERS = 64, MAX_ASSETS = 16, PIXEL_BYTES = 16 * 1024 * 1024, MAX_MSG = 5529664;

/* ---------- to the browser ---------- */
const pages = new Set(), lines = [];
const send = (o, only) => { const s = 'data: ' + JSON.stringify(o) + '\n\n'; (only ? [only] : Array.from(pages)).forEach((r) => r.write(s)); };
function log(level, text) {
    const e = { t: 'log', level, text: new Date().toTimeString().slice(0, 8) + ' ' + text };
    lines.push(e);
    if (lines.length > 300) lines.shift();
    send(e);
    (level === 'error' ? console.error : console.log)(level === 'info' ? e.text : level.toUpperCase() + ' ' + e.text);
}

/* ---------- the stand-in for cluster-render ---------- */
const things = new Map();                                  // ref -> layer or asset
const stats = { total: 0, second: 0, bytes: 0, perSecond: 0, peak: 0, bytesPerSecond: 0, errors: 0 };
setInterval(() => {
    stats.perSecond = stats.second; stats.bytesPerSecond = stats.bytes; stats.peak = Math.max(stats.peak, stats.second);
    stats.second = 0; stats.bytes = 0;
    send({ t: 'stats', stats });
}, 1000);
const layerCount = () => Array.from(things.values()).filter((x) => x.kind === 'effect').length;
const plain = (x) => ({ ref: x.ref, kind: x.kind, z: x.z, x: x.x, y: x.y, w: x.w, h: x.h, fs: x.fs, format: x.format, uniforms: x.uniforms, anims: x.anims, binds: x.binds });

const RESERVED = /\bu_(mvp|mv|m|v|p|normal)\b/;                 // PROTOCOL.md, Shaders
const BOOT = Date.now();                                   // an open page of an older bench loads itself again
let link = null;                                           // the app's connection; POST /cut ends it, as a restart of the service would
const render = net.createServer((sock) => {
    link = sock;
    let buf = Buffer.alloc(0), hello = false;
    things.clear();
    send({ t: 'reset' });
    const reply = (o) => { const b = Buffer.from(JSON.stringify(o)), m = Buffer.alloc(5 + b.length); m.writeUInt32LE(b.length + 1, 0); m[4] = 0x4a; b.copy(m, 5); sock.write(m); };
    const refuse = (op, ref, reason) => { stats.errors++; log('error', 'cluster-render would refuse ' + op + ' ' + ref + ': ' + reason); reply({ ev: 'error', op, ref, reason }); };
    sock.on('data', (d) => {
        stats.bytes += d.length;
        buf = buf.length ? Buffer.concat([buf, d]) : d;
        let at = 0;
        while (buf.length - at >= 5) {
            const len = buf.readUInt32LE(at);
            if (len < 1 || len > MAX_MSG) { log('error', 'a message of ' + len + ' bytes'); sock.destroy(); return; }
            if (buf.length - at < 4 + len) break;
            stats.total++; stats.second++;
            const body = buf.slice(at + 5, at + 4 + len);
            if (buf[at + 4] === 0x4a) json(JSON.parse(body.toString('utf8'))); else if (buf[at + 4] === 0x46) frame(body); else log('error', 'message type ' + buf[at + 4]);
            at += 4 + len;
        }
        buf = buf.slice(at);
    });
    sock.on('error', () => {});
    sock.on('close', () => { things.clear(); send({ t: 'reset' }); });

    function json(m) {
        if (m.op === 'hello') { hello = true; log('info', 'hello from ' + m.app); reply({ ev: 'hello', backend: 'bench', targets: 'hud,map,panel' }); return; }
        if (!hello) { refuse(m.op, m.ref, 'before hello'); return; }
        const x = things.get(m.ref);
        switch (m.op) {
            case 'layer': {
                if (m.kind !== 'effect' || m.target !== 'panel') return refuse('layer', m.ref, 'the bench draws effect layers on the panel only');
                if (!m.fs || Buffer.byteLength(m.fs) > 65536) return refuse('layer', m.ref, 'a shader is at most 65536 bytes');
                if (RESERVED.test(m.fs)) return refuse('layer', m.ref, 'the shader uses ' + m.fs.match(RESERVED)[0] + ', a name cluster-render keeps for its own matrices');
                if (layerCount() >= MAX_LAYERS) return refuse('layer', m.ref, 'more than ' + MAX_LAYERS + ' layers');
                if (m.x < 0 || m.y < 0 || m.x + m.w > 1920 || m.y + m.h > 720) log('warn', 'layer ' + m.ref + ' runs off the panel');
                const l = { ref: m.ref, kind: 'effect', z: m.z || 0, x: m.x, y: m.y, w: m.w, h: m.h, fs: m.fs, uniforms: {}, anims: {}, binds: {} };
                things.set(m.ref, l);
                send({ t: 'layer', l: plain(l) });
                return reply({ ev: 'layer', ref: m.ref, state: 'shown' });
            }
            case 'asset': {
                const bpp = { r8: 1, rgba8: 4 }[m.format], all = Array.from(things.values()).filter((a) => a.kind === 'asset');
                if (!bpp || !(m.w > 0 && m.h > 0 && m.w <= 2048 && m.h <= 2048)) return refuse('asset', m.ref, 'bad asset ' + m.format + ' ' + m.w + 'x' + m.h);
                if (all.length >= MAX_ASSETS) return refuse('asset', m.ref, 'too many assets');
                if (all.reduce((n, a) => n + a.px.length * 2, 0) + m.w * m.h * bpp * 2 > PIXEL_BYTES) return refuse('asset', m.ref, "the service's pixel memory is full");
                const a = { ref: m.ref, kind: 'asset', format: m.format, bpp, w: m.w, h: m.h, px: Buffer.alloc(m.w * m.h * bpp) };
                things.set(m.ref, a);
                return send({ t: 'layer', l: plain(a) });
            }
            case 'bind':
                if (!x || x.kind !== 'effect' || !things.get(m.asset)) return refuse('bind', m.ref, 'no such layer or asset');
                x.binds[m.sampler] = m.asset;
                return send({ t: 'bind', ref: m.ref, sampler: m.sampler, asset: m.asset });
            case 'uniform': {
                if (!x || x.kind !== 'effect') return refuse('uniform', m.ref, 'no such layer');
                const v = String(m.v).trim().split(/\s+/).map(Number), wide = { float: 1, vec2: 2, vec3: 3, vec4: 4 }[m.type];
                if (v.some((n) => !isFinite(n)) || (m.type ? !wide || v.length % wide : v.length > 4)) return refuse('uniform', m.ref, m.name + ' = ' + m.v);
                x.uniforms[m.name] = { v, type: m.type || null };
                return send({ t: 'uniform', ref: m.ref, name: m.name, u: x.uniforms[m.name] });
            }
            case 'animate': {
                if (!x || x.kind !== 'effect') return refuse('animate', m.ref, 'no such layer');
                const keys = String(m.keys).trim().split(/\s+/).map((k) => { const i = k.indexOf(':'); return [Number(k.slice(0, i))].concat(k.slice(i + 1).split(',').map(Number)); });
                const w = keys[0].length - 1;
                if (m.property !== 'uniform' || !m.name || !(m.anim >= 1) || [1, 3, 4].indexOf(w) < 0 || keys.some((k, i) => k.length - 1 !== w || k.some((n) => !isFinite(n)) || (i && k[0] < keys[i - 1][0]))) return refuse('animate', m.ref, JSON.stringify(m));
                // the cluster's renderer passes over what lasts 0 ms (RAMSES, AnimationLogic::isAnimationTimeRangeValid): the page does the same
                if (!(keys[keys.length - 1][0] > keys[0][0])) log('error', 'animation of ' + m.name + ' on layer ' + m.ref + ' lasts 0 ms: the cluster never plays it');
                x.anims[m.anim] = { name: m.name, keys, loop: m.loop === 1, at: Date.now() };
                return send({ t: 'animate', ref: m.ref, anim: m.anim, a: x.anims[m.anim] });
            }
            case 'stop':
                if (!x || !x.anims) return refuse('stop', m.ref, 'no such layer');
                delete x.anims[m.anim];
                return send({ t: 'stop', ref: m.ref, anim: m.anim });
            case 'drop':
                if (!x) return refuse('drop', m.ref, 'no such layer');
                if (x.kind === 'asset' && Array.from(things.values()).some((l) => l.binds && Object.keys(l.binds).some((s) => l.binds[s] === m.ref))) return refuse('drop', m.ref, 'asset in use');
                things.delete(m.ref);
                return send({ t: 'drop', ref: m.ref });
            default: return refuse(m.op, m.ref, 'not handled by the bench');
        }
    }
    /** The cluster reads each line of a one-byte picture from the next multiple of 4 bytes: other widths come out as slanted stripes. */
    function lines4(x, w, at) { if (x.bpp === 1 && (w % 4 || at % 4)) log('error', 'picture ' + x.ref + ': a line of ' + w + ' bytes from ' + at + ' would come out slanted on the cluster'); }
    function frame(b) {
        const x = things.get(b.readUInt32LE(0)), n = b.readUInt16LE(12), px = b.slice(14 + n * 8);
        if (!x || x.kind !== 'asset') { refuse('frame', b.readUInt32LE(0), 'no such asset'); return; }
        if (!n) {
            if (px.length !== x.px.length) { refuse('frame', x.ref, px.length + ' bytes, not ' + x.px.length); return; }
            lines4(x, x.w, 0);
            px.copy(x.px); x.full = (x.full || 0) + 1;
            send({ t: 'px', ref: x.ref, n: x.full });
            return;
        }
        let o = 0;
        for (let i = 0; i < n; i++) {
            const r = [0, 2, 4, 6].map((k) => b.readUInt16LE(14 + i * 8 + k));
            if (r[0] + r[2] > x.w || r[1] + r[3] > x.h) { refuse('frame', x.ref, 'a rect off the picture'); return; }
            lines4(x, r[2], r[0]);
            const from = o;
            for (let y = 0; y < r[3]; y++) { px.copy(x.px, ((r[1] + y) * x.w + r[0]) * x.bpp, o, o + r[2] * x.bpp); o += r[2] * x.bpp; }
            send({ t: 'rect', ref: x.ref, r, d: px.slice(from, o).toString('base64') });
        }
    }
});

/* ---------- the app ---------- */
let child = null, screen = null, targets = [], settings = null, status = '', last = {};
function build() {
    // the kit's build wants BMW's SDK, which the Store takes from the car; here a placeholder that must never ship
    const sdk = path.join(ROOT, 'oap-sdk');
    if (!fs.existsSync(path.join(sdk, 'index.js'))) {
        fs.mkdirSync(sdk, { recursive: true });
        fs.writeFileSync(path.join(sdk, 'index.js'), "'use strict';\nthrow new Error('placeholder for the bench: the Store puts BMW\\'s oap-sdk here');\n");
        fs.writeFileSync(path.join(sdk, 'package.json'), '{"name":"oap-sdk","version":"0.0.0-bench","main":"index.js"}\n');
    }
    const tries = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
    for (let i = 0; i < tries.length; i++) {
        try { log('info', String(execFileSync(tries[i], [path.join(ROOT, 'kit', 'tools', 'build.py'), APP], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })).trim()); return true; } catch (e) {
            if (e.code === 'ENOENT') continue;
            log('error', 'the build failed: ' + String(e.stderr || e.message).trim()); return false;
        }
    }
    log('error', 'Python 3 is needed to build the app');
    return false;
}
function startApp() {
    if (!build()) return;
    fs.mkdirSync(DATA, { recursive: true });
    const opts = { cwd: DATA, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: Object.assign({}, process.env, { CLUSTER_SOCKET: SOCK }) };
    if (process.env.BENCH_NODE) opts.execPath = path.resolve(process.env.BENCH_NODE);
    const c = child = fork(path.join(__dirname, 'run.js'), [path.join(ROOT, 'dist', APP), DATA], opts);
    [[c.stdout, 'info'], [c.stderr, 'warn']].forEach((p) => p[0].on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((s) => log(/ERROR/.test(s) ? 'error' : /WARN/.test(s) ? 'warn' : p[1], 'app: ' + s))));
    c.on('message', (m) => {
        if (m.t === 'screen') { screen = Buffer.from(m.png, 'base64'); targets = m.targets; send({ t: 'screen', n: Date.now() }); } else if (m.t === 'settings') settings = m.values; else if (m.t === 'status') { status = m.s; send(m); }
    });
    c.on('exit', (code) => { if (c === child) { child = null; log('error', 'the app ended (code ' + code + ')'); stats.errors++; } });
    Object.keys(last).forEach((k) => c.send(last[k]));
}
function restart() {
    const old = child;
    child = null;
    if (!old) { startApp(); return; }
    old.once('exit', startApp);
    old.kill();
}
let timer = null;
fs.watch(APP_DIR, (ev, f) => { if (f && !/~$|\.tmp/.test(f)) { clearTimeout(timer); timer = setTimeout(() => { log('info', f + ' changed'); restart(); }, 400); } });

/* ---------- the web side ---------- */
function body(req) { return new Promise((ok) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { ok({}); } }); }); }
const POSTS = {
    '/signals': (b) => ({ t: 'signals', mode: b.mode === 'manual' ? 'manual' : 'demo', values: b.values || {} }),
    '/drive': (b) => ({ t: 'drive', value: b.value }),
    '/setting': (b) => ({ t: 'set', key: b.key, value: b.value }),
    '/bc': () => ({ t: 'bc' }),
    '/tap': (b) => ({ t: 'tap', key: b.key, x: b.x, y: b.y }),
};
const web = http.createServer((req, res) => {
    const host = (req.headers.host || '').split(':')[0], url = req.url.split('?')[0], q = new URLSearchParams(req.url.split('?')[1] || '');
    if (host !== 'localhost' && host !== '127.0.0.1') { res.writeHead(403); res.end(); return; }
    const out = (type, data) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(data); };
    if (req.method === 'POST') {
        body(req).then((b) => {
            if (url === '/restart') restart(); else if (url === '/cut') { if (link) link.destroy(); } else if (POSTS[url]) { const m = POSTS[url](b); if (url === '/signals' || url === '/drive') last[url] = m; if (child) child.send(m); } else { res.writeHead(404); res.end(); return; }
            res.writeHead(204); res.end();
        });
    } else if (url === '/') out('text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'page.html')));
    else if (url === '/screen.png' && screen) out('image/png', screen);
    else if (url === '/state') out('application/json', JSON.stringify({ running: !!child, status, layers: layerCount(), stats, settings, targets, log: lines.filter((l) => l.level !== 'info').map((l) => l.text) }));
    else if (url === '/px' && things.get(Number(q.get('ref')))) out('application/octet-stream', things.get(Number(q.get('ref'))).px);
    else if (url === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        pages.add(res);
        req.on('close', () => pages.delete(res));
        lines.slice(-40).forEach((l) => send(l, res));
        send({ t: 'all', list: Array.from(things.values()).map(plain), status, now: Date.now(), boot: BOOT }, res);
        if (screen) send({ t: 'screen', n: Date.now() }, res);
    } else { res.writeHead(404); res.end(); }
});
render.listen(SOCK, () => web.listen(PORT, '127.0.0.1', () => { log('info', 'open http://localhost:' + PORT); startApp(); }));
function end() { if (child) { const c = child; child = null; c.kill(); } process.exit(0); }
process.on('SIGINT', end);
process.on('SIGTERM', end);
