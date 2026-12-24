'use strict';
/**
 * dash.js - puts a scene (scene.js) on the cluster and keeps it moving.
 *
 * At most 10 layers: a black backdrop, the rev counter, the shift lights, the bars, the left panel, the static
 * picture, the digits, the Track look's power bar, and two small ones for the turn signals. What moves is sent as one small "animate" message a layer:
 * the cluster then slides from the old value to the new one by itself, at its own frame rate, over a little more than
 * the time until the next value is due. The rev counter, which moves the most, follows paths in time (revs, glide.js). Text is redrawn into the static picture a few hundred bytes at a time.
 *
 * Every timer and callback runs in guard(): an uncaught exception would end the app, and the car removes an app
 * that keeps ending. Plain Node 8 (the car runs 8.16.2).
 */
const { ClusterRender } = require('./cluster_render_client');
const { Art } = require('./art');
const Feed = require('./feed');
const scene = require('./scene');
const styles = require('./styles');
const gauges = require('./gauges');
const shaders = require('./shaders');
const options = require('./options');
const tz = require('./tz');
const { now: time } = require('./clock');
const { Glide, at: along } = require('./glide');

const isNum = gauges.isNum;
const Z = { back: 0, dial: 10, lamps: 11, bars: 12, left: 13, pow: 14, turnL: 15, turnR: 15, art: 20, digits: 30 };
const SLIDE_MIN = 40, SLIDE_MAX = 320, SLIDE_LONG = 1.2;   // ms a value takes to its new place: a little longer than until the next, so it never stands still in between
// The cluster plays an animation only if it ends after it starts and is not over when it arrives: one that lasts 0 ms, or a short one that
// comes late, is passed over without a word. So each holds its last value this long, and what rests is set as a plain value too (rest).
const HOLD = 400;
const EPS = 0.0008;                                        // the rev counter: what is too little to move for, 6 rpm of 8000
const LATE = 17;                                           // ms until cluster-render has passed a message on, on average (it does so 30 times a second)
const CLOCK_OLD = 60000, CLOCK_OLDEST = 600000;            // the rev counter's clock is set again after this: while it rests, and in any case
const KNOWN_MODE_LATE = 4000;                              // no drive mode from the car by then: Comfort
const BLINK_MS = 67;                                       // past the shift point: lamps on and off, each 4 frames of the display
const TURN_MS = 640, TURN_ON = 335;                        // a turn signal's flash, as BMW's cluster has it (measured on a G05 by idv7lol)
// towards full boost: from this part of it on, the chevrons move one step in ms and are this bright
const SURGE = [{ from: 0, ms: 0, show: 0 }, { from: 0.7, ms: 800, show: 0.4 }, { from: 0.82, ms: 420, show: 0.7 }, { from: 0.92, ms: 190, show: 1 }];
const CLOCK = { property: 'uniform', name: 'u_clk', loop: true, keys: [[0, 0], [3600000, 3600]] };
const LIVE = /^(boostFx|gFlip|peakHold|shiftBefore|shiftFrom)$/;       // settings read as they are used: nothing to draw again
const COLOURS = /^(colour|tint|bright)/;                               // and those refresh() sees by itself
const BANDS = 15;                                          // pieces of the picture in one message (the client takes 16)
const c01 = (c) => c.map((v) => v / 255);

class Dash {
    constructor(ctx) {
        this.ctx = ctx; this.log = ctx.log;
        this.feed = new Feed(ctx, (k) => this.get(k));
        this.client = null;
        this.art = new Art(scene.W, scene.H);
        this.live = {};                                    // layer name -> { ref, last: { uniform -> slide } }
        this.assets = {};
        this.shown = null;                                 // { mode, look, colour, scheme, sc } on the cluster now
        this.preview = null;                               // { mode, until }: the settings page shows another mode for a while
        this.statusFns = []; this.lastStatus = '';
        this.states = {}; this.drops = []; this.sent = 0; this.rate = 0;
        this.count = { revs: 0, ticks: 0, late: 0, at: time() };
        this.noRamp = 0;                                   // animations refused; from the third on, values are set directly
        this.barsAt = 0; this.boostSeen = 0;               // the gauge bars: when they were last sent, and with which boost value
        this.t0 = time();
    }

    start() {
        const path = process.env.CLUSTER_SOCKET || (this.ctx.spec.config || {}).socketPath;
        this.client = new ClusterRender(this.ctx.spec.id, path);
        const c = this.client;
        ['_write'].forEach((n) => { const f = c[n].bind(c); c[n] = (m) => { this.sent++; return f(m); }; });   // messages a second, for the status line
        c.on('ready', () => this.guard('ready', () => { this.log.info('cluster-render ready'); this.status(); }));
        c.on('disconnected', () => this.guard('disconnected', () => this.lost()));
        c.on('layer', (ref, state, reason) => { if (this.states[ref] !== state) { this.states[ref] = state; if (state === 'shown') this.guard('clock', () => this.onDial(ref)); if (reason) this.log.info('layer ' + ref + ' ' + state + ': ' + reason); this.status(); } });
        c.on('refused', (op, ref, reason) => this.guard('refused', () => {
            this.log.warn('cluster-render refused ' + op + ' ' + ref + ': ' + reason);
            if (op === 'animate' && Object.keys(this.live).some((n) => this.live[n].ref === ref) && ++this.noRamp === 3) this.steps();
        }));
        c.on('error', (e) => this.log.warn('cluster-render: ' + e));
        c.connect();
        this.feed.car.onSample(() => this.guard('revs', () => { this.shift(); this.revs(true); }));
        this.feed.onMode(() => this.guard('mode', () => { this.preview = null; this.refresh(); }));   // a real change ends a preview
        this.feed.turnFns.push(() => this.guard('turn signal', () => this.indicate()));
        this.feed.nightFns.push(() => this.guard('night', () => this.refresh()));
        this.feed.onState(() => this.guard('vehicle state', () => this.refresh()));
        this.ctx.settings.onChange((k) => this.guard('setting', () => this.setting(k)));
        this.refresh();
        this.arm();
        this.slow = setInterval(() => this.guard('slow', () => this.second()), 1000);
    }
    stop() {
        clearInterval(this.timer); clearInterval(this.slow);
        if (this.client) this.client.close();
    }
    guard(what, fn) {
        try { return fn(); } catch (e) {
            const s = what + ': ' + (e && e.stack || e);
            if (s !== this.lastError) { this.lastError = s; this.log.error(s); }
            return undefined;
        }
    }

