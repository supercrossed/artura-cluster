'use strict';
/**
 * page.js - the settings page on the centre screen.
 *
 *   Setups        one tap sets everything; three places for your own
 *   Drive modes   the look, the colours and the left panel for each drive mode
 *   Gauges        what each slot shows, picked from every value with what the car says right now
 *   Colours       the colour scheme for a mode, and the brightness
 *   Engine        redline, shift lights, the ends of the scales
 *   Warnings      when values turn yellow and red
 *   Settings      units, clock, speed of the updates, what the car's screen needs
 *
 * Drawn on the kit's canvas screen: every tap or controller press lands on a target (cv.target), the first one under
 * the finger wins. Plain Node 8 (the car runs 8.16.2).
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const styles = require('./styles');
const gauges = require('./gauges');
const tz = require('./tz');
const { now: time } = require('./clock');

const W = 1600, H = 520, A = G.withAlpha;
const X0 = 300, X1 = 1580, XW = X1 - X0;
const C = { bg: '#050607', text: '#f1f3f5', dim: '#8f969e', label: '#767e87', line: '#ffffff16', on: '#ff8a1e', onHi: '#ffb065', off: '#c9ced4' };
const TABS = [['setups', 'Setups'], ['modes', 'Drive modes'], ['gauges', 'Gauges'], ['colours', 'Colours'], ['engine', 'Engine'], ['warnings', 'Warnings'], ['settings', 'Settings']];
const MINE = ['my1', 'my2', 'my3'];
const SLOT_NAMES = { bar1: 'Bar 1', bar2: 'Bar 2', bar3: 'Bar 3 (wide)', bar4: 'Bar 4 (wide)', read1: 'Readout left', read2: 'Readout right', list1: 'My list 1', list2: 'My list 2', list3: 'My list 3', list4: 'My list 4', list5: 'My list 5' };
const ENGINE = ['redline', 'yellowBefore', 'cutPast', 'shiftBefore', 'shiftFrom', 'shiftStyle', 'shiftRow', 'coldGuard', 'powerArc', 'engineKw', 'engineNm', 'boostMax', 'boostFx', 'tankLitres', 'fuelRow'];
const WARN = ['warnOil', 'normOilLo', 'normOilHi', 'warnTrans', 'tyreFront', 'warnCoolant', 'normWaterLo', 'normWaterHi', 'warnIntake', 'tyreRear'];
const GENERAL = ['units', 'pressUnit', 'powerUnit', 'clock', 'timeZone', 'centre', 'needle', 'rate', 'sweep', 'turnArrows', 'cruise', 'show48', 'gFlip', 'cameraNotch', 'keepStrip', 'hideGear', 'autoStart', 'demo'];
const hex = (c) => '#' + c.map((v) => (v < 16 ? '0' : '') + Math.round(v).toString(16)).join('');

// the kit's own header and settings sheet in this page's colour
Object.assign(themes.THEMES.m_tricolour, { sel: C.on, selText: '#ffffff', accent2: C.onHi, bg: C.bg });

class Page {
    constructor(ctx, dash) {
        this.ctx = ctx; this.dash = dash;
        this.tab = 'setups';
        this.slot = 'bar1';                                // Gauges: the slot being filled
        this.group = 0;                                    // Gauges: the group of values shown
        this.mode = null;                                  // Colours: the drive mode being coloured (null: the one showing)
        this.pick = null;                                  // the setting whose choices are open over the page
        this.save = null;                                  // Setups: the own place asked about
    }
    start() {
        this.loop = this.ctx.loop('MAIN', 8, () => this.render());
        this.ctx.settings.onChange(() => this.kick());
        this.ctx.onLayout(() => this.kick());
        this.dash.onStatus(() => this.kick());
        this.render();
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }

    get(k) { return this.dash.get(k); }
    set(k, v) { if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v); this.kick(); }
    item(k) { return this.dash.item(k); }
    /** A setting's value in words, in the driver's units. */
    words(k, v) {
        const s = this.item(k), u = this.dash.units();
        if (!s) return '';
        if (s.type === 'bool') return v ? 'On' : 'Off';
        if (s.type === 'choice') { const o = s.options.find((x) => x[0] === v); return o ? o[1] : String(v); }
        if (k === 'timeZone') return tz.name(v);
        if (k === 'boostMax' && !v) return 'Learns your engine' + (this.get(k) ? '' : ': ' + gauges.text('press', this.dash.feed.boostTop(), u).join(' '));
        const kind = { engineKw: 'power', engineNm: 'torque', boostMax: 'press' }[k];
        if (kind) return gauges.text(kind, v, u).join(' ');
        if (/^norm/.test(k) && u.system !== 'us') return v + ' °C';
        if (/^(warn|norm)/.test(k)) return gauges.text('temp', v, u).join(' ');
        if (k === 'tyreFront' || k === 'tyreRear') return v ? gauges.text('press', v, u).join(' ') : 'What the car asks for';
        if (k === 'peakHold') return !v ? 'Until you reset them' : v < 60 ? v + ' seconds' : v === 60 ? '1 minute' : v / 60 + ' minutes';
        if (k === 'yellowBefore') return v ? 'From ' + (this.get('redline') - v) + ' rpm' : 'Off';
        if (k === 'cutPast') return v < 0 ? 'Not shown' : this.get('redline') + v + ' rpm';
        if (k === 'shiftBefore') return v ? v + ' rpm before' : 'At the redline';
        if (k === 'shiftFrom') { const p = this.get('redline') - this.get('shiftBefore'); return 'From ' + (v ? Math.max(500, p - v) : Math.round(p * 0.62 / 50) * 50) + ' rpm' + (v ? '' : ' (automatic)'); }
        return v + (s.unit ? ' ' + s.unit : '');
    }

    /* ---------- the frame ---------- */
    render() {
        const cv = this.ctx.canvas(W, H), bottom = G.pageBottom(cv), feed = this.dash.feed;
        cv.clear(C.bg);
        cv.gradientRect(0, 0, W, bottom + 8, [[0, '#15110d'], [0.5, '#08080a'], [1, C.bg]]);
        G.frame(cv, this.ctx.theme(), [], -1, [feed.demo() ? { text: 'DEMO DATA', color: '#ffb020' } : null]);
        const target = cv.target;
        if (this.pick || this.save) cv.target = function () { return this; };       // the page under an open list takes no taps
        TABS.forEach((t, i) => {
            const y = 54 + i * 66, on = t[0] === this.tab;
            if (on) { cv.card(16, y, 252, 58, 10, [[0, A(C.on, 0.22)], [1, A(C.on, 0.05)]]); cv.fillRect(16, y + 10, 4, 38, C.on); }
            cv.text(t[1], 40, y + 26, 21, on ? '#ffffff' : C.text, { font: 'bold', literal: true });
            cv.text(this.about(t[0]), 40, y + 47, 14, on ? C.onHi : C.dim, { literal: true });
            cv.target(16, y, 252, 58, () => { this.tab = t[0]; this.pick = null; this.kick(); }, 'tab:' + t[0], 10);
        });
        cv.fillRect(283, 54, 1, bottom - 60, C.line);
        cv.text(this.dash.lastStatus, X0, bottom - 2, 14, C.label, { literal: true });
        this[this.tab + 'Tab'](cv, bottom - 22);
        cv.target = target;
        if (this.pick) this.drawPick(cv, bottom);
        if (this.save) this.drawSave(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }
    about(t) {
        const m = this.dash.mode();
        if (t === 'setups') { const s = this.current(); return s ? s.name : 'Changed by you'; }
        if (t === 'modes') return (this.get('follow') === 'auto' ? 'Now ' : 'Held: ') + styles.MODE_NAMES[m];
        if (t === 'gauges') return styles.SLOTS.filter((k) => gauges.LIST[this.get(k)]).length + ' values picked';
        if (t === 'colours') return styles.SCHEMES[this.dash.colourOf(m)].name;
        if (t === 'engine') return this.get('redline') + ' rpm';
        if (t === 'warnings') return 'Oil ' + this.words('warnOil', this.get('warnOil'));
        return this.words('units', this.get('units'));
    }

    /* ---------- Setups ---------- */
    values() { const o = {}; styles.COVERS.forEach((k) => { o[k] = this.get(k); }); return o; }
    same(set) { return !!set && styles.COVERS.every((k) => set[k] === undefined || set[k] === this.get(k)); }
    /** An own setup; what an older version didn't keep yet is what that version drew: the default. */
    mine(k) {
        const v = this.ctx.settings.get(k), o = {};
        if (!v || typeof v !== 'object') return null;
        styles.COVERS.forEach((c) => { o[c] = v[c] === undefined && this.item(c) ? this.item(c).default : v[c]; });
        return o;
    }
    current() { return styles.SETUPS.find((s) => this.same(s.set)) || MINE.map((k, i) => ({ name: 'My setup ' + (i + 1), set: this.mine(k) })).find((s) => this.same(s.set)) || null; }
    setupsTab(cv, bottom) {
        label(cv, X0, 70, 'One tap sets the looks, colours and gauges. Change anything after it, then keep it as your own.');
        const n = 4, gap = 14, w = (XW - gap * (n - 1)) / n, h = Math.floor((bottom - 84 - 2 * gap) / 3 - 2);
        styles.SETUPS.forEach((s, i) => {
            const x = X0 + (i % n) * (w + gap), y = 84 + Math.floor(i / n) * (h + gap), on = this.same(s.set);
            const look = s.set.lookPlus, sc = styles.scheme(look, s.set.colourPlus, 100, this.get('tint'));
            box(cv, x, y, w, h, on);
            mini(cv, x + 62, y + h / 2 - 2, 44, look, sc, s.set.centre);
            cv.text(s.name, x + 126, y + 36, 21, '#ffffff', { font: 'bold', literal: true });
            wrap(cv, s.line, x + 126, y + 60, w - 138, 14, 19, C.dim);
            cv.target(x, y, w, h, () => { this.dash.apply(s.set); this.dash.show('plus', 12000); this.kick(); }, 'setup:' + s.id, 14);
        });
        // the driver's own
        const y = 84 + 2 * (h + gap), k = (XW - gap * 2) / 3;
        MINE.forEach((key, i) => {
            const x = X0 + i * (k + gap), m = this.mine(key), on = this.same(m);
            box(cv, x, y, k, h, on);
            if (m) mini(cv, x + 62, y + h / 2 - 2, 44, m.lookPlus, styles.scheme(m.lookPlus, m.colourPlus, 100, this.get('tint')), m.centre);
            cv.text('My setup ' + (i + 1), x + (m ? 126 : 22), y + 36, 21, '#ffffff', { font: 'bold', literal: true });
            cv.text(m ? (on ? 'In use' : 'Tap to use') : 'Empty', x + (m ? 126 : 22), y + 60, 15, on ? C.onHi : C.dim, { literal: true });
            // before the card: the first target under the finger wins
            button(cv, x + k - 142, y + h / 2 - 20, 126, 40, m ? 'Replace' : 'Save here', () => { this.save = { key, i, full: !!m }; if (!m) this.keep(); this.kick(); }, 'save:' + key);
            if (m) cv.target(x, y, k, h, () => { this.dash.apply(m); this.kick(); }, 'use:' + key, 14);
        });
    }
    keep() { const s = this.save; this.save = null; if (s) this.ctx.settings.set(s.key, this.values()); this.kick(); }
    drawSave(cv, bottom) {
        const w = 620, h = 190, x = (W - w) / 2, y = (bottom - h) / 2 + 20, shut = () => { this.save = null; this.kick(); };
        cv.fillRect(0, 36, W, bottom, '#000000b8');
        cv.card(x, y, w, h, 16, [[0, '#241a12'], [1, '#0d0c0c']]);
        cv.text('Replace My setup ' + (this.save.i + 1) + '?', x + 30, y + 52, 26, '#ffffff', { font: 'bold', literal: true });
        cv.text('What it holds now is lost.', x + 30, y + 86, 18, C.dim, { literal: true });
        button(cv, x + w - 180, y + h - 66, 150, 46, 'Replace', () => this.keep(), 'save:yes', true);
        button(cv, x + w - 340, y + h - 66, 150, 46, 'Cancel', shut, 'save:no');
        cv.target(0, 36, W, bottom, shut, 'save:shut');
    }

    /* ---------- Drive modes ---------- */
    modesTab(cv, bottom) {
        const gap = 12, w = (XW - gap * 4) / 5, y = 82, h = bottom - y - 62, now = this.dash.mode();
        label(cv, X0, 70, 'Tap a dial to see it on the cluster for 15 seconds');
        styles.MODES.forEach((m, i) => {
            const x = X0 + i * (w + gap), look = this.dash.lookOf(m), sc = styles.scheme(look, this.dash.colourOf(m, true), 100, this.get('tint'));
            box(cv, x, y, w, h, m === now);
            cv.text(styles.MODE_NAMES[m], x + w / 2, y + 30, 19, '#ffffff', { align: 'center', font: 'bold', literal: true });
            mini(cv, x + w / 2, y + 88, 46, look, sc, this.get('centre'));
            cv.target(x, y, w, 144, () => { this.dash.show(m); this.kick(); }, 'show:' + m, 14);
            [['look', 'Look'], ['colour', 'Colours'], ['panel', 'Left panel'], ['right', 'Right panel']].forEach((r, k) => this.cellRow(cv, x + 10, y + h - 206 + k * 50, w - 20, r[1], styles.key(r[0], m)));
        });
        this.row(cv, X0, bottom - 50, 620, 'follow', 'Change with the drive mode');
        button(cv, X1 - 250, bottom - 46, 250, 42, 'Reset trip and peaks', () => { this.dash.feed.resetTrip(); this.kick(); }, 'reset');
    }
    /** A small two-line cell: the name over the value; a tap opens its choices. */
    cellRow(cv, x, y, w, name, key) {
        cv.roundRect(x, y, w, 48, 8, '#ffffff0c');
        cv.text(name, x + 12, y + 18, 13, C.dim, { literal: true });
        cv.text(fit(cv, this.words(key, this.get(key)), 17, w - 36), x + 12, y + 39, 17, C.onHi, { font: 'bold', literal: true });
        chevron(cv, x + w - 16, y + 24);
        cv.target(x, y, w, 48, () => { this.pick = { key, title: name }; this.kick(); }, 'set:' + key, 8);
    }

    /* ---------- Gauges ---------- */
    gaugesTab(cv, bottom) {
        const feed = this.dash.feed, get = (k) => this.get(k), u = this.dash.units();
        const lw = 400, rh = Math.floor((bottom - 82) / styles.SLOTS.length);
        label(cv, X0, 70, 'Pick a place, then what it shows');
        styles.SLOTS.forEach((s, i) => {
            const y = 80 + i * rh, on = s === this.slot, g = gauges.LIST[get(s)];
            if (on) cv.roundRect(X0, y, lw, rh - 4, 8, A(C.on, 0.24)); else cv.roundRect(X0, y, lw, rh - 4, 8, '#ffffff0a');
            cv.text(SLOT_NAMES[s], X0 + 14, y + rh / 2 + 4, 16, on ? '#ffffff' : C.dim, { literal: true });
            cv.text(g ? g.name : 'Empty', X0 + lw - 14, y + rh / 2 + 4, 17, on ? '#ffffff' : C.onHi, { align: 'right', font: 'bold', literal: true });
            cv.target(X0, y, lw, rh - 4, () => { this.slot = s; const c = gauges.LIST[get(s)]; if (c) this.group = c.group; this.kick(); }, 'slot:' + s, 8);
        });
        // every value, by group, with what the car says now
        const x = X0 + lw + 24, w = X1 - x;
        let cx = x;
        gauges.GROUPS.forEach((n, i) => { cx += chip(cv, cx, 52, n, i === this.group, () => { this.group = i; this.kick(); }, 'group:' + i) + 8; });
        chip(cv, X1 - 84, 52, 'Empty', !gauges.LIST[get(this.slot)], () => this.set(this.slot, 'off'), 'value:off');
        const ids = Object.keys(gauges.LIST).filter((id) => gauges.LIST[id].group === this.group), cols = 2, cw = (w - 12) / cols, ch = Math.min(62, Math.floor((bottom - 104) / Math.ceil(ids.length / cols)) - 8);
        // ask for what is on view, so the numbers here are live even for values no slot shows yet
        if (this.asked !== this.group) { this.asked = this.group; this.askT = time(); }
        const peaks = gauges.GROUPS[this.group] === 'Peaks';
        feed.look = { names: gauges.needs(ids).concat(peaks && get('bcReset') ? ['bc'] : []), until: time() + 3000 };
        ids.forEach((id, i) => {
            const g = gauges.LIST[id], gx = x + (i % cols) * (cw + 12), y = 102 + Math.floor(i / cols) * (ch + 8), on = get(this.slot) === id, r = gauges.read(id, feed, get, u);
            box(cv, gx, y, cw, ch, on);
            cv.text(g.name, gx + 18, y + ch / 2 + 7, 18, '#ffffff', { font: on ? 'bold' : 'label', literal: true });
            const none = r.state === 'none', wait = none && (g.need || []).length && !g.need.some((n) => feed.silent(n)) && time() - this.askT < 15000;
            cv.text(none && /^sprint/.test(id) ? 'no run yet' : none ? (wait ? 'asking the car' : 'no data from the car') : r.text + (r.unit[0] === '°' || r.unit === '%' ? '' : ' ') + r.unit, gx + cw - 18, y + ch / 2 + 7, none ? 15 : 20, none ? C.label : r.state === 'hot' ? '#ff5a4a' : r.state === 'warn' ? '#ffd000' : r.state === 'cold' ? '#4fb4ff' : C.onHi,
                { align: 'right', font: none ? 'label' : 'bold', literal: true });
            cv.target(gx, y, cw, ch, () => this.set(this.slot, id), 'value:' + id, 12);
        });
        if (peaks) this.peaksRows(cv, x, 102 + Math.ceil(ids.length / cols) * (ch + 8) + 10, w);
    }
    /** How long the peaks are kept, the BC button, and what this car says about that button. */
    peaksRows(cv, x, y, w) {
        const f = this.dash.feed, on = this.get('bcReset');
        this.row(cv, x, y, w, 'peakHold', null, 46);
        this.row(cv, x, y + 54, w, 'bcReset', null, 46);
        const say = !on ? '' : time() - f.bcAt < 4000 ? 'BC tapped: peaks cleared' : f.demo() ? 'The BC button is read once the car sends its own data'
            : f.silent('bc') ? 'This car does not report the BC button' : f.bcDown === null ? 'Asking the car for the BC button' : 'This car reports the BC button: tap it to try';
        cv.text(say, x + 2, y + 134, 16, time() - f.bcAt < 4000 ? C.onHi : C.dim, { literal: true });
        button(cv, x + w - 190, y + 108, 190, 40, 'Reset peaks now', () => { f.resetPeaks(); this.kick(); }, 'peaks:reset');
    }

    /* ---------- Colours ---------- */
    coloursTab(cv, bottom) {
        // a drive mode's colours, or with "After dark" the ones that take over at night in every mode
        const night = this.mode === 'night', mode = night || !this.mode ? this.dash.mode() : this.mode, look = this.dash.lookOf(mode);
        const k = night ? styles.NIGHT : styles.key('colour', mode), v = this.get(k), show = () => this.dash.show(mode, 15000, night);
        let cx = X0;
        styles.MODES.forEach((m) => { cx += chip(cv, cx, 52, styles.MODE_NAMES[m], !night && m === mode, () => { this.mode = m; this.dash.show(m); this.kick(); }, 'cmode:' + m) + 10; });
        chip(cv, cx + 20, 52, 'After dark', night, () => { this.mode = 'night'; this.dash.show(this.dash.mode(), 15000, true); this.kick(); }, 'cmode:night');
        const ids = [night ? 'day' : 'own'].concat(Object.keys(styles.SCHEMES)), n = 6, gap = 10, rows = Math.ceil(ids.length / n), w = (XW - gap * (n - 1)) / n, h = Math.floor((bottom - 102 - 58 - (rows - 1) * gap) / rows);
        ids.forEach((id, i) => {
            const x = X0 + (i % n) * (w + gap), y = 102 + Math.floor(i / n) * (h + gap), on = v === id;
            const sc = id === 'day' ? styles.scheme(look, this.dash.colourOf(mode, true), 100, this.get('tint')) : styles.scheme(look, id, 100, this.get(night ? 'tintNight' : 'tint'));
            box(cv, x, y, w, h, on);
            mini(cv, x + 36, y + h / 2 + 3, Math.min(25, h / 2 - 12), look === 'off' ? 'sport' : look, sc, this.get('centre'));
            cv.text(id === 'own' ? 'Match the look' : id === 'day' ? 'Same as by day' : sc.name, x + 70, y + h / 2 - 2, 15, '#ffffff', { font: 'bold', literal: true });
            [sc.head, sc.gear].concat(sc.lights).forEach((c, j) => cv.circle(x + 75 + j * 15, y + h / 2 + 16, 4.5, hex(c)));
            cv.target(x, y, w, h, () => { this.set(k, id); show(); }, 'scheme:' + id, 14);
        });
        // the bottom row: brightness by day and in the dark, the gauges in the set's colour, and every mode at once
        this.row(cv, X0, bottom - 50, 290, 'bright');
        this.row(cv, X0 + 302, bottom - 50, 320, 'brightNight');
        if (!night || v !== 'day') this.row(cv, X0 + 634, bottom - 50, 320, night ? 'tintNight' : 'tint', 'Colour the gauges too');
        if (night) wrap(cv, 'In every drive mode while the car\'s light sensor says it is dark.', X1 - 300, bottom - 38, 300, 16, 20, C.dim);
        else button(cv, X1 - 300, bottom - 46, 300, 42, 'Use in every mode', () => { const o = {}; styles.MODES.forEach((m) => { o[styles.key('colour', m)] = v; }); this.dash.apply(o); this.kick(); }, 'scheme:all');
    }

    /* ---------- Engine, Settings ---------- */
    engineTab(cv, bottom) { this.rows(cv, bottom, ENGINE, "Your engine's data: it sets the ends of the scales and the shift lights"); }
    warningsTab(cv, bottom) {
        this.rows(cv, bottom, WARN, 'Blue while it warms up, yellow a little before the limit, red from it on. Normal is the middle of the oil and water bars.', 46);
        const f = this.dash.feed, u = this.dash.units(), car = ['FL', 'RL'].map((c) => f.tyre('tgt', c)), say = (v) => gauges.text('press', v, u).join(' ');
        const lines = [
            car[0] === null && car[1] === null ? 'This car has not said which tyre pressures it wants. Until it does, or you pick your own, yellow is ' + say(2.1) + ' and red ' + say(1.9) + '.'
                : 'The car asks for ' + say(car[0]) + ' in front and ' + say(car[1]) + ' behind.',
            'Tyres: yellow from 7 % under the target or 15 % over it, red from 15 % under.',
            'Temperatures: the car gives no limits. Oil and water: what B58 owners and tuners report. Transmission and intake: cautious guesses.',
        ];
        lines.forEach((s, i) => cv.text(s, X0 + 2, 384 + i * 26, 16, C.dim, { literal: true }));
    }
    settingsTab(cv, bottom) { this.rows(cv, bottom, GENERAL, 'Settings'); }
    rows(cv, bottom, keys, title, most) {
        label(cv, X0, 70, title);
        const per = Math.ceil(keys.length / 2), gap = 20, w = (XW - gap) / 2, h = Math.min(most || 58, Math.floor((bottom - 84) / per) - 8);
        keys.forEach((k, i) => this.row(cv, X0 + Math.floor(i / per) * (w + gap), 84 + (i % per) * (h + 8), w, k, null, h));
    }
    /** A setting: a switch for on / off, else its value; a tap turns it or opens its choices. */
    row(cv, x, y, w, k, name, h) {
        const s = this.item(k), v = this.get(k), hh = h || 50, mid = y + hh / 2;
        box(cv, x, y, w, hh, false);
        cv.text(name || s.label, x + 18, mid + 7, 18, C.text, { literal: true });
        if (s.type === 'bool') {
            cv.roundRect(x + w - 80, mid - 15, 62, 30, 15, v ? C.on : '#ffffff22');
            cv.circle(v ? x + w - 33 : x + w - 65, mid, 11, v ? '#ffffff' : '#c9d1dc');
            cv.target(x, y, w, hh, () => this.set(k, !v), 'set:' + k, 12);
            return;
        }
        cv.text(this.words(k, v), x + w - 38, mid + 7, 18, C.onHi, { align: 'right', font: 'bold', literal: true });
        chevron(cv, x + w - 22, mid);
        cv.target(x, y, w, hh, () => { this.pick = { key: k, title: name || s.label }; this.kick(); }, 'set:' + k, 12);
    }

    /** A setting's choices over the page, in as many columns as they need. */
    drawPick(cv, bottom) {
        const p = this.pick, s = this.item(p.key), all = s.type === 'number' ? s.steps : s.options.map((o) => o[0]), now = this.get(p.key);
        const room = Math.floor((bottom - 130) / 46), cols = Math.max(1, Math.ceil(all.length / room)), cw = cols > 3 ? 226 : cols > 1 ? 300 : 520, rows = Math.ceil(all.length / cols);
        const w = cols * cw + 32, h = 72 + rows * 46, x = (W - w) / 2, y = Math.max(44, (bottom + 40 - h) / 2), shut = () => { this.pick = null; this.kick(); };
        cv.fillRect(0, 36, W, bottom, '#000000b8');
        cv.card(x, y, w, h, 16, [[0, '#241a12'], [1, '#0d0c0c']]);
        cv.strokeRoundRect(x, y, w, h, 16, 1, A(C.on, 0.35));
        cv.text(p.title, x + 30, y + 38, 20, '#ffffff', { font: 'bold', literal: true });
        all.forEach((v, i) => {
            const bx = x + 16 + Math.floor(i / rows) * cw, by = y + 56 + (i % rows) * 46, on = v === now;
            if (on) cv.roundRect(bx, by, cw - 6, 42, 8, A(C.on, 0.4));
            cv.text(fit(cv, this.words(p.key, v), 18, cw - 34), bx + 16, by + 28, 18, on ? '#ffffff' : C.text, { font: on ? 'bold' : 'label', literal: true });
            cv.target(bx, by, cw - 6, 42, () => {
                this.pick = null;
                if (p.key === 'boostMax' && !v) this.dash.feed.forgetBoost();      // also when it was picked before: learn again
                this.set(p.key, v);
                const m = styles.MODES.find((q) => ['look', 'colour', 'panel', 'right'].some((t) => styles.key(t, q) === p.key));
                if (m) this.dash.show(m);                  // a mode's own choice: show it
            }, 'pick:' + v, 8);
        });
        cv.target(0, 36, W, bottom, shut, 'pick:shut');
    }
}

