'use strict';
/**
 * Checks the built app's logic without a car: node test/run.js  (run "node bench/server.js" or the build first, it
 * makes dist/artura_cluster). Works on Node 8.16.2, the car's version.
 *
 * The car's signals, its control units and cluster-render are small stand-ins here; everything else is the app.
 */
const assert = require('assert');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

const SRC = path.join(__dirname, '..', 'dist', 'artura_cluster', 'source', 'javascript');
const spec = require(path.join(SRC, 'kit', 'app-spec.json'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- stand-ins ---------- */
const units = { replies: {}, asked: [] };                  // 'ecu:22F40F' -> reply bytes (null: silence)
class FakeDiag {
    init() { return Promise.resolve(); }
    physical(ecu, sid, data, ms, accept) {
        assert(sid === 0x22 || sid === 0x01, 'only reads may be sent, not service ' + sid);
        const k = ecu + ':' + [sid].concat(data).map((b) => ('0' + b.toString(16)).slice(-2)).join('').toUpperCase();
        units.asked.push(k);
        const r = units.replies[k] || [0x7F, sid, 0x31];
        return Promise.resolve(accept(r) ? r : null);
    }
}
const clusters = [];
class FakeCluster extends EventEmitter {
    constructor() { super(); this.ready = true; this.n = 0; this.things = {}; this.count = {}; this.anims = []; this.uniforms = {}; this.of = {}; this.errors = []; this.sent = []; this.rects = 0; clusters.push(this); }
    _write() { return true; }
    op(k) { this.count[k] = (this.count[k] || 0) + 1; this._write(); }
    connect() {}
    close() {}
    need(ref, kind, what) { if (!this.things[ref] || this.things[ref].kind !== kind) this.errors.push(what + ' on ' + ref + ', no such ' + kind); }
    effect(o) {
        const ref = ++this.n; this.things[ref] = { kind: 'effect', o, binds: {} }; this.op('effect');
        if (this.list('effect').length > 10) this.errors.push('more than 10 layers');
        if (/\bu_(mvp|mv|m|v|p|normal)\b/.test(o.fs)) this.errors.push('a uniform name cluster-render keeps for itself');
        if (o.x < 0 || o.y < 0 || o.x + o.w > 1920 || o.y + o.h > 720) this.errors.push('layer off the panel');
        return ref;
    }
    asset(o) {
        const ref = ++this.n; this.things[ref] = { kind: 'asset', o }; this.op('asset');
        if (!(o.w >= 1 && o.w <= 2048 && o.h >= 1 && o.h <= 2048)) this.errors.push('asset of ' + o.w + ' x ' + o.h);
        const bytes = this.list('asset').reduce((s, a) => s + a.o.w * a.o.h * (a.o.format === 'r8' ? 1 : 4) * 2, 0);
        if (bytes > 16 * 1048576) this.errors.push('pixel memory over 16 MiB');
        if (this.list('asset').length > 16) this.errors.push('more than 16 assets');
        return ref;
    }
    list(kind) { return Object.keys(this.things).map((r) => this.things[r]).filter((t) => t.kind === kind); }
    pixels(ref, rects, px) {
        this.need(ref, 'asset', 'pixels'); this.op('pixels');
        const a = this.things[ref].o, bpp = a.format === 'r8' ? 1 : 4, want = (rects || [{ w: a.w, h: a.h }]).reduce((s, r) => s + r.w * r.h * bpp, 0);
        if (bpp === 1) (rects || [a]).forEach((r) => { if (r.w % 4) this.errors.push('a line of ' + r.w + ' bytes'); if (rects) { this.rects++; if (r.x % 4) this.errors.push('a piece from ' + r.x); } });
        if (px.length !== want) this.errors.push('pixels: ' + px.length + ' bytes, not ' + want);
    }
    bind(ref, name, asset) { this.need(ref, 'effect', 'bind'); this.need(asset, 'asset', 'bind'); this.op('bind'); }
    uniform(ref, name, v) { this.need(ref, 'effect', 'uniform'); if (v.some((x) => typeof x !== 'number' || !isFinite(x))) this.errors.push(name + ' = ' + v); this.uniforms[name] = v; this.of[ref + name] = v; this.sent.push({ ref, name, v, at: time.now() }); this.op('uniform'); }
    animate(ref, o) {
        this.animId = (this.animId || 0) + 1;
        this.need(ref, 'effect', 'animate'); this.op('animate');
        o.keys.forEach((k) => { if ([2, 4, 5].indexOf(k.length) < 0 || k.some((x) => typeof x !== 'number' || !isFinite(x))) this.errors.push('animate ' + JSON.stringify(o)); });
        if (!(o.keys[o.keys.length - 1][0] > o.keys[0][0])) this.errors.push('an animation of ' + o.name + ' that lasts 0 ms: the cluster never plays it');
        this.anims.push({ ref, o }); return o.anim || this.animId;
    }
    stop(ref) { this.need(ref, 'effect', 'stop'); this.op('stop'); }
    drop(ref) { if (!this.things[ref]) this.errors.push('drop of ' + ref); delete this.things[ref]; this.op('drop'); }
}
const load = Module._load;
Module._load = function (req) {
    if (/readonly-diag$/.test(req)) return { ReadOnlyDiag: FakeDiag };
    if (/cluster_render_client$/.test(req)) return { ClusterRender: FakeCluster };
    return load.apply(this, arguments);
};
const Feed = require(path.join(SRC, 'feed.js')), Dash = require(path.join(SRC, 'dash.js')), time = require(path.join(SRC, 'clock.js'));
const scene = require(path.join(SRC, 'scene.js')), styles = require(path.join(SRC, 'styles.js')), gauges = require(path.join(SRC, 'gauges.js')), options = require(path.join(SRC, 'options.js')), tz = require(path.join(SRC, 'tz.js'));

/** A start of the app's parts: feed(iface, field, value) is a signal from the car; saved: settings in the file. */
function start(saved) {
    const subs = {}, errors = [], values = Object.assign({}, saved), fns = [];
    const stock = {};
    spec.settings.forEach((s) => { stock[s.key] = s; });
    const ctx = {
        spec, log: { info() {}, warn() {}, debug() {}, error: (e) => errors.push(String(e)) },
        signals: { watch: (iface, inst, handlers) => { (subs[iface] = subs[iface] || []).push(handlers); return Promise.resolve({ iface }); } },
        settings: {
            item: (k) => stock[k], get: (k) => (k in values ? values[k] : stock[k] ? stock[k].default : undefined),
            set: (k, v) => { values[k] = v; fns.forEach((f) => f(k)); }, onChange: (f) => fns.push(f),
        },
    };
    const feed = (iface, field, v) => { assert((subs[iface] || []).some((h) => h[field]), 'nobody listens to ' + iface + '.' + field); subs[iface].forEach((h) => { if (h[field]) h[field](v); }); };
    return { ctx, errors, feed, values };
}
const FES = 'de.bmw.infotainment.drivingexcitement.FES', CDS = 'de.bmw.infotainment.vehicle.CDS', MD = 'de.bmw.infotainment.misc.MDrive', VC = 'de.bmw.infrastructure.VehicleCondition';
const drive = (s, n) => s.feed(FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: n });
const rpm = (s, n) => s.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(n * 4) });
const oil = (s, c) => s.feed(CDS, 'statusEngineTemperature', { temperatureEngineDrive: 90 + 48, temperatureEngineOilDrive: c + 48 });
const dash = (saved) => { const s = start(Object.assign({ demo: 'off' }, saved)); s.dash = new Dash(s.ctx); s.dash.start(); s.cr = clusters[clusters.length - 1]; s.cr.emit('ready'); return s; };
const clean = (s) => { s.dash.stop(); clearInterval(s.dash.feed.unitTimer); assert.deepStrictEqual(s.errors, []); assert.deepStrictEqual(s.cr.errors, []); };