    /* ---------- settings ---------- */
    /** A setting's definition: the stock list's (app.json) or our own page's (options.js). */
    item(k) { return this.ctx.settings.item(k) || options[k]; }
    /** A setting, or its default when what is saved isn't a value it can have. */
    get(k) {
        const s = this.item(k), v = this.ctx.settings.get(k);
        if (!s) return v;
        const ok = s.type === 'bool' ? typeof v === 'boolean' : s.type === 'choice' ? s.options.some((o) => o[0] === v) : isNum(v) && s.steps.indexOf(v) >= 0;
        return ok ? v : s.default;
    }
    /** The brightness now: the darker of the two settings once the car's light sensor says night. */
    bright() { const b = this.get('bright'); return this.feed.night ? Math.min(b, this.get('brightNight')) : b; }
    units() { return { system: this.get('units'), power: this.get('powerUnit'), press: this.get('pressUnit') }; }
    setting(k) {
        if (k === 'rate') return this.arm();
        if (k === 'needle') { if (this.live.dial) this.live.dial.glide.feel(this.get(k)); return; }
        if (k === 'boostMax') this.feed.forgetBoost();     // picked again: learn again
        if (k !== 'setup' && !this.item(k)) return undefined;      // a saved setup, not a setting
        if (k === 'demo' || k === 'autoStart' || k[0] === '_') return undefined;
        if (this.hush || LIVE.test(k)) return undefined;   // hush: a setup is being written, one refresh at its end
        if (k === 'bcReset') return this.shown ? this.reads(this.shown.mode, this.shown.sc) : undefined;
        if (!COLOURS.test(k)) this.stale = true;           // the dash as it is runs on until it can be drawn again
        return this.refresh();
    }
    /** Writes several settings as one change. */
    apply(values) {
        this.hush = true;
        try { Object.keys(values).forEach((k) => { if (this.item(k)) this.ctx.settings.set(k, values[k]); }); } finally { this.hush = false; }
        this.setting('setup');
    }

    /* ---------- what to show ---------- */
    mode() {
        if (this.preview && time() < this.preview.until) return this.preview.mode;
        const pin = this.get('follow');
        if (pin !== 'auto') return pin;
        return this.feed.mode || 'comfort';
    }
    /** Shows a drive mode's look for a while, from the settings page. */
    show(mode, ms, night) { this.preview = { mode, night: !!night, until: time() + (ms || 15000) }; this.guard('preview', () => this.refresh()); }
    lookOf(mode) { return this.get(styles.key('look', mode)); }
    /** Night: the car's light sensor says so, or the settings page shows the colours for it. */
    dark() { return this.feed.night || !!(this.preview && this.preview.night && time() < this.preview.until); }
    /** Whether the gauges take the colour set's colour: the after-dark switch while a colour set of its own is on for the dark. */
    tintOf(day) {
        const n = this.get(styles.NIGHT);
        return !!(!day && n !== 'day' && styles.SCHEMES[n] && this.dark() ? this.get('tintNight') : this.get('tint'));
    }

    /** The colours a mode shows now: its own, or after dark the ones for the dark, if any are picked. */
    colourOf(mode, day) {
        const n = this.get(styles.NIGHT);
        if (!day && n !== 'day' && styles.SCHEMES[n] && this.dark()) return n;
        const c = this.get(styles.key('colour', mode));
        return c === 'own' || !styles.SCHEMES[c] ? styles.OWN[this.lookOf(mode)] || 'amber' : c;
    }

    /**
     * The redline now: 2000 rpm lower up to 25 °C oil, as on the Artura, then it climbs in steps of 250 and is all there once
     * the oil is warm. Each step redraws the dial, so a temperature that wavers between two must not flip it back and forth.
     */
    redline() {
        const r = this.get('redline'), oil = this.feed.num('oil');
        if (!this.get('coldGuard') || !isNum(oil)) return r;
        const warm = gauges.LIST.oil.cold, want = 2000 * Math.max(0, Math.min(1, (warm - oil) / (warm - 25)));
        if (!want || Math.abs(want - (this.lower || 0)) >= 150) this.lower = Math.round(want / 250) * 250;
        return r - this.lower;
    }
    /** Where the engine cuts the fuel, whatever the oil's temperature; null: not shown. */
    cutoff() { const p = this.get('cutPast'); return p < 0 ? null : this.get('redline') + p; }
    scaleMax() { return Math.ceil(Math.max(this.get('redline') + 400, (this.cutoff() || 0) + 200) / 1000) * 1000; }
    /** Where yellow, red and the stripes start, for a redline: 0..1 of the rev counter. 2: never. */
    zones(red) {
        const max = this.scaleMax(), cut = this.cutoff();
        return { yellow: Math.max(0, red - this.get('yellowBefore')) / max, red: red / max, cut: cut === null ? 2 : cut / max };
    }