/* ---------- small pieces ---------- */
function label(cv, x, y, s) { cv.text(s, x, y, 16, C.dim, { literal: true }); }
function box(cv, x, y, w, h, on) {
    cv.card(x, y, w, h, 12, on ? [[0, A(C.on, 0.2)], [1, A(C.on, 0.05)]] : [[0, '#ffffff10'], [1, '#ffffff06']]);
    cv.strokeRoundRect(x, y, w, h, 12, on ? 2 : 1, on ? C.on : C.line);
}
function chip(cv, x, y, text, on, run, key) {
    const w = cv.textWidth(text, 16, { font: 'bold', literal: true }) + 30;
    cv.roundRect(x, y, w, 38, 19, on ? C.on : '#ffffff14');
    cv.text(text, x + w / 2, y + 25, 16, on ? '#140a02' : C.off, { align: 'center', font: 'bold', literal: true });
    cv.target(x, y, w, 38, run, key, 19);
    return w;
}
function button(cv, x, y, w, h, text, run, key, main) {
    cv.roundRect(x, y, w, h, h / 2, main ? C.on : '#ffffff1c');
    cv.text(text, x + w / 2, y + h / 2 + 6, 16, main ? '#140a02' : C.text, { align: 'center', font: 'bold', literal: true });
    cv.target(x, y, w, h, run, key, h / 2);
}
function chevron(cv, x, y) { cv.line(x - 4, y - 6, x + 2, y, 2.2, C.dim); cv.line(x + 2, y, x - 4, y + 6, 2.2, C.dim); }
function fit(cv, s, size, w) {
    let t = s;
    while (t.length > 3 && cv.textWidth(t, size, { font: 'bold', literal: true }) > w) t = t.slice(0, -1);
    return t;
}
function wrap(cv, s, x, y, w, size, lead, c) {
    let line = '', n = 0;
    s.split(' ').concat([null]).forEach((word) => {
        const next = word === null ? null : line ? line + ' ' + word : word;
        if (next !== null && cv.textWidth(next, size, { literal: true }) <= w) { line = next; return; }
        cv.text(line, x, y + n++ * lead, size, c, { literal: true });
        line = word;
    });
}
/** A look in its colours, small: the shape of its rev counter, the big digit in the middle. */
function mini(cv, x, y, r, look, sc, centre) {
    const head = hex(sc.head), tail = hex(sc.tail);
    if (look === 'off') { cv.strokeRoundRect(x - r, y - r * 0.6, 2 * r, r * 1.2, 6, 1.5, '#ffffff40'); cv.text('BMW', x, y + 5, 14, C.dim, { align: 'center', font: 'bold', literal: true }); return; }
    const gear = centre === 'gear' || centre === 'shift' || ((!centre || centre === 'look') && look !== 'electric' && look !== 'comfort');
    if (look === 'track') {
        const n = 9, bw = 2.3 * r / n;
        for (let i = 0; i < n; i++) cv.fillRect(x - 1.15 * r + i * bw, y - r * 0.85, bw - 2, 5, hex(sc.lights[Math.floor(i / 3)]));
        cv.gradientRect(x - 1.15 * r, y - r * 0.62, 1.7 * r, r * 0.3, [[0, head], [1, tail]]);
        cv.fillRect(x + 0.55 * r, y - r * 0.62, 2, r * 0.3, '#ffffff');
        cv.fillRect(x + 0.9 * r, y - r * 0.62, 0.25 * r, r * 0.3, A(hex(sc.hot), 0.5));
    } else if (look === 's720') {
        cv.arc(x, y, r * 0.93, r, 190, 450, '#ffffff30');
        cv.arc(x, y, r * 0.62, r * 0.9, 190, 380, head, { ramp: ['#000000', tail] });
        cv.arc(x, y, r * 0.9, r, 190, 380, head, { ramp: [tail, head] });
        cv.arc(x, y, r * 0.93, r, 425, 450, hex(sc.hot));
        cv.line(x + r * 0.2, y - r * 0.55, x + r * 0.36, y - r * 0.98, 2.4, '#ffffff');
    } else if (look === 'senna') {
        // an arch from a circle far below
        const R = r * 3.2, cy = y + R - r * 0.95;
        for (let i = 0; i < 3; i++) cv.arc(x, cy, R, R + 4, 340 + i * 13.6, 352.4 + i * 13.6, hex(sc.lights[i]));
        cv.arc(x, cy, R - 10, R - 6, 339, 381, '#ffffffb0');
        cv.arc(x, cy, R - 10 - r * 0.28, R - 11, 339, 366, head, { ramp: [tail, head] });
        cv.arc(x, cy, R - 10, R - 6, 375, 381, hex(sc.hot));
    } else if (look === 's750') {
        for (let i = 0; i < 3; i++) cv.fillRect(x - 1.15 * r + i * 0.77 * r, y - r * 0.85, 0.77 * r - 2, 3, hex(sc.lights[i]));
        cv.gradientRect(x - 1.15 * r, y - r * 0.7, 1.6 * r, r * 0.3, [[0, hex(sc.speed)], [1, '#3a3c40']]);
        cv.fillRect(x + 0.9 * r, y - r * 0.5, 0.25 * r, 3, hex(sc.hot));
        cv.fillRect(x - r * 0.5, y + r * 0.72, r, 2, hex(sc.accent));
    } else {
        const thick = look === 'electric' ? 0.2 : look === 'sport' ? 0.3 : 0.07;
        cv.arc(x, y, r * (1 - Math.min(0.1, thick)), r, 225, 495, '#ffffff30');
        cv.arc(x, y, r * (1 - thick), r, 225, 415, head, { ramp: [tail, head] });
        cv.arc(x, y, r * 0.93, r, 462, 495, hex(sc.hot));
    }
    cv.text(gear ? '4' : '88', x, y + r * (look === 'track' || look === 'senna' || look === 's750' ? 0.62 : 0.3), r * (gear ? 0.85 : 0.72), hex(gear ? sc.gear : sc.speed), { align: 'center', font: 'num', literal: true });
}

module.exports = Page;