/* ---------- the checks ---------- */
const tests = {
    'every setup uses settings and values that exist': () => {
        styles.SETUPS.forEach((s) => {
            assert.deepStrictEqual(Object.keys(s.set).sort(), styles.COVERS.slice().sort(), s.id);
            Object.keys(s.set).forEach((k) => {
                const o = options[k], v = s.set[k];
                assert(o, s.id + ': no setting ' + k);
                assert(o.type === 'bool' ? typeof v === 'boolean' : o.options.some((x) => x[0] === v), s.id + ': ' + k + ' = ' + v);
            });
        });
    },
    'every option has a valid default, and no key is used twice': () => {
        Object.keys(options).forEach((k) => {
            const o = options[k];
            assert(!spec.settings.some((s) => s.key === k), k + ' is in app.json too');
            assert(o.type === 'bool' ? typeof o.default === 'boolean' : o.type === 'choice' ? o.options.some((x) => x[0] === o.default) : o.steps.indexOf(o.default) >= 0, k);
        });
    },
    'a change of colours keeps the picture; settings read as they are used build nothing': async () => {
        const s = dash({ sweep: false }); drive(s, 1); rpm(s, 2000); let drawn = 0, built = 0;
        const clear = s.dash.art.clear, build = s.dash.build; s.dash.art.clear = function (x, y, w) { if (w === 1920) drawn++; return clear.apply(this, arguments); }; s.dash.build = function () { built++; return build.apply(this, arguments); };
        s.dash.ctx.settings.set('bright', 85); s.dash.ctx.settings.set('colourSport', 'teal'); assert.strictEqual(built, 2); assert.strictEqual(drawn, 0); assert.strictEqual(s.dash.shown.colour, 'teal');
        ['boostFx', 'gFlip', 'bcReset'].forEach((k) => s.dash.ctx.settings.set(k, !s.dash.get(k))); assert.strictEqual(built, 2);
        s.dash.ctx.settings.set('colourSport', 'm'); assert.strictEqual(drawn, 1, 'the M stripes are in the picture');
        clean(s);
    },
    'a changed picture is sent in bands, and the cluster ends up with the same one': () => {
        const s = dash({ sweep: false }), art = s.dash.art, copy = Buffer.from(art.px); let bytes = 0, whole = 0;
        const l = { have: true, image: copy }; s.dash.assets.art = 1; s.cr.layers = new Map([[1, l]]); s.cr.things[1] = { kind: 'asset', o: { w: 1920, h: 720, format: 'r8' } };
        s.cr.pixels = (ref, rects, px) => { bytes += px.length; if (!rects) { whole++; px.copy(copy); return; } assert(rects.length <= 15); let o = 0; rects.forEach((r) => { assert(!(r.x % 4) && !(r.w % 4)); for (let y = 0; y < r.h; y++, o += r.w) px.copy(copy, (r.y + y) * 1920 + r.x, o, o + r.w); }); };
        art.line(301, 100, 477, 131, 3, 2); art.circle(1500, 600, 21, 3); s.dash.picture(); assert(!whole && bytes < 30000, bytes + ' bytes'); assert(copy.equals(art.px));
        bytes = 0; s.dash.picture(); assert.strictEqual(bytes, 0);
        for (let i = 0; i < 20; i++) art.line(100, 20 + i * 30, 1800, 20 + i * 30, 2, 2); s.dash.picture(); assert.strictEqual(whole, 1); assert(copy.equals(art.px));
        s.dash.assets = {}; s.dash.stop(); clearInterval(s.dash.feed.unitTimer);
    },
    'held between two states the dash runs on, and is drawn anew after': async () => {
        const s = dash({ sweep: false, yellowBefore: 1000 }); drive(s, 1); rpm(s, 2000); await sleep(60);
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 8 }); s.dash.ctx.settings.set('yellowBefore', 500); assert(s.dash.shown);
        const n = s.cr.sent.length; rpm(s, 4000); await sleep(80); assert(s.cr.sent.slice(n).some((m) => m.name === 'u_path'), 'the needle stands still');
        assert(s.dash.stale); s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 10 }); assert(!s.dash.stale); clean(s);
    },
    'nothing is asked while nothing shows it': async () => {
        const s = dash({ sweep: false, panelSport: 'perf', lookComfort: 'off', read1: 'intake', show48: true }); drive(s, 1); assert(s.dash.feed.needs.indexOf('intake') >= 0); assert(s.dash.feed.dashOn);
        s.dash.apply({ rightSport: 'off' }); assert(s.dash.feed.needs.indexOf('intake') < 0 && s.dash.feed.needs.indexOf('b48') < 0);
        drive(s, 4); assert.deepStrictEqual(s.dash.feed.needs, []); assert(!s.dash.feed.dashOn); clean(s);
    },
    'the speed keeps its number while it wavers about a half': () => {
        const s = dash({ sweep: false, units: 'metric' }); drive(s, 1); const d = s.dash, seen = [];
        [60.45, 60.52, 60.48, 60.55, 60.62, 60.55, 60.45, 60.39].forEach((v) => { d.digits(d.shown, { speed: v }, false, 0); seen.push(d.speedNow); });
        assert.deepStrictEqual(seen, [60, 60, 60, 60, 61, 61, 61, 60]); d.digits(d.shown, {}, false, 0); assert(/^-/.test(d.shown.text)); d.digits(d.shown, { speed: 12 }, false, 0); assert(/^12/.test(d.shown.text)); clean(s);
    },
    'full boost: learning again forgets what is saved too': () => {
        const s = dash({ _boost: { bar: 2, full: true } }), f = s.dash.feed; assert.strictEqual(f.boostTop(), 2);
        f.forgetBoost(); assert.strictEqual(f.boostTop(), 1.2); assert.deepStrictEqual(s.values._boost, { bar: 0, full: false }); clean(s);
    },
    'oil pressure and the other engine values: read, turned into the shown unit, judged': async () => {
        units.asked.length = 0;
        units.replies = { '18:224436': [0x62, 0x44, 0x36, 0x13, 0x88], '18:0133': [0x41, 0x33, 100], '18:225889': [0x62, 0x58, 0x89, 0x0D, 0x9A], '18:22554C': [0x62, 0x55, 0x4C, 8], '18:225811': [0x62, 0x58, 0x11, 80],
            '18:2259D4': [0x62, 0x59, 0xD4, 0x33, 0x70], '18:225896': [0x62, 0x58, 0x96, 0x1E, 0xD3], '18:225656': [0x62, 0x56, 0x56, 0x24, 0x00], '18:2258F3': [0x62, 0x58, 0xF3, 0x16, 0xA8], '18:224AB0': [0x62, 0x4A, 0xB0, 0xC8, 0x00] };
        const s = dash({ units: 'metric', bar1: 'oilPress', bar2: 'lambda', bar3: 'knock', bar4: 'oilLevel', read1: 'chargeAir', read2: 'exhaust', panelSport: 'list', list1: 'fuelFlow', list2: 'lowFuel', list3: 'boostTarget' }); drive(s, 1); rpm(s, 3000);
        await sleep(1300);
        const f = s.dash.feed, u = { system: 'metric', power: 'kw', press: 'bar' }, r = (id) => gauges.read(id, f, (k) => s.dash.get(k), u), say = (id) => r(id).text + ' ' + r(id).unit;
        assert.deepStrictEqual(['oilPress', 'lambda', 'knock', 'oilLevel', 'chargeAir', 'exhaust', 'fuelFlow', 'lowFuel', 'boostTarget'].map(say), ['4.0 bar', '0.85 ', '3.0 °', '0.8 L', '35 °C', '516 °C', '39.6 L/h', '5.8 bar', '1.0 bar']);
        assert.strictEqual(r('oilPress').state, 'ok'); assert.strictEqual(r('knock').state, 'warn');
        f.put('oilAbs', 150); assert.strictEqual(r('oilPress').state, 'hot'); rpm(s, 0); assert.strictEqual(r('oilPress').state, 'ok', 'no pressure with the engine off is no fault');
        clean(s);
    },
    'xDrive: the split the car says, else worked out from the transfer case': async () => {
        const B = 'de.bmw.infrastructure.analytics.BasicDataSet', K = 'valueDistributionLongitudinalTorqueRearAxisFrontAxis', Q = 'qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis';
        units.asked.length = 0; units.replies = { '25:22DB32': [0x62, 0xDB, 0x32, 0x04, 0xB0, 0, 0x20] };                 // 300 Nm in front
        const s = dash({ sweep: false, read1: 'xdrive', read2: 'frontNm' }), f = s.dash.feed, say = () => gauges.read('xdrive', f, (k) => s.dash.get(k), s.dash.units()).text; drive(s, 1);
        rpm(s, 3000); await sleep(200); assert.strictEqual(f.num('frontNm'), 300); assert.strictEqual(say(), '--', 'without the engine\'s torque there is no share');
        f.car.data = ((d) => () => Object.assign({}, d(), { torque: 400, gear: 4 }))(f.car.data.bind(f.car)); f._front(300); assert.strictEqual(say(), '44:56'); f._front(-2); assert.strictEqual(say(), '0:100');
        // what the car says itself wins; 0, 65535 or an invalid qualifier count for nothing
        [[0, 2], [65535, 2], [7000, 1]].forEach((x) => { s.feed(B, 'basicDataSet', { [K]: x[0], [Q]: x[1] }); assert.strictEqual(say(), '0:100'); });
        s.feed(B, 'basicDataSet', { [K]: 6200, [Q]: 2 }); assert.strictEqual(say(), '38:62');
        clean(s);
    },
    'parked, the bars are filled in every drive mode, also if the cluster misses every glide': async () => {
        const s = dash({ sweep: false, bar1: 'oil', bar2: 'water', bar3: 'trans', bar4: 'boost' }), seen = {}; oil(s, 95); rpm(s, 0);
        for (const code of [4, 1, 2, 3, 7, 4, 1]) {
            drive(s, code); const x = s.dash.live.bars, ids = s.dash.shown.sc.bars.ids;
            const want = ids.map((id) => gauges.read(id, s.dash.feed, (k) => s.dash.get(k), s.dash.units()).frac), got = s.cr.of[x.ref + 'u_val'];       // the plain value alone, no animation
            assert(got, 'mode ' + code + ': the level was never set'); assert(want[0] > 0.3); want.forEach((v, i) => assert(Math.abs(got[i] - v) < 0.01, 'mode ' + code + ', bar ' + (i + 1) + ': ' + got[i] + ', not ' + v));
            seen[x.ref] = true; await sleep(60);
        }
        // a new value glides, and once it rests it is there as a plain value too, sent one time
        const x = s.dash.live.bars; oil(s, 120); await sleep(150); const a = s.cr.anims.filter((q) => q.ref === x.ref && q.o.name === 'u_val').pop().o.keys;
        assert(a.length === 3 && a[2][0] - a[1][0] >= 300 && a[2][1] === a[1][1], 'the end is held: ' + JSON.stringify(a));
        await sleep(700); assert.strictEqual(s.cr.of[x.ref + 'u_val'][0], a[1][1]);
        const n = s.cr.sent.filter((m) => m.name === 'u_val').length; await sleep(500); assert.strictEqual(s.cr.sent.filter((m) => m.name === 'u_val').length, n);
        clean(s);
    },
    'the shift lights end empty after a pull, also if the cluster misses the last glide': async () => {
        const s = dash({ redline: 7000, shiftBefore: 300, shiftFrom: 2000, sweep: false }); drive(s, 2); oil(s, 95); const ref = s.dash.live.lamps.ref;
        for (let i = 0; i < 12; i++) { rpm(s, 4500 + i * 150); await sleep(40); } await sleep(1000); assert(s.cr.of[ref + 'u_val'][0] > 0.6, 'at rest: ' + s.cr.of[ref + 'u_val']);
        for (let i = 0; i < 6; i++) { rpm(s, 6000 - i * 900); await sleep(40); } await sleep(1300); assert.strictEqual(s.cr.of[ref + 'u_val'][0], 0); clean(s);
    },
    'the control-unit reads a value needs are in app.json': () => {
        const have = spec.config.units.map((u) => u.name);
        Object.keys(gauges.LIST).forEach((id) => gauges.needs([id]).forEach((n) => assert(have.indexOf(n) >= 0, id + ' needs ' + n)));
    },
    'units': () => {
        const us = { system: 'us', power: 'hp', press: 'psi' }, uk = { system: 'uk', power: 'ps', press: 'bar' }, eu = { system: 'metric', power: 'kw', press: 'bar' };
        const t = (k, v, u) => gauges.text(k, v, u).join(' ');
        assert.strictEqual(t('temp', 100, us), '212 °F'); assert.strictEqual(t('temp', 100, uk), '100 °C');
        assert.strictEqual(t('press', 1, us), '15 psi'); assert.strictEqual(t('press', 2.44, eu), '2.4 bar');
        assert.strictEqual(t('speed', 160.9344, uk), '100 mph'); assert.strictEqual(t('speed', 160.9, eu), '161 km/h');
        assert.strictEqual(t('power', 100, us), '134 hp'); assert.strictEqual(t('power', 100, uk), '136 PS');
        assert.strictEqual(t('torque', 500, us), '369 lb-ft'); assert.strictEqual(t('torque', 500, uk), '500 Nm');
        assert.strictEqual(t('time', 65.9, us), '1:05 h'); assert.strictEqual(t('temp', null, us), '-- °F');
        assert.strictEqual(t('temp', -0.4, eu), '0 °C');
    },
    'drive modes on the wire and by name': () => {
        [[7, 'eco'], [4, 'comfort'], [1, 'sport'], [2, 'plus'], [3, 'individual'], ['SPORT_PLUS', 'plus'], ['SPORT_INDIVIDUAL', 'individual'], ['ECO_PRO', 'eco'], ['4', 'comfort'], [0, null], [255, null], [null, null]]
            .forEach((x) => assert.strictEqual(Feed.modeOf(x[0]), x[1], String(x[0])));
    },
    'an M car: its engine mode counts while the drive mode is stuck on Comfort': async () => {
        const s = dash(), f = s.dash.feed;
        s.feed(MD, 'controlDisplayMSystems', { controlDisplayEngineMode: 3 });
        assert.strictEqual(f.mode, 'plus');
        drive(s, 4); assert.strictEqual(f.mode, 'plus');
        s.feed(MD, 'controlDisplayMSystems', { controlDisplayEngineMode: 1 });
        assert.strictEqual(f.mode, 'comfort');
        clean(s);
    },
    'each drive mode, look, panel and colour builds within the limits': async () => {
        const s = dash({ show48: true, shiftRow: true }); rpm(s, 2000);
        const modes = { 7: 'eco', 4: 'comfort', 1: 'sport', 2: 'plus', 3: 'individual' };
        Object.keys(modes).forEach((n) => { drive(s, Number(n)); assert.strictEqual(s.dash.shown.mode, modes[n]); assert(s.cr.list('effect').length <= 10); });
        drive(s, 3);
        Object.keys(styles.LOOKS).filter((l) => l !== 'off').forEach((l) => Object.keys(styles.PANELS).forEach((p) => [[false, false], [true, false], [false, true]].forEach((x) => {
            s.dash.apply({ lookIndividual: l, panelIndividual: p, cameraNotch: x[0], keepStrip: x[1] });
            assert.strictEqual(s.dash.shown.look, l); assert(s.cr.list('effect').length <= 10, l + ' ' + p);
        })));
        Object.keys(styles.SCHEMES).forEach((c) => s.dash.apply({ colourIndividual: c }));
        ['look', 'speed', 'gear', 'power', 'shift', 'minimal'].forEach((centre) => Object.keys(styles.LOOKS).filter((l) => l !== 'off').forEach((l) => [false, true].forEach((cam) => {
            s.dash.apply({ lookIndividual: l, panelIndividual: 'bars', cameraNotch: cam, centre });
            assert.strictEqual(s.dash.shown.look, l); assert(s.cr.list('effect').length <= 10, centre + ' ' + l);
        })));
        Object.keys(gauges.LIST).forEach((id) => s.dash.apply({ bar1: id, bar4: id, read1: id, list5: id, panelIndividual: 'list' }));
        s.dash.apply({ bar1: 'off', bar2: 'off', bar3: 'off', bar4: 'off', read1: 'off', read2: 'off', list1: 'off' });
        assert(!s.dash.live.bars);
        clean(s);
    },
    'a text that is redrawn leaves the picture around it whole': async () => {
        const s = dash({ show48: true, fuelRow: 'on' }); rpm(s, 2000); drive(s, 3);
        const bad = {}, art = s.dash.art, check = (what) => {
            const before = Buffer.from(art.px);
            s.dash.shown.sc.cells.forEach((c) => {
                art.clear(c.x, c.y, c.w, c.h); art.clip = [c.x, c.y, c.x + c.w, c.y + c.h]; c.draw(art); art.clip = [0, 0, 1920, 720];
                if (!art.px.equals(before)) { bad[c.id] = what; before.copy(art.px); }
            });
        };
        Object.keys(styles.LOOKS).filter((l) => l !== 'off').forEach((l) => Object.keys(styles.PANELS).forEach((p) => [[false, false], [true, false], [false, true]].forEach((x) => ['gear', 'speed'].forEach((big) => {
            s.dash.apply({ lookIndividual: l, panelIndividual: p, cameraNotch: x[0], keepStrip: x[1], centre: big });
            check([l, p].concat(x, big).join(' '));
        }))));
        Object.keys(gauges.LIST).forEach((id) => { s.dash.apply({ panelIndividual: 'list', bar1: id, bar2: id, bar3: id, bar4: id, read1: id, read2: id, list1: id, list2: id, list3: id, list4: id, list5: id }); check('all slots ' + id); });
        assert.deepStrictEqual(bad, {});
        clean(s);
    },
    'fuel and range under the left line: what is missing, all or nothing': async () => {
        const s = dash(); rpm(s, 900); drive(s, 1);
        const has = (o) => { s.dash.apply(o); const c = s.dash.shown.sc.cells.map((x) => x.id); return ['fuelRow', 'rangeRow'].filter((i) => c.indexOf(i) >= 0).join(); };
        assert.strictEqual(has({ bar4: 'fuel', read1: 'range' }), ''); assert.strictEqual(has({ bar4: 'boost', read2: 'fuel' }), 'fuelRow'); assert.strictEqual(has({ bar4: 'fuel', read2: 'trans' }), '');
        assert.strictEqual(has({ read1: 'trans' }), 'rangeRow'); assert.strictEqual(has({ panelSport: 'trip' }), '');
        assert.strictEqual(has({ bar4: 'boost', panelSport: 'tyres' }), 'fuelRow,rangeRow');
        assert.strictEqual(has({ fuelRow: 'off' }), ''); assert.strictEqual(has({ fuelRow: 'on', bar4: 'fuel' }), 'fuelRow,rangeRow');
        // the cells: lit from the left as far as the tank is full, yellow and red as it empties
        const row = () => { const c = s.dash.shown.sc.cells.find((x) => x.id === 'fuelRow'), y = c.y + 12, out = []; s.dash.art.clear(c.x, c.y, c.w, c.h); c.draw(s.dash.art); for (let i = 0; i < 10; i++) { const p = s.dash.art.px[y * 1920 + c.x + 2 + i * 20 + 4]; out.push((p & 15) > 12 ? p >> 4 : -1); } return out; };
        const tank = (pct) => { s.dash.feed.put('fuelL', pct / 100 * s.dash.get('tankLitres')); return row(); }, lit = (n, pal) => Array.from({ length: 10 }, (x, i) => (i < n ? pal : -1));
        assert.deepStrictEqual(tank(100), lit(10, 2)); assert.deepStrictEqual(tank(50), lit(5, 2)); assert.deepStrictEqual(tank(18), lit(2, 6)); assert.deepStrictEqual(tank(10), lit(1, 4)); assert.deepStrictEqual(tank(0), lit(0, 2));
        clean(s);
    },
    "BMW's own: our layers go, and come back with the next mode": async () => {
        const s = dash({ lookEco: 'off' }); drive(s, 7);
        assert.strictEqual(s.cr.list('effect').length, 0);
        drive(s, 1); assert(s.cr.list('effect').length >= 5);
        drive(s, 7); assert.strictEqual(s.cr.list('effect').length + s.cr.list('asset').length, 0);
        clean(s);
    },
    'nothing is made while the car switches on or off': async () => {
        const s = dash(); s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 3 }); drive(s, 4);
        assert.strictEqual(s.cr.list('effect').length, 0, 'made while off');
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 8 });
        assert.strictEqual(s.cr.list('effect').length, 0, 'made while starting');
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 10 });
        const n = s.cr.list('effect').length; assert(n >= 5, 'on: ' + n);
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 8 });
        assert.strictEqual(s.cr.list('effect').length, n, 'kept through a restart');
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 2 });
        assert.strictEqual(s.cr.list('effect').length, 0, 'gone when off');
        clean(s);
    },
    'the redline is lower while the oil is cold': async () => {
        const s = dash({ redline: 7000 }), at = (c) => { oil(s, c); return s.dash.redline(); }; drive(s, 1); rpm(s, 1000);
        assert.strictEqual(at(20), 5000);
        let last = 5000, steps = 0;
        for (let c = 21; c <= 77; c++) { const v = at(c); assert(v >= last && v - last <= 250, c + ' °C: ' + last + ' to ' + v); if (v !== last) steps++; last = v; }
        assert.strictEqual(last, 7000); assert.strictEqual(steps, 8); assert.strictEqual(at(90), 7000);
        // a temperature that wavers doesn't redraw the dial each time
        for (let c = 40; c < 60; c++) { at(c); const a = at(c + 1), b = at(c), d = at(c + 1); assert(a === b && b === d, 'flips at ' + c); }
        clean(s);
    },
    'yellow before the redline, stripes past the fuel cutoff; the cold moves yellow and red, not the cutoff': async () => {
        const s = dash({ redline: 7000, sweep: false }); rpm(s, 1000); oil(s, 95);
        const on = () => { s.dash.refresh(); return ['u_yel', 'u_red', 'u_cut'].map((u) => Math.round(s.cr.of[s.dash.live.dial.ref + u][0] * s.dash.scaleMax())); };
        [1, 2, 3, 4, 7].forEach((m) => { drive(s, m); assert.deepStrictEqual(on(), [6000, 7000, 7200], 'mode ' + m); });
        oil(s, 20); assert.deepStrictEqual(on(), [4000, 5000, 7200]); oil(s, 95);
        s.dash.apply({ yellowBefore: 0, cutPast: 500 }); assert.deepStrictEqual(on(), [7000, 7000, 7500]);
        s.dash.apply({ redline: 7750, cutPast: 1000 }); assert.deepStrictEqual(on(), [7750, 7750, 8750]); assert.strictEqual(s.dash.scaleMax(), 9000);
        s.dash.apply({ cutPast: -1 }); assert(on()[2] > s.dash.scaleMax(), 'still striped');
        clean(s);
    },
    'the normal temperatures sit in the middle of the bar, and are never yellow': async () => {
        const s = dash({ units: 'us' }), f = s.dash.feed, get = (k) => s.dash.get(k), u = () => s.dash.units(), bar = (id) => gauges.read(id, f, get, u());
        const warm = (o, w) => s.feed(CDS, 'statusEngineTemperature', { temperatureEngineDrive: w + 48, temperatureEngineOilDrive: o + 48 });
        warm(108, 109); ['oil', 'coolant'].forEach((id) => { const b = bar(id); assert(Math.abs(b.frac - 0.5) < 0.02, id + ' ' + b.frac); assert.strictEqual(b.state, 'ok'); });
        warm(113, 113); assert.strictEqual(bar('coolant').state, 'ok'); assert.strictEqual(bar('coolant').text, '235'); assert.strictEqual(bar('oil').frac.toFixed(2), '0.54');
        warm(114, 114); assert.strictEqual(bar('coolant').state, 'warn'); warm(114, 117); assert.strictEqual(bar('coolant').state, 'hot');
        // any pair picked: the bar only ever rises with the temperature, from empty to full
        [[85, 95], [115, 95], [115, 125], [104.5, 113]].forEach((p) => {
            s.dash.apply({ normOilLo: p[0], normOilHi: p[1] });
            let last = -1; for (let c = 40; c <= 150; c++) { warm(c, 90); const v = bar('oil').frac; assert(v > last && v >= 0 && v <= 1, p + ': ' + c + ' ' + v); last = v; }
            assert.strictEqual(last, 1);
        });
        clean(s);
    },
    'past the shift point everything flashes, and stops when the revs fall': async () => {
        const s = dash({ redline: 7000, shiftBefore: 300, sweep: false }); drive(s, 2); oil(s, 95);
        const mine = () => s.cr.anims.filter((a) => a.o.name === 'u_flash').map((a) => a.o), stops = () => s.cr.count.stop || 0;
        rpm(s, 6000); assert.strictEqual(mine().length, 0);
        rpm(s, 6800); assert(s.dash.flashing, 'at once, not at the next tick');
        for (let i = 0; i < 8; i++) { rpm(s, 6750 + i); await sleep(25); }
        // one message a layer, then the cluster keeps the time: lit first, on and off for 4 frames each
        assert.strictEqual(mine().length, 2); mine().forEach((o) => assert(o.loop && o.keys[4][0] === 133 && o.keys[0][1] > o.keys[2][1], JSON.stringify(o)));
        const n = stops(); rpm(s, 3000); assert(!s.dash.flashing); assert.strictEqual(stops() - n, 2);
        // a layer made anew meanwhile flashes too; without animations it is done in steps
        rpm(s, 6800); const k = mine().length; s.dash.apply({ lookPlus: 'senna' }); await sleep(60); assert(mine().length >= k + 1);
        s.dash.noRamp = 3; s.dash.steps(); const seen = {}; for (let i = 0; i < 16; i++) { rpm(s, 6800); await sleep(20); seen[s.cr.uniforms.u_flash[0]] = true; } assert(seen[0] && seen[1]);
        clean(s);
    },
    "BMW's gear letter shows through unless it is hidden, and its strip wins over that": async () => {
        const s = dash({ sweep: false }); drive(s, 1);
        const hole = (o) => { s.dash.apply(o); return s.dash.shown.sc.hole.join(); };
        const back = () => s.cr.list('effect').map((l) => l.opts && l.opts.fs || l.fs || '').join();
        assert.strictEqual(hole({}), '1380,660,1460,720'); const open = back();
        assert.strictEqual(hole({ hideGear: true }), '-2,-2,-1,-1'); if (open.replace(/,/g, '')) assert.notStrictEqual(back(), open, 'the backdrop is redrawn');
        assert.strictEqual(hole({ hideGear: true, keepStrip: true }), '0,660,1920,720');
        assert.strictEqual(hole({ hideGear: false, keepStrip: false }), '1380,660,1460,720');
        clean(s);
    },
    'any right panel fits any look': async () => {
        const s = dash({ sweep: false, show48: true, fuelRow: 'on' }), bad = []; drive(s, 3); rpm(s, 3000);
        s.feed('de.bmw.infotainment.vehicle.TPMS', 'statusTyrePressure', { actualValuePressureTyreFLH: 24, actualValuePressureTyreFRH: 24, actualValuePressureTyreRLH: 26, actualValuePressureTyreRRH: 26 });
        Object.keys(styles.LOOKS).filter((l) => l !== 'off').forEach((l) => Object.keys(styles.RIGHTS).forEach((r) => [[false, false], [true, false], [false, true]].forEach((x) => {
            s.dash.apply({ lookIndividual: l, rightIndividual: r, cameraNotch: x[0], keepStrip: x[1] });
            const sc = s.dash.shown.sc, art = s.dash.art, name = [l, r].concat(x).join(' '), cells = sc.cells.filter((c) => c.x > 1200);
            assert.strictEqual(!!sc.bars, r !== 'off', name); assert(s.cr.list('effect').length <= 10, name);
            cells.forEach((c, i) => cells.slice(i + 1).forEach((d) => { if (c.x < d.x + d.w && d.x < c.x + c.w && c.y < d.y + d.h && d.y < c.y + c.h) bad.push(name + ': ' + c.id + ' on ' + d.id); }));
            const before = Buffer.from(art.px);
            cells.forEach((c) => { art.clear(c.x, c.y, c.w, c.h); art.clip = [c.x, c.y, c.x + c.w, c.y + c.h]; c.draw(art); art.clip = [0, 0, 1920, 720]; if (!art.px.equals(before)) { bad.push(name + ': ' + c.id + ' cuts the picture'); before.copy(art.px); } });
        })));
        assert.deepStrictEqual(bad, []);
        const ids = (o) => { s.dash.apply(o); return s.dash.shown.sc.cells.map((c) => c.id); };
        assert(ids({ lookIndividual: 's750', rightIndividual: 'boxes', cameraNotch: false, keepStrip: false }).indexOf('box0') >= 0); assert(ids({ rightIndividual: 'look' }).indexOf('carFL') < 0);
        clean(s);
    },
    'a sprint is timed from standstill to 60 mph or 100 km/h, and only a whole one': async () => {
        const s = dash({ sweep: false, units: 'us' }), f = s.dash.feed, run = (list) => list.forEach((x) => f._sprint(x[1], x[0])), now = () => [f.num('sprint'), f.num('sprintBest')].map((v) => (v === null ? null : Math.round(v * 100) / 100));
        // steady: 0 to 120 km/h in 6 s, a value every 100 ms; 60 mph is 96.56 km/h
        const pull = (t0, k) => { const o = [[t0 - 100, 0], [t0, 0]]; for (let i = 1; i <= 60; i++) o.push([t0 + i * 100 * k, i * 2]); return o; };
        assert.deepStrictEqual(now(), [null, null]); run(pull(10000, 1)); assert.deepStrictEqual(now(), [4.83, 4.83]);
        run(pull(60000, 1.5)); assert.deepStrictEqual(now(), [7.24, 4.83], 'the best stays');
        run([[90000, 50], [90100, 90], [90200, 110]]); assert.deepStrictEqual(now(), [7.24, 4.83], 'a rolling start does not count');
        run([[100000, 0], [100100, 5], [103000, 80], [103100, 120]]); assert.deepStrictEqual(now(), [7.24, 4.83], 'nor one with a gap');
        // the revs' own samples repeat the last speed: no new speed for a second, or a jump off the line, is no run
        const rep = (a, b, v) => { const o = []; for (let t = a; t < b; t += 40) o.push([t, v]); return o; };
        run([[110000, 0]].concat(rep(110040, 111100, 0), [[111100, 40], [111200, 60], [112000, 100]])); run([[120000, 0], [120100, 4], [120200, 8]].concat(rep(120240, 122000, 8), [[122000, 70], [122500, 100]]));
        assert.deepStrictEqual(now(), [7.24, 4.83], 'the speed went missing'); run([].concat.apply([], pull(130000, 1).map((x) => [x, [x[0] + 40, x[1]], [x[0] + 80, x[1]]]))); assert.deepStrictEqual(now(), [4.83, 4.83], 'repeats change nothing');
        run(pull(140000, 1).slice(0, 30)); f.resetTrip(); run([[143100, 120]]); assert.deepStrictEqual(now(), [null, null], 'demo to live: not one run');
        run(pull(150000, 1)); s.dash.apply({ units: 'metric' }); f._sprint(0, 190000); assert.deepStrictEqual(now(), [null, null], 'another distance'); run(pull(200000, 1)); assert.strictEqual(now()[0], 5, 'to 100 km/h');
        f.resetPeaks(); assert.deepStrictEqual(now(), [null, null]); clean(s);
    },
    'the new values read what the car sends': async () => {
        const s = dash({ units: 'us', tankLitres: 59 }), f = s.dash.feed, u = s.dash.units(), say = (id) => { const r = gauges.read(id, f, (k) => s.dash.get(k), u); return r.text + r.unit; };
        assert.strictEqual(say('engineLoad'), '--%'); assert.strictEqual(say('fuelVol'), '--gal');
        f.put('powerPct', 40); f.put('fuelL', 37.85); f.g = { lat: 0, long: -0.5 }; f.peak = { accel: 0.41, brake: 0.93, rpm: 6512 };
        assert.deepStrictEqual(['engineLoad', 'fuelVol', 'gBrake', 'gAccel', 'peakAccel', 'peakBrake', 'peakRpm'].map(say), ['40%', '10gal', '0.50g', '0.00g', '0.41g', '0.93g', '6512rpm']);
        clean(s);
    },
    'the 720S, Senna and 750S looks: their own parts, whatever is picked': async () => {
        const s = dash({ sweep: false, shiftStyle: 'blocks' }); drive(s, 3); rpm(s, 3000);
        const ids = () => s.dash.shown.sc.cells.map((c) => c.id), look = (o) => { s.dash.apply(o); return s.dash.shown.sc; };
        s.dash.apply({ colourIndividual: 'own' });
        look({ lookIndividual: 's720' }); assert.strictEqual(s.dash.shown.colour, 'mclaren'); assert(ids().indexOf('carFL') >= 0); assert(!s.dash.live.lamps, 'the round 720S dial has none of its own');
        assert(/N = 3\.0/.test(look({ lookIndividual: 'senna' }).lamps.fs), 'three whole blocks'); assert(ids().indexOf('box0') >= 0);
        assert(/N = 15\.0/.test(look({ shiftStyle: 'gt' }).lamps.fs), 'outside in: the small ones');
        assert(look({ lookIndividual: 's750', shiftStyle: 'blocks' }).strip.art); assert.strictEqual(s.dash.shown.colour, 'silver');
        const d = s.cr.things[s.dash.live.dial.ref]; assert.strictEqual(d.o.z, 21, 'over the numbers it turns black');
        // every slot empty, then the rev counter still runs in each
        ['s720', 'senna', 's750'].forEach((l) => { const o = { lookIndividual: l }; styles.SLOTS.forEach((k) => { o[k] = 'off'; }); assert(!look(o).bars, l); });
        clean(s);
    },
    'the shift lights start where set, before the shift point': async () => {
        const at = async (o, r) => { const s = dash(Object.assign({ redline: 7000, shiftBefore: 300, sweep: false, shiftStyle: 'blocks', shiftRow: true }, o)); drive(s, 2); oil(s, 95); rpm(s, r); await sleep(500); const v = s.cr.anims.filter((a) => a.ref === s.dash.live.lamps.ref && a.o.name === 'u_val').pop(); clean(s); return v ? v.o.keys[v.o.keys.length - 1][1] : 0; };
        assert.strictEqual(await at({ shiftFrom: 1000 }, 5600), 0, 'off below 5700');
        assert(Math.abs(await at({ shiftFrom: 1000 }, 6200) - 0.5) < 0.01, 'half way at 6200');
        assert(await at({ shiftFrom: 0 }, 4500) > 0, 'automatic: on from about 4150');
    },
    'the rev needle never stands still or jumps, whenever its messages arrive': async () => {
        const s = dash({ sweep: false, redline: 7000 }); drive(s, 1); rpm(s, 800); await sleep(120);
        const ref = s.dash.live.dial.ref, clock = s.cr.anims.filter((x) => x.ref === ref && x.o.name === 'u_clk');
        assert(clock.length >= 1 && clock[0].o.loop);
        s.cr.emit('layer', ref, 'shown'); assert.strictEqual(s.cr.anims.filter((x) => x.o.name === 'u_clk').length, clock.length + 1, 'the clock starts again as the layer comes on');
        const t0 = time.now(), from = s.cr.sent.length;
        // a steady climb, as a car sends it: every 60 to 110 ms, once 190 late
        const truth = (t) => 1000 + (t - t0) * 2;
        for (let i = 0; i < 22; i++) { rpm(s, truth(time.now())); await sleep(i === 12 ? 190 : 60 + i * 37 % 50); }
        const end = time.now(), x = s.dash.live.dial, msgs = s.cr.sent.slice(from).filter((m) => m.ref === ref && m.name === 'u_path');
        assert(msgs.length >= 20 && msgs.length < 50, msgs.length + ' paths');
        // what the shader makes of them on a 60 Hz display, each taken up to 45 ms after it was sent
        const shader = (v, clk) => {
            let q = clk - v[0]; if (q < -1800) q += 3600;
            const bend = (x, h, p, m, e, n) => { const w = x / h, u = 1 - w; return u * u * ((1 + 2 * w) * p + x * m) + w * w * ((3 - 2 * w) * e - u * h * n); };
            if (q < -0.25) return v[8];
            if (q < 0) return v[4] + v[5] * Math.max(q, -0.03);
            if (q < v[1]) return bend(q, v[1], v[4], v[5], v[6], v[7]);
            if (q < v[2]) return bend(q - v[1], v[2] - v[1], v[6], v[7], v[8], v[9]);
            const d = v[3] - v[2], w = Math.min(d, q - v[2]); return v[8] + v[9] * (w - w * w / (2 * d));
        };
        let last = null, k = -1; const come = msgs.map((m, i) => m.at + 5 + i * 29 % 40), step = 2 / 8000 * 1000 / 60, bad = [], late = [];
        for (let t = t0 + 600; t < end - 20;      /* past the jump it starts with */ t += 1000 / 60) {
            while (k + 1 < msgs.length && come[k + 1] <= t) k++;
            const v = shader(msgs[k].v, (t - x.clockAt) / 1000 % 3600);
            if (last !== null && !(v - last > step * 0.2 && v - last < step * 2.2)) bad.push(((v - last) / step).toFixed(2));
            late.push(truth(t) - v * 8000); last = v;
        }
        assert.strictEqual(bad.length, 0, 'of a frame\'s way: ' + bad.join(' '));
        const mean = late.reduce((a, b) => a + b, 0) / late.length; assert(Math.abs(mean) < 300 && Math.max.apply(null, late) < 520, 'behind by ' + Math.round(mean) + ', at most ' + Math.round(Math.max.apply(null, late)));
        // then it comes to rest on the last value, and no more is sent
        await sleep(500); const n = s.cr.sent.length, p = s.cr.of[ref + 'u_path']; await sleep(400);
        assert(Math.abs(p[8] - x.rev) < 1e-3 && p[9] === 0, String(p)); assert.strictEqual(s.cr.sent.slice(n).filter((m) => m.name === 'u_path').length, 0);
        clean(s);
    },
    'the rev needle is calm on a hard pull with stray values, and does not trail': async () => {
        const { Glide, at } = require(path.join(SRC, 'glide.js'));
        // revs: idle, a pull at 4000 rpm a second, a shift, steady. Values 20 a second, up to 30 ms late, up to 50 rpm off
        const truth = (t) => (t < 1 ? 2000 : t < 2 ? 2000 + (t - 1) * 4000 : t < 2.15 ? 6000 - (t - 2) / 0.15 * 1500 : 4500);
        const ride = (feel) => {
            let seed = 5; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, g = new Glide(feel), out = []; let p = null;
            for (let i = 0; i < 70; i++) {
                const t = i * 0.05 + 0.01 + rnd() * 0.03; g.see((truth(i * 0.05) + (rnd() - 0.5) * 100) / 8000, t); p = g.go(t);
                for (let f = Math.ceil(t * 60); f / 60 < t + 0.08; f++) out[f] = at(p, f / 60)[0] * 8000;      // the newest path counts
            }
            let twitch = 0, n = 0, trail = 0, over = 0;
            for (let f = 75; f < 116; f++) { twitch += Math.pow(out[f] - 2 * out[f - 1] + out[f - 2], 2); trail += truth(f / 60) - out[f]; n++; }
            out.forEach((v, f) => { over = Math.max(over, v - 6000); if (f > 170) assert(Math.abs(v - 4500) < 60, 'steady: ' + v); });
            return { twitch: Math.sqrt(twitch / n), trail: trail / n / 4, over };      // rpm a frame; ms
        };
        const q = ride('quick'), b = ride('balanced'), s = ride('smooth');
        assert(b.twitch < 12 && b.trail < 100 && b.over < 150, JSON.stringify(b));      // 0.4.0: 45 and more
        assert(q.trail < b.trail && b.trail < s.trail && s.twitch < b.twitch && b.twitch < q.twitch, JSON.stringify([q, b, s]));
        // and picked on the page, it counts at once
        const d = dash({ sweep: false }); drive(d, 1); rpm(d, 800); d.dash.apply({ needle: 'smooth' }); assert.strictEqual(d.dash.live.dial.glide.f.way, 0.17); clean(d);
    },
    'after the start sweep the needle glides to the revs, no jump': async () => {
        const s = dash(); rpm(s, 800); drive(s, 4);
        const ref = s.dash.live.dial.ref, mine = () => s.cr.sent.filter((m) => m.ref === ref && m.name === 'u_path').map((m) => m.v);
        const early = mine().length; await sleep(300); assert(!s.dash.sweeping, 'nobody sees it yet: the layer is not on the cluster'); assert(early > 0);
        s.cr.emit('layer', ref, 'shown');
        assert.deepStrictEqual(mine()[mine().length - 1].slice(1, 10), [0.7, 1.45, 1.5, 0, 0, 1, 0, 0, 0]); const n = mine().length;
        await sleep(1650);
        const v = mine()[n]; assert.deepStrictEqual(v.slice(4, 8), [0, 0, 0, 0]); assert(v[8] > 0.09, String(v));
        clean(s);
    },
    'the sweep comes again after the car was off, not after a change of look': async () => {
        const s = dash(), on = () => s.cr.emit('layer', s.dash.live.dial.ref, 'shown'), sweeps = () => s.cr.sent.filter((m) => m.name === 'u_path' && m.v[1] === 0.7 && (m.v[0] + 1800) % 3600 > 1799.5).length;      // not one long over, sent again to a new layer
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 10 }); drive(s, 4); on(); assert.strictEqual(sweeps(), 1);
        await sleep(1600); drive(s, 1); on(); assert.strictEqual(sweeps(), 1);
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 2 }); assert.strictEqual(s.cr.list('effect').length, 0);
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 10 }); on(); assert.strictEqual(sweeps(), 2);
        clean(s);
    },
    'a new look goes on with the needle\'s motion, and values that come at once are no speed': async () => {
        const s = dash({ sweep: false, lookSport: 'sport', lookComfort: 'comfort' }); drive(s, 4);
        for (let i = 0; i < 12; i++) { rpm(s, 2000 + i * 100); await sleep(50); }
        const g = s.dash.live.dial.glide, ref = s.dash.live.dial.ref; drive(s, 1);
        assert(s.dash.live.dial.ref !== ref); assert.strictEqual(s.dash.live.dial.glide, g);
        const v = g.v; [3300, 3350, 3400].forEach((r) => rpm(s, r)); assert(Math.abs(g.v) <= Math.abs(v) * 1.6 + 0.05, g.v + ' after ' + v);
        const max = Math.max.apply(null, s.cr.sent.filter((m) => m.name === 'u_path').slice(-3).map((m) => m.v[8])); assert(max * 8000 < 4000, 'overshoot to ' + max * 8000);
        clean(s);
    },
    'the shift lights fill along the needle\'s path, and rest when they are empty': async () => {
        const s = dash({ redline: 7000, shiftBefore: 300, shiftFrom: 2000, sweep: false }); drive(s, 2); oil(s, 95); rpm(s, 1000); await sleep(400);
        const mine = () => s.cr.anims.filter((a) => a.ref === s.dash.live.lamps.ref && a.o.name === 'u_val'), n = mine().length;
        for (let i = 0; i < 8; i++) { rpm(s, 1000 + i * 60); await sleep(40); } assert.strictEqual(mine().length, n, 'empty: nothing to send');
        for (let i = 0; i < 8; i++) { rpm(s, 5000 + i * 100); await sleep(40); }
        const k = mine().pop().o.keys; assert(k.length > 3); k.forEach((x, i) => assert(!i || x[0] > k[i - 1][0], 'keys in order'));
        // the shift point moved while the revs rest
        await sleep(900); const m = mine().length; s.dash.ctx.settings.set('shiftFrom', 500); await sleep(80); assert(mine().length > m);
        clean(s);
    },
    'a corrected clock in the car stops nothing': async () => {
        const s = dash({ sweep: false }), real = Date.now; drive(s, 1); rpm(s, 800); await sleep(120);
        const said = () => s.cr.of[s.dash.live.digits.ref + 'u_s'].join(), speed = (v) => s.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: v * 64 });
        speed(50); await sleep(120); const a = said(), clocks = s.cr.anims.filter((x) => x.o.name === 'u_clk').length;
        try { Date.now = () => real() - 30000; speed(90); rpm(s, 4000); await sleep(1150); } finally { Date.now = real; }
        assert.notStrictEqual(said(), a, 'the speed stood still'); assert(s.cr.of[s.dash.live.dial.ref + 'u_path'][8] > 0.45);
        assert(s.cr.anims.filter((x) => x.o.name === 'u_clk').length > clocks, "the rev counter's clock was not set again");
        clean(s);
    },
    'one-byte pictures have whole words a line, as the cluster reads them': async () => {
        const s = dash({ show48: true, fuelRow: 'on' }); rpm(s, 2000);
        Object.keys(styles.LOOKS).filter((l) => l !== 'off').forEach((l) => ['gear', 'speed'].forEach((big) => { drive(s, 3); s.dash.apply({ lookIndividual: l, centre: big }); }));
        for (let i = 0; i < 12; i++) { rpm(s, 2000 + i * 100); oil(s, 60 + i * 5); await sleep(60); }
        assert(s.cr.rects >= 3, s.cr.rects + ' pieces'); clean(s);
    },
    'the revs are asked for between the car\'s messages while the engine runs, and not again and again in vain': async () => {
        let asked = 0, reply = () => Promise.resolve({ actualValueRPMEngineCrankshaft: 3000 * 4 });
        const s = dash({ sweep: false }), car = s.dash.feed.car; drive(s, 1); await sleep(50);
        car.subOf[CDS] = { available: true, proxy: { getValue: (f) => { assert.strictEqual(f, 'statusEngineSpeed2'); asked++; return reply(); } } };
        await sleep(200); assert.strictEqual(asked, 0, 'the engine is off');
        rpm(s, 900); await sleep(400); assert(asked >= 5 && asked <= 11, asked + ' times'); assert.strictEqual(car.live.rpm, 3000);
        reply = () => Promise.reject(new Error('timeout')); asked = 0; await sleep(700); assert.strictEqual(asked, 5);
        clean(s);
    },
    'a cluster-render that refuses animations still gets every value': async () => {
        const s = dash({ sweep: false }); drive(s, 1); rpm(s, 800); await sleep(100);
        for (let i = 0; i < 3; i++) s.cr.emit('refused', 'animate', s.dash.live.dial.ref, 'unknown op');
        s.cr.anims.length = 0; rpm(s, 4000); await sleep(150);
        assert.strictEqual(s.cr.anims.length, 0); assert(Math.abs(s.cr.of[s.dash.live.dial.ref + 'u_path'][8] - 0.5) < 0.01); clean(s);
    },
    'a parked car costs next to no messages; a busy one under 110 a second': async () => {
        const s = dash({ sweep: false }); drive(s, 3); rpm(s, 700); oil(s, 95); await sleep(600);
        s.dash.sent = 0; clearInterval(s.dash.slow); await sleep(1000);
        assert(s.dash.sent <= 8, 'parked: ' + s.dash.sent);
        s.dash.sent = 0; const t0 = Date.now();
        for (let i = 0; i < 60; i++) {
            rpm(s, 3000 + 2500 * Math.sin(i / 6)); s.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: (80 + i) * 64 });
            s.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: (9.8 * Math.sin(i / 9) + 65) / 0.002 }); await sleep(16);
        }
        const n = Math.round(s.dash.sent * 1000 / (Date.now() - t0)); assert(n > 20 && n < 110, 'busy: ' + n);
        clean(s);
    },
    'cluster-render going away twice in a minute: 20 updates a second': async () => {
        const s = dash(); drive(s, 4); assert.strictEqual(s.dash.step, 33);
        s.cr.emit('disconnected'); assert.strictEqual(s.dash.step, 33); s.cr.emit('disconnected'); assert.strictEqual(s.dash.step, 50);
        clean(s);
    },
    'control units: only what is shown is read, the first candidate that answers is kept': async () => {
        units.asked.length = 0;
        units.replies = { '18:22F40F': null, '18:22F477': [0x62, 0xF4, 0x77, 0x03, 74, 0], '18:22F40B': [0x62, 0xF4, 0x0B, 181], '18:0133': [0x41, 0x33, 101], '24:22DA12': [0x62, 0xDA, 0x12, 138] };
        const s = dash({ bar1: 'intake', bar2: 'oil', bar3: 'boost', bar4: 'fuel', read1: 'trans', read2: 'off', list1: 'volts' }); drive(s, 1); rpm(s, 3000);
        await sleep(1900);
        const f = s.dash.feed;
        assert.strictEqual(f.num('intake'), 34); assert.strictEqual(f.num('trans'), 90); assert(Math.abs(f.num('boost') - 0.8) < 0.01, 'boost ' + f.num('boost'));
        assert(!units.asked.some((k) => /F442|AA56|F40E/.test(k)), 'asked for what is not shown');
        assert.strictEqual(units.asked.filter((k) => k === '18:22F40F').length, 1, 'kept asking the one that refuses');
        clean(s);
    },
    'the 48 V battery: read only with its switch on; silent cars are left alone': async () => {
        const soc = new Array(20).fill(0); soc[0] = 0x62; soc[1] = 0xAA; soc[2] = 0x56; soc[3 + 14] = 76; soc[3 + 2] = 0xFE; soc[3 + 3] = 0xD4;
        units.asked.length = 0; units.replies = { '2:22AA56': soc };
        let s = dash({ show48: true }); drive(s, 4); rpm(s, 900); await sleep(700);
        assert.strictEqual(s.dash.feed.num('b48'), 76); assert.strictEqual(s.dash.feed.num('b48a'), -30); clean(s);
        units.asked.length = 0;
        s = dash({ show48: false }); drive(s, 4); rpm(s, 900); await sleep(700);
        assert(!units.asked.some((k) => /^2:/.test(k))); clean(s);
    },
    'tyres in the car\'s own units': async () => {
        const s = dash(), T = 'de.bmw.infotainment.vehicle.TPMS', set = (p, t) => { const P = {}, Q = {}; ['FL', 'FR', 'RL', 'RR'].forEach((c) => { P['actualValuePressureTyre' + c + 'H'] = p; Q['actualValueTemperatureTyre' + c + 'H'] = t; }); s.feed(T, 'statusTyrePressure', P); s.feed(T, 'statusTyreTemperature', Q); };
        const unit = (p, t) => s.feed('de.bmw.infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: p, unitOfMeasurementTemperature: t });
        set(24, 81); assert.strictEqual(s.dash.feed.num('tyrePFL'), 2.4); assert.strictEqual(s.dash.feed.num('tyreHot'), 41);
        unit(3, 2); set(350, 176 - 0); assert(Math.abs(s.dash.feed.num('tyreLow') - 2.41) < 0.01); assert(Math.abs(s.dash.feed.num('tyreHot') - 57.8) < 0.1);
        set(65535, 65535); assert.strictEqual(s.dash.feed.num('tyreLow'), null);
        clean(s);
    },
    'values turn yellow, then red, at the limits picked': async () => {
        const s = dash({ units: 'metric' }), f = s.dash.feed, st = (id) => gauges.read(id, f, (k) => s.dash.get(k), s.dash.units()).state;
        [[40, 'cold'], [76, 'cold'], [90, 'ok'], [119, 'ok'], [120, 'warn'], [129, 'warn'], [130, 'hot']].forEach((x) => { oil(s, x[0]); assert.strictEqual(st('oil'), x[1], 'oil ' + x[0]); });
        s.dash.apply({ warnOil: 115 }); oil(s, 110); assert.strictEqual(st('oil'), 'ok', 'normal'); oil(s, 114); assert.strictEqual(st('oil'), 'warn'); oil(s, 115); assert.strictEqual(st('oil'), 'hot');
        const tank = (l) => s.feed('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', { fluidLevelFuelTank: l, range: l * 10 });
        tank(38); assert.strictEqual(st('fuel'), 'ok'); tank(10); assert.strictEqual(st('fuel'), 'warn'); assert.strictEqual(st('range'), 'warn'); tank(5); assert.strictEqual(st('fuel'), 'hot'); assert.strictEqual(st('range'), 'hot');
        assert.strictEqual(st('trans'), 'none');
        clean(s);
    },
    "tyres are judged by the car's own targets, or the driver's": async () => {
        const s = dash(), f = s.dash.feed, T = 'de.bmw.infotainment.vehicle.TPMS', st = (id) => gauges.read(id, f, (k) => s.dash.get(k), s.dash.units()).state;
        const four = (name, v) => { const o = {}; ['FL', 'FR', 'RL', 'RR'].forEach((c, i) => { o[name + c + 'H'] = v[i]; }); return o; };
        const p = (...v) => s.feed(T, 'statusTyrePressure', four('actualValuePressureTyre', v)), want = (...v) => s.feed(T, 'statusTargetTyrePressure', four('targetPressureTyre', v));
        p(23, 20, 19, 30); assert.deepStrictEqual(['tyrePFL', 'tyrePFR', 'tyrePRL', 'tyrePRR'].map(st), ['ok', 'warn', 'hot', 'ok'], 'no target known');
        want(24, 24, 29, 29); p(24, 22, 24, 29); assert.deepStrictEqual(['tyrePFL', 'tyrePFR', 'tyrePRL', 'tyrePRR'].map(st), ['ok', 'warn', 'hot', 'ok']);
        assert.strictEqual(f.num('tyreLow'), 2.4); assert.strictEqual(f.lowest(), 'RL'); assert.strictEqual(st('tyreLow'), 'hot');
        p(28, 24, 29, 29); assert.strictEqual(st('tyrePFL'), 'warn', 'over-inflated'); assert.strictEqual(st('tyreLow'), 'ok');
        s.dash.apply({ tyreFront: 1.8 }); p(18, 18, 29, 29); assert.strictEqual(st('tyrePFL'), 'ok'); s.dash.apply({ tyreFront: 0 }); assert.strictEqual(st('tyrePFL'), 'hot');
        want(65535, 65535, 65535, 0); assert.strictEqual(f.target('FL'), null); assert.strictEqual(f.target('RR'), null);
        clean(s);
    },
    'fine tyres never look like a warning, in any colour scheme': async () => {
        const far = (a, b) => Math.sqrt(a.reduce((n, v, i) => n + (v - b[i]) * (v - b[i]), 0));
        Object.keys(styles.SCHEMES).forEach((c) => [false, true].forEach((tint) => { const x = styles.scheme('track', c, 100, tint); c += tint ? ' tinted' : ''; [['text', 'hot'], ['text', 'warn'], ['warn', 'hot'], ['bar', 'hot'], ['bar', 'warn'], ['cold', 'text'], ['cold', 'bar']].forEach((p) => assert(far(x[p[0]], x[p[1]]) > 60, c + ': ' + p + ' ' + Math.round(far(x[p[0]], x[p[1]])))); }));
        // the gauges take the set's palette in every set: numbers and bars in two colours you can tell apart
        Object.keys(styles.SCHEMES).forEach((c) => {
            const on = styles.scheme('sport', c, 100, true), off = styles.scheme('sport', c, 100);
            assert(['text', 'bar', 'speed', 'line'].some((n) => on[n].join() !== off[n].join()), c + ' changes');
            if (c !== 'mono') assert(far(on.text, on.bar) > 60, c + ': numbers and bars alike');
        });
    },
    'Sport Individual shows whenever the car says so, on an M car too': async () => {
        for (const v of [3, '3', 'SPORT_INDIVIDUAL', 16, 'PHEV_SPORT_INDIVIDUAL', { name: 'SPORT_INDIVIDUAL', value: 3 }]) {
            const s = dash(); s.feed(MD, 'controlDisplayMSystems', { controlDisplayEngineMode: 3 }); drive(s, v);
            assert.strictEqual(s.dash.shown.mode, 'individual', JSON.stringify(v)); drive(s, 1); assert.strictEqual(s.dash.shown.mode, 'sport'); clean(s);
        }
    },
    'D, S and M as the car reports them': async () => {
        const s = dash(), VI = 'de.bmw.infrastructure.VehicleInformation', f = s.dash.feed; drive(s, 1);
        const gear = (g, st) => s.feed(VI, 'statusGearboxDrive', { statusActualGearDrive: g, statusActualStageDrive: st }), prog = (p) => s.feed(MD, 'dataDisplayGearbox', { displayProgramGearbox: p });
        const seen = () => { const p = scene.program(f, 'sport'); return scene.gearText(f.car.data(), p) + '/' + p; }, cell = () => s.dash.shown.sc.cells.find((c) => c.id === 'prog').key();
        gear('G4', 'D'); assert.strictEqual(seen(), '4/D'); assert.strictEqual(cell(), 'D');
        prog(1); assert.strictEqual(seen(), '4/S'); prog('M_MINUS_PROGRAMM'); assert.strictEqual(seen(), '4/M'); assert.strictEqual(cell(), 'M');
        gear('N_OR_P', 'D'); assert.strictEqual(seen(), 'M/M', 'standing in D, no gear in'); assert.strictEqual(cell(), ''); prog(0); assert.strictEqual(seen(), 'D/D');
        ['P', 'R', 'N'].forEach((x) => { gear(x === 'R' ? 'R' : 'N_OR_P', x); assert.strictEqual(seen(), x + '/D'); });
        clean(s);
    },
    'boost: in the unit of the car, and only once it has moved': async () => {
        const s = dash(), f = s.dash.feed, b = (n) => s.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: n });
        b(0); assert.strictEqual(f.num('boost'), null, 'may be stuck'); b(120); assert(Math.abs(f.num('boost') - 1.2) < 1e-9); b(255); assert(Math.abs(f.num('boost') - 1.2) < 1e-9);
        s.feed('de.bmw.infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 3, unitOfMeasurementTemperature: 2 });
        b(200); assert.strictEqual(gauges.text('press', f.num('boost'), { press: 'psi' })[0], '20');
        clean(s);
    },
    'the boost scale ends at the most the engine has shown, and is kept': async () => {
        const s = dash({ engineKw: 280 }), f = s.dash.feed, VW = 'de.bmw.infotainment.vehicle.Vehicle2';
        const run = (bar, pct) => { s.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: Math.round(bar * 100) }); s.feed(FES, 'statusVehicleDynamicEngine', { displaySportEnginePower: pct }); for (let t = 0; t <= 400; t += 40) f._learn(clock += 40); };
        let clock = 1e6; drive(s, 1); run(0, 0); assert.strictEqual(f.boostTop(), 1.2);
        run(0.7, 40); assert.strictEqual(f.boostTop(), 1.2, 'part load says nothing about the top'); run(0.7, 40); run(0.9, 97); run(0.9, 97); assert.strictEqual(f.boostTop(), 0.9);
        f.boostRun = []; s.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 190 }); f._learn(clock += 40); assert.strictEqual(f.boostTop(), 0.9, 'a spike'); f.boostRun = [];
        run(1.4, 98); assert.strictEqual(f.boostTop(), 1.4);
        s.dash.second(); const kept = s.values._boost; assert.deepStrictEqual(kept, { bar: 1.4, full: true }); clean(s);
        const again = dash({ _boost: kept }); assert.strictEqual(again.dash.feed.boostTop(), 1.4); again.ctx.settings.set('boostMax', 2); assert.strictEqual(again.dash.feed.boostTop(), 2);
        again.ctx.settings.set('boostMax', 0); assert.strictEqual(again.dash.feed.boostTop(), 1.2, 'picked again: learns again'); void VW; clean(again);
    },
    'peaks: kept until a reset, or the highest of the last seconds': async () => {
        const s = dash({ sweep: false, peakHold: 30 }), f = s.dash.feed; let t = 1e6; f.peak = {}; f.peakRuns = [];
        const run = (secs, v) => { for (let i = 0; i < secs * 10; i++) f.peaks({ speed: v }, t += 100); };
        run(1, 180); run(9, 50); run(1, 150); run(17, 50); assert.strictEqual(f.num('peakSpeed'), 180);
        run(5, 50); assert.strictEqual(f.num('peakSpeed'), 150, 'the next highest, not the speed now'); run(12, 40); assert.strictEqual(f.num('peakSpeed'), 50); run(32, 40); assert.strictEqual(f.num('peakSpeed'), 40);
        assert(f.peakRuns.length <= 22, f.peakRuns.length + ' slices');
        s.values.peakHold = 0; run(1, 200); run(4000, 10); assert.strictEqual(f.num('peakSpeed'), 200, 'until a reset');
        s.values.peakHold = 5; run(3, 10); assert.strictEqual(f.num('peakSpeed'), 200); run(4, 10); assert.strictEqual(f.num('peakSpeed'), 10, 'a peak from before counts from the change on');
        f.trip.km = 3; f.resetPeaks(); assert.strictEqual(f.num('peakSpeed'), null); assert.strictEqual(f.num('tripKm'), 3); clean(s);
    },
    'the BC button clears the peaks, in each place a car reports it': async () => {
        const g05 = (v) => [0x62, 0xE3, 0xB8, 1, 0, 0, 0, 0, v, 0, 0, 0], g11 = (v) => [0x62, 0xD5, 0x81, v], kombi = (v) => [0x62, 0xD1, 0x0E, v ? 0x80 : 0];
        for (const x of [['64:22E3B8', g05], ['64:22D581', g11], ['96:22D10E', kombi]]) {
            units.asked.length = 0; units.replies = {}; units.replies[x[0]] = x[1](1);
            const s = dash({ panelSport: 'perf', sweep: false }), f = s.dash.feed; drive(s, 1); rpm(s, 900);
            f.peak.speed = 200; f.trip.km = 5; await sleep(400); assert.strictEqual(f.num('peakSpeed'), 200, 'held since the start is no tap');
            units.replies[x[0]] = x[1](0); await sleep(300); assert.strictEqual(f.num('peakSpeed'), 200);
            units.replies[x[0]] = x[1](1); await sleep(300); assert.strictEqual(f.num('peakSpeed'), null, x[0]); assert.strictEqual(f.trip.km, 5);
            f.peak.speed = 90; await sleep(300); assert.strictEqual(f.num('peakSpeed'), 90, 'held: once');
            clean(s);
        }
        // the signals next to it in the same reply, and the button in the cluster itself, are not it
        units.replies = { '64:22E3B8': [0x62, 0xE3, 0xB8, 0, 1, 1, 1, 1, 0, 1, 1, 1] }; let s = dash({ panelSport: 'perf' }); drive(s, 1); rpm(s, 900); await sleep(300); assert.strictEqual(s.dash.feed.bcDown, false); clean(s);
        units.replies = { '96:22D10E': [0x62, 0xD1, 0x0E, 0x40] }; s = dash({ panelSport: 'perf' }); drive(s, 1); rpm(s, 900); await sleep(500); assert.strictEqual(s.dash.feed.bcDown, false); clean(s);
    },
    'the BC button is read only while peaks show, the switch is on and the car is too': async () => {
        const bc = () => units.asked.filter((k) => /E3B8|D581|D10E/.test(k)).length, none = { bar1: 'oil', bar2: 'oil', bar3: 'oil', bar4: 'oil', read1: 'off', read2: 'off' };
        units.replies = { '64:22E3B8': [0x62, 0xE3, 0xB8, 1, 0, 0, 0, 0, 0, 0, 0, 0] };
        const s = dash(Object.assign({ panelSport: 'tyres' }, none)); drive(s, 1); rpm(s, 900); units.asked.length = 0; await sleep(400); assert.strictEqual(bc(), 0, 'no peaks shown');
        s.dash.apply({ read1: 'peakBoost' }); await sleep(500); assert(bc() > 2, 'asked ' + bc()); s.dash.apply({ bcReset: false }); await sleep(100); units.asked.length = 0; await sleep(300); assert.strictEqual(bc(), 0, 'switched off');
        s.dash.apply({ bcReset: true }); await sleep(200); s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 3 }); await sleep(100); units.asked.length = 0; await sleep(400); assert.deepStrictEqual(units.asked, [], 'car off: nothing is asked');
        clean(s);
    },
    'towards full boost the chevrons run, faster in steps, then stop': async () => {
        const s = dash({ sweep: false, boostMax: 1 }), b = (n) => s.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: n }), go = (v) => s.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: v * 64 });
        drive(s, 1); rpm(s, 3000); go(60); b(0); b(50); await sleep(250);
        const loops = () => s.cr.anims.filter((x) => x.o.loop && x.o.name !== 'u_clk'), turn = () => loops().slice(-1)[0].o.keys; assert.strictEqual(loops().length, 0);
        b(75); await sleep(250); assert.strictEqual(loops().length, 2, 'the bar and the panel'); const slow = turn()[1][0]; await sleep(300); assert.strictEqual(loops().length, 2, 'started once');
        b(85); await sleep(250); const mid = turn()[1][0]; b(95); await sleep(250); const fast = turn()[1][0]; assert(slow > mid && mid > fast && fast <= 250, [slow, mid, fast].join()); assert.strictEqual(loops().length, 6);
        loops().forEach((x) => { const k = x.o.keys; assert(k[0][1] >= 0 && k[0][1] < 1 && Math.abs(k[1][1] - k[0][1] - 1) < 1e-9, 'one whole step a turn: ' + JSON.stringify(k)); });
        assert(turn()[0][1] > 0, 'goes on from where it was'); assert(loops().slice(2).every((x) => x.o.anim > 0), 'the same animation, replaced');
        assert(!loops().some((x) => x.ref === s.dash.live.dial.ref), 'the dial stays as it is');
        b(88); await sleep(200); assert.strictEqual(s.dash.boosting, 3, 'holds on a little below'); b(40); await sleep(900); assert(!s.dash.boosting); assert.strictEqual(s.cr.count.stop, 2);
        s.dash.apply({ boostFx: false }); b(100); await sleep(250); assert.strictEqual(loops().length, 6, 'switched off');
        go(0); s.dash.apply({ boostFx: true }); await sleep(250); assert.strictEqual(loops().length, 6, 'standing still'); clean(s);
    },
    'cruise control: off, holding and standing by, from either signal': async () => {
        const D2 = 'de.bmw.infotainment.displaydata.DisplayDataServer2', D1 = 'de.bmw.infotainment.displaydataserver.DisplayDataServer';
        const s = dash({ units: 'us' }), f = s.dash.feed; drive(s, 1); rpm(s, 2000);
        const two = (c, v) => s.feed(D2, 'functionalLibraryData', { ldmSetSpeed: { ldmSetSpeedColour: c, ldmSetSpeedValue: v } }), one = (c, v) => s.feed(D1, 'functionalLibraryData', { ldmSymColor: c, cruiseCtrlSpeedHUD: v });
        const cell = () => s.dash.shown.sc.cells.find((c) => c.id === 'cruise').key();
        assert.strictEqual(cell(), '', 'nothing said: nothing shown'); two('OFF', 0); assert.strictEqual(cell(), '');
        one('LDM_ACTIVE', 70); assert.strictEqual(cell(), 'true|70', 'the older one'); one(3, 70); assert.strictEqual(cell(), 'false|70'); one(0, 70); assert.strictEqual(cell(), '');
        two('ACTIVE_GREEN', 65); assert.strictEqual(cell(), 'true|65'); one(0, 0); assert.strictEqual(cell(), 'true|65', 'the newer one counts now'); two(2, 65); assert.strictEqual(cell(), 'false|65'); two(2, 0); assert.strictEqual(cell(), 'false|null'); two({ name: 'ACTIVE_GREEN', value: 1 }, 80); assert.strictEqual(cell(), 'true|80');
        two(9, 50); s.feed(D2, 'functionalLibraryData', {}); s.feed(D2, 'functionalLibraryData', null); assert.strictEqual(cell(), 'true|80', 'nothing new in those'); two(0, 80); assert.strictEqual(cell(), '');
        s.dash.apply({ cruise: false }); assert(!s.dash.shown.sc.cells.some((c) => c.id === 'cruise')); clean(s);
    },
    'turn signals: the way the car indicates, flashed by the cluster itself': async () => {
        const L = 'de.bmw.body.Light', s = dash({ sweep: false }), say = (o, n) => s.feed(L, 'StatusFunctionsIndicators' + (n || ''), o);
        const lit = () => ['turnL', 'turnR'].map((n) => (s.dash.live[n].blink ? 1 : 0)).join(''), stalk = (x) => { say({ controlIndicateDirection: x }); return lit(); }, lamps = (x) => { say({ activeFunctionIndicateDirection: x }, 2); return lit(); };
        drive(s, 1); rpm(s, 900); assert.strictEqual(lit(), '00');
        assert.deepStrictEqual([3, 0, 4, 'BLINKEN_AUS', 'TIPP_BLINKEN_LINKS_EIN', 'DAUER_BLINKEN_RECHTS_EIN', 8, 99, undefined, 0].map(stalk), ['10', '00', '01', '00', '10', '01', '11', '11', '11', '00']);
        assert.deepStrictEqual([7, 8, 6, 0, 'TIPPBLINKEN_RECHTS', 'WARNBLINKEN_MANUELL', 'QUITTIERUNGSBLINKEN_SCHAERFEN', 'FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS', 3].map(lamps), ['10', '01', '11', '00', '01', '11', '00', '10', '00']);
        say(null); say({}, 2); assert.strictEqual(lit(), '00');
        // one message to start, however long it goes on; the colour is the full one, however dark the rest is
        stalk(3); const n = s.cr.anims.filter((x) => x.o.name === 'u_lit').length; await sleep(500); assert.strictEqual(s.cr.anims.filter((x) => x.o.name === 'u_lit').length, n);
        const full = () => s.cr.of[s.dash.live.turnL.ref + 'u_col'].join(), was = full(), head = s.cr.of[s.dash.live.dial.ref + 'u_head'][0];
        s.dash.apply({ bright: 40 }); assert.strictEqual(full(), was); assert(s.cr.of[s.dash.live.dial.ref + 'u_head'][0] < head * 0.5); assert.strictEqual(lit(), '10', 'goes on');
        drive(s, 3); assert.strictEqual(lit(), '10', 'in the next look too'); drive(s, 2); assert.strictEqual(lit(), '10');
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 2 }); assert.strictEqual(s.dash.feed.turn(), 'off');
        s.feed(VC, 'VehicleCondition', { statusConditionVehicle: 10 }); s.dash.apply({ turnArrows: false }); assert(!s.dash.live.turnL && !s.dash.live.turnR); clean(s);
    },
    'in the dark the dash dims as set, and back by day': async () => {
        const V = 'de.bmw.infotainment.vehicle.Vehicle', s = dash({ sweep: false }), say = (x) => s.feed(V, 'statusDayNightChangeOver', { dayNightChangeOver: x }), head = () => s.cr.of[s.dash.live.dial.ref + 'u_head'][0];
        drive(s, 1); const day = head(); say('NACHT'); assert(Math.abs(head() / day - 0.7) < 0.01); say(0); say(3); assert(head() < day, 'no news'); say(1); assert.strictEqual(head(), day);
        s.dash.apply({ brightNight: 100 }); say(2); assert.strictEqual(head(), day); s.dash.apply({ bright: 55, brightNight: 85 }); assert(Math.abs(head() / day - 0.55) < 0.01, 'never brighter than by day'); clean(s);
    },
    'after dark its own colours take over, and the gauges take the colour as set': async () => {
        const V = 'de.bmw.infotainment.vehicle.Vehicle', s = dash({ sweep: false, colourSport: 'teal' }), say = (x) => s.feed(V, 'statusDayNightChangeOver', { dayNightChangeOver: x });
        const now = () => [s.dash.shown.colour, s.dash.shown.tint].join(' ');
        drive(s, 1); assert.strictEqual(now(), 'teal false');
        s.dash.apply({ colourNight: 'nightred' }); assert.strictEqual(now(), 'teal false', 'by day');
        say(2); assert.strictEqual(now(), 'nightred false'); say(1); assert.strictEqual(now(), 'teal false');
        s.dash.apply({ tint: true }); assert.strictEqual(now(), 'teal true');
        say(2); assert.strictEqual(now(), 'nightred false', 'the after-dark switch'); s.dash.apply({ tintNight: true }); assert.strictEqual(now(), 'nightred true');
        s.dash.apply({ colourNight: 'day', tintNight: false }); assert.strictEqual(now(), 'teal true', 'the same as by day');
        s.dash.apply({ colourNight: 'nonsense' }); assert.strictEqual(now(), 'teal true');
        s.dash.show('sport', 15000, false); say(1); s.dash.apply({ colourNight: 'lime' }); s.dash.show('sport', 15000, true); assert.strictEqual(now(), 'lime false', 'a look at it by day');
        clean(s);
    },
    'every digit sheet the cluster takes is a whole number of 4-byte lines': async () => {
        ['speedL', 'speedS', 'gearL', 'gearS', 'gearXL'].forEach((k) => { const x = scene.sheet(k); assert(x.w % 4 === 0 && x.w <= 2048 && x.px.length === x.w * x.tall, k); });
    },
    'the set speed finds its unit by itself': async () => {
        const s = dash({ units: 'us' }), f = s.dash.feed, hold = (state, set, kmh, n) => { f._cruise({ state, set }, true); for (let i = 0; i < (n || 150); i++) f._cruiseUnit(kmh); };
        hold(1, 65, 103); assert.strictEqual(f.cruise(true).set, 65); assert.strictEqual(f.cruise(false).set, 105);
        hold(1, 105, 103, 300); assert.strictEqual(f.cruise(true).set, 65, 'a car that says km/h'); assert.strictEqual(f.cruise(false).set, 105);
        hold(2, 50, 80, 900); assert.strictEqual(f.cruiseMiles, false, 'standing by says nothing'); hold(1, 130, 60, 900); assert.strictEqual(f.cruiseMiles, false, 'behind a slow car neither fits'); clean(s);
    },
    'broken values in the settings file fall back to the defaults': async () => {
        const s = dash({ lookPlus: 'nonsense', colourPlus: 7, bar1: null, redline: 'x', rate: -1, bright: 3 }); drive(s, 2); rpm(s, 900);
        assert.strictEqual(s.dash.shown.look, 'track'); assert.strictEqual(s.dash.get('redline'), 7000); assert.strictEqual(s.dash.get('bright'), 100);
        clean(s);
    },
    'a preview ends by itself or with the next drive mode': async () => {
        const s = dash(); drive(s, 4); s.dash.show('individual', 60000); assert.strictEqual(s.dash.shown.mode, 'individual');
        drive(s, 7); assert.strictEqual(s.dash.shown.mode, 'eco'); clean(s);
    },
    'time zones': () => { assert.strictEqual(tz.offset(330), 330); assert(Object.keys(tz.ZONES).every((z) => typeof tz.offset(Number(z)) === 'number')); },
};

process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });
(async () => {
    let bad = 0;
    // node test/run.js [part of a name | 2/4: the second quarter, to run four at the same time]
    const only = process.argv[2], part = /^(\d+)\/(\d+)$/.exec(only || '');
    const names = Object.keys(tests).filter((n, i) => (part ? i % part[2] === part[1] - 1 : !only || n.indexOf(only) >= 0));
    for (const n of names) {
        try { await tests[n](); console.log('ok    ' + n); } catch (e) { bad++; console.log('FAIL  ' + n + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n      ')); }
    }
    console.log(names.length - bad + ' of ' + names.length + ' passed on Node ' + process.version);
    process.exit(bad ? 1 : 0);
})();