    refresh() {
        const mode = this.mode(), look = this.lookOf(mode), f = this.feed;
        if (f.drop()) this.swept = false;                  // the car is off: at its next start the needle sweeps again
        if (f.drop() || look === 'off') { f.need([]); f.dashOn = false; this.sweepDue = false; if (this.shown || Object.keys(this.live).length) this.clear(); this.shown = null; this.want = look; this.status(); return; }
        if (f.hold()) { this.status(); return; }
        if (!f.mode && this.get('follow') === 'auto' && !this.preview && time() - this.t0 < KNOWN_MODE_LATE && !f.demo()) { this.status(); return; }
        const red = this.redline(), s = this.shown, bright = this.bright();
        if (!this.stale && s && s.mode === mode && s.look === look && s.red === red && s.bright === bright && s.colour === this.colourOf(mode) && s.tint === this.tintOf()) return;
        this.build(mode, look, red);
    }

    /* ---------- layers ---------- */
    clear() {
        Object.keys(this.live).forEach((n) => this.client.drop(this.live[n].ref));
        Object.keys(this.assets).forEach((n) => this.client.drop(this.assets[n]));
        this.live = {}; this.assets = {}; this.states = {};
    }
    /** An effect layer, kept as it is when the same shader is already there at the same place. */
    layer(name, box, fs, sets) {
        const old = this.live[name], z = box.z || Z[name], key = [box.x, box.y, box.w, box.h, z].join() + fs;
        let x = old;
        if (!old || old.key !== key) {
            if (old) { this.client.drop(old.ref); delete this.states[old.ref]; }
            x = this.live[name] = { key, last: {}, ref: this.client.effect({ target: 'panel', klass: 'content', z, x: box.x, y: box.y, w: box.w, h: box.h, fs }) };
        }
        Object.keys(sets || {}).forEach((u) => this.set(x, u, sets[u]));
        this.kept[name] = true;
        return x;
    }
    set(x, name, v, type) {
        const k = v.join(' ');
        if (x.last[name] === k) return;
        x.last[name] = k;
        this.client.uniform(x.ref, name, v, type ? { type } : undefined);
    }
    /** The static picture; one that is there already gets only the bands that changed: a few kB of its 1.4 MB. */
    picture() {
        const W = scene.W, H = scene.H, ref = this.assets.art, l = ref && this.client.layers && this.client.layers.get(ref), px = this.art.px, bands = [];
        if (!l || !l.have) return this.asset('art', W, H, 'r8', px);
        const was = l.image;
        let area = 0;
        for (let y = 0; y < H; y++) {
            const o = y * W, b = bands[bands.length - 1];
            if (!px.compare(was, o, o + W, o, o + W)) continue;
            let i = 0, j = W - 1;
            while (px[o + i] === was[o + i]) i++;
            while (px[o + j] === was[o + j]) j--;
            i &= ~3; j = (j | 3) + 1;                      // whole words a line (scene.js ALIGN)
            if (b && y - (b.y + b.h) < 6) { const x1 = Math.max(b.x + b.w, j); b.x = Math.min(b.x, i); b.w = x1 - b.x; b.h = y + 1 - b.y; } else if (bands.length === BANDS) return this.asset('art', W, H, 'r8', px); else bands.push({ x: i, y, w: j - i, h: 1 });
        }
        bands.forEach((b) => { area += b.w * b.h; });
        if (area * 2 > W * H) return this.asset('art', W, H, 'r8', px);
        if (bands.length) this.client.pixels(ref, bands, Buffer.concat(bands.map((b) => this.art.rows(b.x, b.y, b.w, b.h))));
        return ref;
    }
    asset(name, w, h, format, px) {
        if (!this.assets[name]) this.assets[name] = this.client.asset({ target: 'panel', format, w, h, sampling: 'nearest' });
        this.client.pixels(this.assets[name], null, px);
        return this.assets[name];
    }

    build(mode, look, red) {
        const t0 = time(), c = this.client, colour = this.colourOf(mode), bright = this.bright(), tint = this.tintOf(), sc = styles.scheme(look, colour, bright, tint);
        // other colours or brightness: the picture holds places on a palette, not colours, so it stays as it is
        const old = this.shown, same = !this.stale && !!old && old.mode === mode && old.look === look && old.red === red && JSON.stringify(old.scheme.stripe) === JSON.stringify(sc.stripe);
        this.stale = false;
        if (!same) this.art.clear(0, 0, scene.W, scene.H);
        const zones = this.zones(red), s = same ? old.sc : scene.build(this.art, {
            look, mode, feed: this.feed, get: (k) => this.get(k), units: this.units(), scheme: sc, zones, max: this.scaleMax(),
            panel: this.get(styles.key('panel', mode)), right: this.get(styles.key('right', mode)), clock: () => this.clock(),
        });
        this.kept = {};
        const W = scene.W, H = scene.H, ring = { u_tail: c01(sc.tail), u_head: c01(sc.head), u_warn: c01(sc.warn), u_hot: c01(sc.hot), u_yel: [zones.yellow], u_red: [zones.red], u_cut: [zones.cut], u_flash: [0] };
        this.layer('back', { x: 0, y: 0, w: W, h: H }, shaders.backdrop(W, H, s.hole));
        // the digits' sheets, the picture and its colours
        const sf = scene.sheet(s.digits.speedFont), gf = scene.sheet(s.digits.gearFont);
        const sa = this.assets[s.digits.speedFont] || this.asset(s.digits.speedFont, sf.w, sf.tall, 'r8', sf.px);
        const ga = this.assets[s.digits.gearFont] || this.asset(s.digits.gearFont, gf.w, gf.tall, 'r8', gf.px);
        if (!same) s.cells.forEach((k) => { k.last = k.key(); k.at = t0; k.draw(this.art); });
        const aa = same ? this.assets.art : this.picture();
        const pal = Buffer.alloc(64, 255);
        ['line', 'alt', 'text', 'accent', 'hot', 'gear', 'warn', 'cold', 'go', 'empty', 'full'].forEach((n, i) => sc[n].forEach((v, k) => { pal[i * 4 + k] = v; }));
        const pa = this.asset('pal', 16, 1, 'rgba8', pal);

        const main = s.dial || s.strip, had = this.live.dial;
        const dial = this.layer('dial', main, main.fs, ring);
        if (s.strip && s.strip.art && dial !== had) c.bind(dial.ref, 'u_art', aa);       // the 750S look's strip reads the numbers under it
        // a new dial goes on with the needle's motion of the one before, unless its scale is another one
        const max = this.scaleMax();
        if (!dial.glide || this.glideMax !== max) {
            dial.glide = had && had.glide && this.glideMax === max ? had.glide : new Glide(this.get('needle'));
            this.glideMax = max; dial.rev = undefined; dial.pathAt = 0; this.setClock(dial.ref);
        }
        if (s.lamps) this.layer('lamps', s.lamps, s.lamps.fs, { u_a: c01(sc.lights[0]), u_b: c01(sc.lights[1]), u_c: c01(sc.lights[2]), u_flash: [0] });
        const heat = { u_warn: c01(sc.warn), u_hot: c01(sc.hot) };
        if (s.bars) this.layer('bars', s.bars, s.bars.fs, s.bars.heat ? heat : {});
        if (s.left) this.layer('left', s.left, s.left.fs, s.left.ball ? { u_head: ring.u_head } : Object.assign({ u_tail: ring.u_tail, u_head: ring.u_head }, heat));
        if (s.pow) this.layer('pow', s.pow, s.pow.fs, { u_tail: ring.u_tail, u_head: ring.u_head });
        if (s.bars) this.live.bars.surge = s.bars.heat;
        if (s.left) this.live.left.surge = !!s.left.heat;
        ['turnL', 'turnR'].forEach((n) => { if (s[n]) this.layer(n, s[n], s[n].fs, { u_col: c01(styles.TURN), u_lit: [0] }); });
        const before = this.live.art, art = this.layer('art', { x: 0, y: 0, w: W, h: H }, shaders.ART);
        if (art !== before) { c.bind(art.ref, 'u_art', aa); c.bind(art.ref, 'u_pal', pa); }
        const was = this.live.digits, dg = this.layer('digits', s.digits, s.digits.fs, { u_sc: c01(sc.speed), u_gc: c01(sc.gear) });
        if (dg !== was) { c.bind(dg.ref, 'u_sf', sa); c.bind(dg.ref, 'u_gf', ga); }
        Object.keys(this.live).forEach((n) => { if (!this.kept[n]) { c.drop(this.live[n].ref); delete this.live[n]; } });

        this.shown = { mode, look, colour, tint, scheme: sc, sc: s, red, bright, text: '' };
        this.indicate();
        this.reads(mode, s);
        this.log.info('showing ' + mode + ': ' + look + ', ' + colour + ', ' + Object.keys(this.live).length + ' layers, drawn in ' + Math.round(time() - t0) + ' ms');
        if (!this.swept) { this.swept = true; this.sweepDue = this.get('sweep'); if (this.states[dial.ref] === 'shown') this.onDial(dial.ref); }
        this.tick();
        this.status();
    }

    /** What the control units are asked for: only what is on the cluster now. */
    reads(mode, s) {
        const get = (k) => this.get(k), panel = get(styles.key('panel', mode)), right = get(styles.key('right', mode)) !== 'off';
        const ids = [].concat(s.bars ? s.bars.ids : [], right ? ['read1', 'read2'].map(get) : [], s.left && s.left.ids ? ['boost'] : [], panel === 'list' ? styles.SLOTS.slice(6).map(get) : []);
        const peaks = panel === 'perf' || panel === 'gforce' || ids.some((id) => /^(peak|sprint)/.test(id));     // the BC button is only read while it has something to clear
        this.feed.dashOn = true;
        this.feed.need(gauges.needs(ids).concat(get('show48') && right ? ['b48', 'b48a'] : [], peaks && get('bcReset') ? ['bc'] : []));
    }

    /** A layer came on. The dial: its clock starts, and the sweep if it is due, which nobody would see before. */
    onDial(ref) {
        this.setClock(ref);
        if (this.sweepDue && this.live.dial && this.live.dial.ref === ref) { this.sweepDue = false; this.sweep(); }
    }
    /** The needle runs to the end and back once, when the dash first comes on and the car stands. */
    sweep() {
        const v = this.feed.num('speed');
        if (isNum(v) && v > 3) return;
        const x = this.live.dial, now = time();
        this.sweeping = now + 1500;
        x.glide.p = { t: now / 1000, k: [0.7, 1.45, 1.5], v: [0, 0, 1, 0, 0, 0] }; x.rev = 0;      // then it glides from zero to the revs
        this.path(x);
    }

    /* ---------- moving ---------- */
    arm() {
        clearInterval(this.timer);
        this.step = Math.round(1000 / (this.calm ? 20 : this.get('rate')));
        this.timer = setInterval(() => this.guard('tick', () => this.tick()), this.step);
    }
    /**
     * The rev counter follows the car's revs on paths in time (glide.js), read off a clock the cluster runs by itself: it
     * moves at every frame the display draws, however seldom values come. sample: called as the car sends one, so it goes out at once.
     */
    revs(sample) {
        const x = this.live.dial, s = this.shown, now = time();
        if (!s || !x || this.sweeping > now) return;
        const rpm = this.feed.num('rpm'), v = Math.max(0, Math.min(1, (rpm || 0) / this.scaleMax())), g = x.glide;
        if (this.noRamp >= 3) { this.set(x, 'u_path', [0, 1, 2, 3, v, 0, v, 0, v, 0, 0, 0], 'vec4'); return; }
        if (v !== g.z) { g.see(v, now / 1000); this.count.revs++; }                                             // every value counts, also one too soon or too small to send
        if (x.rev === undefined || Math.abs(v - x.rev) >= EPS) { x.rev = v; x.revAt = now; x.due = true; }
        if (sample && now - x.pathAt < this.step * 0.6) return;
        if (x.due) { x.due = false; g.go(now / 1000); }
        else if (!g.ends(EPS) && now - x.revAt > Math.max(280, g.gap * 3000)) g.settle(now / 1000);
        else return;
        this.path(x, now);
    }
    /** Sends the rev counter's path, in its clock's time. */
    path(x, now) {
        const p = x.glide.p, r = (v) => Math.round(v * 1e4) / 1e4;
        x.pathAt = now || time();
        this.set(x, 'u_path', [((p.t - x.clockAt / 1000) % 3600 + 3600) % 3600].concat(p.k, p.v, 0, 0).map(r), 'vec4');
        this.fill(x.pathAt);
    }
    /** Where the shift lights start and where everything flashes, rpm. */
    shiftZone() {
        const point = this.shown.red - this.get('shiftBefore'), early = this.get('shiftFrom');
        return { point, from: early ? Math.max(500, point - early) : point * 0.62 };
    }
    /** The shift lights fill along the needle's own path, so they never trail it. Nothing is sent while what the cluster plays already is the same to the eye. */
    fill(now) {
        const x = this.live.lamps, d = this.live.dial;
        if (!x || !d || !d.glide.p || !this.shown || this.sweeping > now || this.noRamp >= 3) return;
        if (x.run && now - x.run.at < 45) { x.zone = ''; return; }        // the next tick sends it
        const p = d.glide.p, z = this.shiftZone(), max = this.scaleMax(), t = (now + LATE) / 1000, a = p.t + p.k[1] - t, b = p.t + p.k[2] - t;
        const val = (s) => Math.round(Math.max(0, Math.min(1.02, (Math.max(0, Math.min(1, along(p, t + s)[0])) * max - z.from) / (z.point - z.from))) * 1e3) / 1e3;
        const times = [0].concat(a > 0.02 ? [a / 4, a / 2, a * 3 / 4, a] : [], b > Math.max(0.02, a + 0.02) ? [Math.max(0, a) + (b - Math.max(0, a)) / 2, b] : []);
        const keys = times.map((s) => [Math.round(s * 1000), val(s), 0, 0]), flat = keys.every((k) => k[1] === keys[0][1]), run = x.run, end = keys[keys.length - 1];
        x.zone = z.from + '|' + z.point;
        const plays = (ms) => { const k = run.keys, i = k.findIndex((e) => e[0] >= ms); return i < 0 ? k[k.length - 1][1] : !i ? k[0][1] : k[i - 1][1] + (k[i][1] - k[i - 1][1]) * (ms - k[i - 1][0]) / (k[i][0] - k[i - 1][0]); };
        if (run && keys.every((k) => { const v = plays(k[0] + now - run.at); return v === k[1] || (Math.abs(v - k[1]) < 0.012 && k[1] > 0 && k[1] < 1); })) return;
        x.run = { at: now, to: end.slice(1), ms: flat ? 0 : end[0], keys: (flat ? [keys[0]] : keys).concat([[(flat ? 0 : end[0]) + HOLD].concat(end.slice(1))]) };
        if (!run) { this.base(x, [keys[0][1], 0, 0]); if (flat) return; }
        x.fill = this.client.animate(x.ref, { property: 'uniform', name: 'u_val', anim: x.fill || 0, keys: x.run.keys });
    }
    /** Past the shift point everything flashes until the revs fall: one message starts it, one stops it, the cluster keeps the time. */
    shift() {
        if (!this.shown) return;
        const rpm = this.feed.num('rpm') || 0, point = this.shiftZone().point, now = time();
        const over = this.flashing = this.get('shiftStyle') !== 'off' && rpm >= (this.flashing ? point - 120 : point) && rpm > 1500;
        [['lamps', 2, 1], ['dial', 1, 0]].forEach((p) => {
            const x = this.live[p[0]], a = p[1], b = p[2];
            if (!x) return;
            if (this.noRamp >= 3) { this.set(x, 'u_flash', [!over ? 0 : Math.floor(now / BLINK_MS) % 2 ? b : a]); return; }
            if (over === !!x.flash) return;
            if (over) x.flash = this.client.animate(x.ref, { property: 'uniform', name: 'u_flash', loop: true, keys: [[0, a], [BLINK_MS - 1, a], [BLINK_MS, b], [2 * BLINK_MS - 2, b], [2 * BLINK_MS - 1, a]] });
            else { this.client.stop(x.ref, x.flash); x.flash = 0; }          // back to the 0 it was made with
        });
    }
    /** Starts the rev counter's clock, again if it runs: when its layer comes on, and now and then, as the car's clocks may be corrected. */
    setClock(ref) {
        const x = this.live.dial;
        if (!x || x.ref !== ref || this.noRamp >= 3) return;
        x.clock = this.client.animate(x.ref, Object.assign({ anim: x.clock || 0 }, CLOCK));
        x.clockAt = time() + LATE; x.wall = Date.now() - time();
        if (x.glide.p) this.path(x);
    }
    /**
     * Slides uniform u_val of a layer to vals: the cluster plays the ramp by itself from where it is now, over the
     * time since the last value and a little more, so it still moves as the next one comes. Values closer than eps to the last are not sent.
     */
    slide(name, vals, eps) {
        const x = this.live[name], now = time();
        if (!x) return;
        const p = x.slide, r = (v) => Math.round(v * 1e4) / 1e4;
        vals = vals.map(r);
        if (p && vals.every((v, i) => Math.abs(v - p.to[i]) < eps)) return;
        if (this.noRamp >= 3) { x.slide = { from: vals, to: vals, at: now, ms: 0, anim: 0 }; this.client.uniform(x.ref, 'u_val', vals); return; }
        if (!p) { x.slide = { from: vals, to: vals, at: now, ms: 0, anim: 0 }; this.base(x, vals); return; }        // a new layer: there at once
        const t = p.ms ? Math.min(1, (now + LATE - p.at) / p.ms) : 1, from = p.from.map((v, i) => v + (p.to[i] - v) * t);
        const ms = Math.max(SLIDE_MIN, Math.min(SLIDE_MAX, Math.round((now - p.at) * SLIDE_LONG)));
        const anim = this.client.animate(x.ref, { property: 'uniform', name: 'u_val', anim: p.anim, keys: [[0].concat(from.map(r)), [ms].concat(vals), [ms + HOLD].concat(vals)] });
        x.slide = { from, to: vals, at: now, ms, anim };
    }
    /** Sets u_val as a plain value: what the cluster shows where no animation plays, also when it makes the layer anew. */
    base(x, vals) {
        const k = vals.join(' ');
        if (x.base === k) return;
        x.base = k;
        this.client.uniform(x.ref, 'u_val', vals);
    }
    /** What came to rest is set as a plain value once, so a glide the cluster missed can't leave a bar empty or stuck. */
    rest(now) {
        if (this.noRamp >= 3) return;
        Object.keys(this.live).forEach((n) => { const x = this.live[n], p = n === 'lamps' ? x.run : x.slide; if (p && now - p.at > p.ms + 150) this.base(x, p.to); });
    }
    /** This cluster-render plays no animations: from now on every value is set directly, a step at a time. */
    steps() {
        this.log.warn('cluster-render plays no animations here: the needles move in steps');
        Object.keys(this.live).forEach((n) => { const x = this.live[n]; if (x.slide) { this.client.stop(x.ref, x.slide.anim); x.slide = null; } ['turn', 'fade', 'blink', 'clock', 'fill', 'flash'].forEach((k) => { if (x[k]) this.client.stop(x.ref, x[k]); x[k] = 0; }); x.full = 0; });
    }
    /**
     * Towards full boost, chevrons run through the boost bar (and the Performance panel's): slow and faint from 70 % of the
     * most this engine makes, faster from 82 %, fast and bright with a glow from 92 % (SURGE). Two small messages a layer at
     * each step; the cluster plays the rest by itself. A new speed goes on from where the chevrons are.
     */
    surge(now) {
        const f = this.feed, b = f.num('boost'), v = f.num('speed'), part = isNum(b) ? b / f.boostTop() : 0, was = this.boosting || 0;
        let to = 0;
        if (this.get('boostFx') && this.noRamp < 3 && b > 0.3 && v > 5) SURGE.forEach((s, i) => { if (i && part >= s.from - (was >= i ? 0.06 : 0)) to = i; });
        this.boosting = to;
        Object.keys(this.live).forEach((n) => {
            const x = this.live[n], c = this.client;
            if (!x.surge || (!to && !x.turn)) return;
            if (to !== (x.full || 0)) {
                const s = SURGE[to], at = x.turn ? Math.round((x.phase + (now - x.turnAt) / x.turnMs) % 1 * 1e3) / 1e3 : 0;
                if (to) {
                    x.turn = c.animate(x.ref, { property: 'uniform', name: 'u_t', anim: x.turn || 0, loop: true, keys: [[0, at], [s.ms, at + 1]] });
                    x.phase = at; x.turnAt = now; x.turnMs = s.ms;
                }
                x.fade = c.animate(x.ref, { property: 'uniform', name: 'u_full', anim: x.fade || 0, keys: [[0, SURGE[x.full || 0].show], [to ? 160 : 320, s.show], [(to ? 160 : 320) + HOLD, s.show]] });
                x.full = to; x.since = now;
            } else if (!to && now - x.since > 600) { c.stop(x.ref, x.turn); x.turn = 0; }
        });
    }
    /**
     * The turn signals: one message starts them and one stops them, the cluster plays the flashes by itself. It draws BMW's
     * own above ours, so neither hides the other. Hazards flash both.
     */
    indicate(now) {
        const side = this.feed.turn(), t = now || time();
        if (side !== this.side) { this.side = side; this.sideAt = t; }
        [['turnL', 'left'], ['turnR', 'right']].forEach((p) => {
            const x = this.live[p[0]], on = side === p[1] || side === 'both';
            if (!x) return;
            if (this.noRamp >= 3) { this.set(x, 'u_lit', [on && (t - this.sideAt) % TURN_MS < TURN_ON ? 1 : 0]); return; }
            if (on === !!x.blink) return;
            if (on) x.blink = this.client.animate(x.ref, { property: 'uniform', name: 'u_lit', loop: true, keys: [[0, 1], [TURN_ON, 1], [TURN_ON + 20, 0], [TURN_MS - 10, 0], [TURN_MS, 1]] });
            else { this.client.stop(x.ref, x.blink); x.blink = 0; }          // back to the 0 it was made with
        });
    }
    tick() {
        const s = this.shown, now = time();
        if (!s || !this.live.dial) return;
        const f = this.feed, sc = s.sc, d = f.car.data();
        this.n = (this.n || 0) + 1;
        const slowTurn = this.n % Math.max(1, Math.round(100 / this.step)) === 0;       // about 10 times a second
        const late = now - (this.tickAt || now);
        this.tickAt = now; this.count.ticks++; this.count.late = Math.max(this.count.late, late);
        const load = this.get('powerArc') || this.get('centre') === 'power' ? Math.max(0, Math.min(1, f.num('load') || 0)) : 0;
        this.revs();
        if (slowTurn && sc.dial && !(this.sweeping > now)) this.slide('dial', [0, Math.round(load * 100) / 100, 0], 0.004);

        // the shift point: the lamps fill up to it, then everything flashes until the revs fall
        this.shift();
        if (sc.lamps) {
            const z = this.shiftZone(), x = this.live.lamps;
            if (this.noRamp >= 3) this.slide('lamps', [Math.max(0, Math.min(1.02, ((f.num('rpm') || 0) - z.from) / (z.point - z.from))), 0, 0], 0.004);
            else if (x.zone !== z.from + '|' + z.point) this.fill(now);       // new, or the shift point moved while the revs rest
        }

        // digits: at most 20 changes a second, faster can't be read
        if (!(now - this.digitsAt < 48) || s.text === '') this.digits(s, d, this.flashing, now);
        // the gauges about 10 times a second, and at once when the car has a new boost value
        const b = f.v.boostFes || f.v.boostAbs, fresh = !!b && b[1] !== this.boostSeen && now - this.barsAt > 55;
        const made = ['bars', 'left', 'pow'].some((n) => this.live[n] && !this.live[n].slide);       // a new layer gets its values at once
        if (slowTurn || fresh || made) {
            this.boostSeen = b ? b[1] : 0; this.barsAt = now;
            if (sc.bars) {
                const r = sc.bars.ids.map((id) => gauges.read(id, f, (k) => this.get(k), this.units()));
                this.slide('bars', [0, 1, 2, 3].map((i) => (r[i] ? r[i].frac : 0)), 0.004);
                r.forEach((g, i) => this.set(this.live.bars, 'u_c' + i, c01((gauges.LIST[sc.bars.ids[i]].rise ? null : { hot: s.scheme.hot, warn: s.scheme.warn, cold: s.scheme.cold }[g.state]) || s.scheme.bar)));
            }
            if (sc.left && sc.left.ids) this.slide('left', sc.left.ids.map((id) => gauges.read(id, f, (k) => this.get(k), this.units()).frac), 0.004);
        }
        if (slowTurn || made) {
            if (sc.pow) this.slide('pow', [load, 0, 0], 0.008);
            this.surge(now);
            this.indicate(now);
            this.rest(now);
        }
        if (sc.left && sc.left.ball && this.n % 2 === 0) {
            const side = this.get('gFlip') ? -1 : 1, cut = (v) => Math.max(-1.1, Math.min(1.1, v / sc.left.ball));
            this.slide('left', [cut(f.g.lat) * side, cut(-f.g.long), 0], 0.006);
        }
        this.texts(sc, now);
    }
    digits(s, d, over, now) {
        const sc = s.sc.digits, k = this.get('units') === 'metric' ? 1 : 1 / 1.609344;
        // a speed that wavers about a half keeps its number until it is clearly past it
        const v = isNum(d.speed) ? Math.max(0, d.speed * k) : NaN;
        if (k !== this.speedUnit || !(Math.abs(v - this.speedNow) < 0.6)) { this.speedUnit = k; this.speedNow = Math.round(v); }
        const speed = isNaN(v) ? '-' : String(this.speedNow), gear = scene.gearText(d, scene.program(this.feed, this.shown.mode)), key = speed + '|' + gear + '|' + over;
        if (key === s.text) return;
        const old = s.text.split('|'), x = this.live.digits;
        s.text = key; this.digitsAt = now;
        if (old[0] !== speed) this.client.uniform(x.ref, 'u_s', [].concat.apply([], scene.layText(sc.speedFont, speed, sc.speedX, 3)), { type: 'vec3' });
        if (old[1] !== gear) this.set(x, 'u_g', scene.layText(sc.gearFont, gear, /\d/.test(gear) ? sc.gearX : sc.midX, 1)[0]);
        this.set(x, 'u_gc', c01(over ? s.scheme.hot : s.scheme.gear));
    }
    /** Redraws the text cells whose value changed, a few at a time so one tick never takes long. */
    texts(sc, now) {
        let n = 0;
        for (let i = 0; i < sc.cells.length && n < 3; i++) {
            const c = sc.cells[(i + (this.cellAt || 0)) % sc.cells.length];
            if (now - c.at < c.ms) continue;
            c.at = now;
            const k = c.key();
            if (k === c.last) continue;
            c.last = k; n++;
            this.art.clear(c.x, c.y, c.w, c.h);
            this.art.clip = [c.x, c.y, c.x + c.w, c.y + c.h];
            c.draw(this.art);
            this.art.clip = [0, 0, scene.W, scene.H];
            const x = c.x & ~3, w = Math.min(scene.W, c.x + c.w + 3 & ~3) - x;      // whole words a line (scene.js ALIGN); what is beside the cell goes along
            this.client.pixels(this.assets.art, [{ x, y: c.y, w, h: c.h }], this.art.rows(x, c.y, w, c.h));
        }
        this.cellAt = ((this.cellAt || 0) + 1) % sc.cells.length;
    }

    /* ---------- housekeeping ---------- */
    second() {
        this.rate = this.sent; this.sent = 0;
        if (this.preview && time() >= this.preview.until) this.preview = null;
        const L = this.feed.learnt, kept = this.ctx.settings.get('_boost') || {};
        if (L.bar && (L.full !== kept.full || !(Math.abs(L.bar - kept.bar) < 0.02))) this.ctx.settings.set('_boost', { bar: L.bar, full: L.full });
        this.feed.peaks(this.feed.car.data(), time());
        this.measure();
        const x = this.live.dial, now = time();
        if (x && x.clockAt && (Math.abs(Date.now() - now - x.wall) > 50 || now - x.clockAt > (x.glide.ends(EPS) ? CLOCK_OLD : CLOCK_OLDEST))) this.setClock(x.ref);
        this.refresh();
    }
    /** Every ten seconds while the revs move: how often the car sends them, and whether the app keeps up. In the log and on the settings page. */
    measure() {
        const c = this.count, s = (time() - c.at) / 1000;
        if (s < 10) return;
        this.revRate = c.revs / s > 2 ? Math.round(c.revs / s) : 0;
        if (this.revRate && !(time() - this.measuredAt < 60000)) {
            this.measuredAt = time();
            this.log.info('revs: ' + (c.revs / s).toFixed(1) + ' new values a second, ' + (c.ticks / s).toFixed(1) + ' updates a second of ' + Math.round(1000 / this.step) + ', longest pause ' + Math.round(c.late) + ' ms; read by asking: ' + this.feed.car.polled('statusEngineSpeed2'));
        }
        this.count = { revs: 0, ticks: 0, late: 0, at: time() };
        this.status();
    }
    /** The cluster service went away. Twice in a minute: send less often until the next start. */
    lost() {
        const now = time();
        this.states = {};
        this.drops = this.drops.filter((t) => now - t < 60000).concat([now]);
        if (this.drops.length >= 2 && !this.calm && !this.feed.drop()) { this.calm = true; this.log.warn('cluster-render went away twice in a minute: 20 updates a second from now on'); this.arm(); }
        this.status();
    }
    clock() {
        const z = tz.offset(this.get('timeZone')), d = new Date(Date.now() + (z === null ? -new Date().getTimezoneOffset() : z) * 60000);
        let h = d.getUTCHours();
        const m = d.getUTCMinutes(), half = this.get('clock') === '12h', end = half ? (h < 12 ? ' AM' : ' PM') : '';
        if (half) h = h % 12 || 12;
        return h + ':' + (m < 10 ? '0' : '') + m + end;
    }
    onStatus(fn) { this.statusFns.push(fn); }
    status() {
        const f = this.feed, n = Object.keys(this.live).length, up = Object.keys(this.states).filter((r) => this.states[r] === 'shown').length;
        const s = !this.client || !this.client.ready ? 'Waiting for Cluster Render (install it from the Store)'
            : f.drop() || f.hold() ? 'Waiting: the car is switching on or off' : !this.shown ? (this.want === 'off' ? "BMW's own cluster in this mode" : 'Waiting for the drive mode')
                : styles.MODE_NAMES[this.shown.mode] + ' · ' + styles.LOOKS[this.shown.look] + ' · ' + Math.min(up, n) + ' of ' + n + ' layers' + (this.revRate ? ' · revs ' + this.revRate + ' times a second' : '') + (this.calm ? ' · calm' : '');
        if (s === this.lastStatus) return;
        this.lastStatus = s;
        this.statusFns.forEach((fn) => fn(s));
    }
}

module.exports = Dash;
