'use strict';
/**
 * feed.js - what the car says, as plain metric numbers (null = not known).
 *
 *   const feed = new Feed(ctx, (key) => setting);
 *   feed.onMode(fn)            // the drive mode changed
 *   feed.need(['boost', ...])  // the control-unit reads worth making now (config.units "name"s)
 *   feed.num('oil')            // a value by name (see num)
 *   feed.mode                  // 'eco' | 'comfort' | 'sport' | 'plus' | 'individual' | null
 *   feed.hold() / feed.drop()  // the car is switching on or off: make no layers / take them down
 *
 * Sources: the kit's Car (rpm, speed, temperatures, g, gear, torque over SOME/IP), BMW's own fields for fuel,
 * tyres, outside temperature, boost and drive mode, and read-only control-unit reads (UDS 22 / OBD 01 through the
 * kit's ReadOnlyDiag, which refuses everything else) for what SOME/IP lacks: app.json config.units.
 * Plain Node 8 (the car runs 8.16.2). Signal handlers never throw.
 */
const Car = require('./kit/car');
const { now: time } = require('./clock');

const isNum = (v) => typeof v === 'number' && isFinite(v);
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const FRESH_MS = 3000;
const REVS_MS = 40;                                        // as other cluster apps read them in cars
const GEARS = [5, 3.2, 2.143, 1.72, 1.313, 1, 0.823, 0.64];     // ZF 8HP, 1st to 8th: what the gearbox makes of the engine's torque
const BOOST_START = 1.2;                               // bar: full boost until the engine has shown its own
// FES ActualValueModeDrivingExperience2 on the wire -> our mode (15..23: plug-in hybrids)
const MODES = {
    1: 'sport', 2: 'plus', 3: 'individual', 4: 'comfort', 5: 'comfort', 6: 'comfort', 7: 'eco', 8: 'eco', 9: 'eco', 10: 'comfort',
    15: 'sport', 16: 'individual', 17: 'comfort', 18: 'eco', 19: 'comfort', 20: 'eco', 21: 'eco', 22: 'comfort', 23: 'plus', 28: 'sport',
};

/** The drive mode from FES, as a wire number or its enum name. */
function modeOf(raw) {
    if (raw && typeof raw === 'object') return modeOf(raw.name === undefined ? raw.value : raw.name);
    const v = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
    if (typeof v === 'number') return MODES[v] || null;
    const u = String(v || '').trim().toUpperCase().replace(/^PHEV_/, '');
    if (/^SPORT/.test(u)) return /INDIVID/.test(u) ? 'individual' : /PLUS|EXPERT/.test(u) ? 'plus' : 'sport';
    if (u === 'BOOST') return 'sport';
    if (/^(ECO|EFFICIEN|ELECTRIC|HYBRID_ECO)/.test(u)) return 'eco';
    if (/^(COMFORT|ADAPTIVE|HYBRID|BATTERYCONTROL)/.test(u)) return 'comfort';
    return null;
}
/** An M car's engine mode (MDrive): 1 Efficient, 2 Sport, 3 Sport Plus. Its FES stays on Comfort. */
function mModeOf(v) {
    const raw = v && typeof v === 'object' ? v.controlDisplayEngineMode : v;
    return { 1: 'comfort', 2: 'sport', 3: 'plus', KOMFORT: 'comfort', SPORT: 'sport', SPORT_PLUS: 'plus' }[typeof raw === 'string' ? raw.trim().toUpperCase() : raw] || null;
}

const CRUISE = { OFF: 0, ACTIVE_GREEN: 1, INACTIVE_GREY: 2 };                                        // DisplayDataServer2 ldmSetSpeedColour
const LDM = { LDM_OFF: 0, LDM_ACTIVE: 1, LDM_UEBERTRETEN: 1, LDM_STANDBY: 2, LDM_CRITICAL: 2, LDM_BRAKE_ONLY: 2, 2: 1, 3: 2, 4: 2, 5: 2 };   // DisplayDataServer ldmSymColor
/** Cruise control as BMW's cluster is told to draw it: { state: 0 off, 1 holding the speed, 2 standing by; set }, or null. */
function cruiseOf(colour, names, set) {
    const c = colour && typeof colour === 'object' ? (colour.name === undefined ? colour.value : colour.name) : colour;
    const state = names[c] !== undefined ? names[c] : c === 0 || c === 1 || c === 2 ? c : null;
    return state === null ? null : { state, set: state && isNum(set) && set > 0 && set < 400 ? set : null };
}

/**
 * Which way the car indicates: 'left' | 'right' | 'both' (hazards and the like) | 'off', or null when v doesn't say. It
 * comes as the stalk's state or as the function that flashes the lamps, each a name or a number; a flash that confirms
 * locking or unlocking is no turn signal.
 */
const STALK = ['off', 'left', 'right', 'left', 'right', null, null, null, 'both'];
const FLASHING = { left: [7, 9, 18, 20, 22], right: [8, 10, 19, 21, 23], both: [1, 5, 6, 11, 12, 13, 16, 17, 24, 25], off: [0, 2, 3, 4, 14, 15, 26] };
function sideOf(v) {
    const pick = (x) => (x && typeof x === 'object' ? (x.name === undefined ? x.value : x.name) : x);
    const read = (x, map) => {
        const raw = pick(x), s = String(raw === undefined || raw === null ? '' : raw).trim().toUpperCase();
        if (s === '') return null;
        if (/^\d+$/.test(s)) return map(Number(s));
        if (/QUITTIER|ANKUENDIG|REVERSIER|_AUS$/.test(s)) return 'off';
        return /LINKS/.test(s) ? 'left' : /RECHTS/.test(s) ? 'right' : /WARNBLINK|CRASH|DWA|UEBERFALL|BEIDSEITIG/.test(s) ? 'both' : null;
    };
    if (!v || typeof v !== 'object') return null;
    const stalk = read(v.controlIndicateDirection, (n) => STALK[n] || null);
    const lamps = read(v.activeFunctionIndicateDirection, (n) => Object.keys(FLASHING).find((k) => FLASHING[k].indexOf(n) >= 0) || null);
    return stalk && stalk !== 'off' ? stalk : lamps || stalk;
}

/** What the kit's simulated drive doesn't have. */
const DEMO = {
    boost: (d) => (d.throttle > 0.9 ? Math.min(1.25, 0.2 + d.rpm / 4200) : d.throttle > 0 ? 0.25 : 0.02),
    load: (d) => Math.min(1, d.torque * d.rpm / 9549 / 400),
    throttle: (d) => d.throttle * 100,
    trans: (d) => d.oil * 0.85,
    intake: () => 34, ambient: () => 21, range: () => 452, fuel: () => 62, b48: () => 78, b48a: (d) => (d.gLong < -0.2 ? -32 : 12),
    oilPress: (d) => 1.2 + d.rpm / 1900, boostTarget: (d) => (d.throttle > 0.9 ? 1.25 : 0.25), lowFuel: () => 5.6, chargeAir: (d) => 32 + d.throttle * 9, exhaust: (d) => 380 + d.rpm / 20, oilLevel: () => 0.8,
    xdrive: (d) => 8 + d.throttle * 34, frontNm: (d) => d.torque * d.throttle * 0.9, lambda: (d) => (d.throttle > 0.9 ? 0.86 : 1), knock: () => 0, wastegate: (d) => 70 - d.throttle * 55, airCharge: (d) => 30 + d.throttle * 130, ethanol: () => 9, fuelFlow: (d) => Math.max(0.8, d.torque * d.rpm / 9549 * 0.33),
    timing: (d) => 8 + d.rpm / 500, rail: (d) => 60 + d.rpm / 40, volts: () => 14.2, baro: () => 101,
};
const DEMO_TYRES = { tgt: { FL: 2.4, FR: 2.4, RL: 2.6, RR: 2.6 }, p: { FL: 2.4, FR: 2.4, RL: 2.6, RR: 2.5 }, t: { FL: 41, FR: 43, RL: 46, RR: 47 } };

class Feed {
    constructor(ctx, get) {
        this.ctx = ctx; this.log = ctx.log; this.get = get;
        this.cfg = ctx.spec.config || {};
        this.mode = null; this.modeFns = []; this.stateFns = []; this.turnFns = []; this.nightFns = [];
        this.sides = ['off', 'off'];                   // the turn signals, as each of the car's two signals has them
        this.night = false;                            // the car's light sensor
        this.v = {};                                   // name -> [value, when] for what isn't in Car
        this.tyres = { p: {}, t: {}, tgt: {} };       // tgt: the pressure the car wants in each
        this.carUnits = {};
        this.needs = [];
        this.dashOn = false;                           // our cluster is shown (dash.js)
        this.look = null;                              // { names, until }: reads the settings page wants for a moment
        this.fesWorks = false; this.mCar = false; this.program = null;
        this.state = undefined; this.stateKnown = null;
        this.trip = { km: 0, ms: 0, at: 0 };
        this.peak = {};                                // name -> the highest value, of the last while (setting peakHold) or since a reset
        this.sprints = { last: null, best: null }; this.sprintAt = this.sprintFrom = this.sprintOff = null;       // 0 to 60 mph or 100 km/h (_sprint)
        this.peakRuns = []; this.peakFor = 0;          // [{ at, v }]: the highest of each slice of that while
        this.cruiseNow = null; this.cruiseNew = false; this.cruiseVotes = 0; this.cruiseMiles = null;      // cruise control, and its speed's unit (null: not known)
        this.bcDown = null; this.bcAt = 0;             // the BC button: held now (null: not read yet), last tap
        this.boostRun = [];                            // [when, bar]: the last half second
        const kept = ctx.settings.get('_boost');
        this.learnt = kept && isNum(kept.bar) ? { bar: kept.bar, full: kept.full === true } : { bar: 0, full: false };
        this.g = { lat: 0, long: 0 };
        this.car = new Car(ctx, ['rpm', 'speed', 'temps', 'accel', 'gear', 'torque'], this._signals());
        this.car.onSample((d, t) => this._sample(d, d.demo ? t : time()), () => { this.g = { lat: 0, long: 0 }; this.resetTrip(); });
        // the revs also asked for between the car's own messages (10 to 20 a second), while the engine runs
        this.car.poll('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', REVS_MS, () => this.car.live.rpm > 0 && this.dashOn && !this.drop() && !this.hold());
        this._units();
    }

    put(name, value) { this.v[name] = [value, time()]; }
    /** A kept value not older than ms (default: any age). */
    kept(name, ms) { const x = this.v[name]; return x && isNum(x[0]) && (!ms || time() - x[1] < ms) ? x[0] : null; }

    onMode(fn) { this.modeFns.push(fn); }
    onState(fn) { this.stateFns.push(fn); }
    _setMode(m, from) {
        if (!m || m === this.mode) return;
        this.mode = m;
        this.log.info('drive mode: ' + m + ' (' + from + ')');
        this.modeFns.forEach((fn) => fn(m));
    }

    _signals() {
        const tyre = (kind, name, conv) => (v) => CORNERS.forEach((c) => { this.tyres[kind][c] = conv(v && v[name + c + 'H']); });
        return {
            'de.bmw.infrastructure.VehicleCondition': { VehicleCondition: (v) => this._vehicleState(v && v.statusConditionVehicle) },
            'de.bmw.infotainment.KombiIF': {
                statusRangeTankStatus: (v) => {
                    const f = v && v.fluidLevelFuelTank, r = v && v.range;
                    if (isNum(f) && f >= 0 && f < 255) this.put('fuelL', f);
                    if (isNum(r) && r >= 0 && r < 4095) this.put('range', r);
                },
            },
            // the car never notifies tyre values, so they are read every 10 s
            'de.bmw.infotainment.vehicle.TPMS': {
                $pollMs: 10000,
                statusTyrePressure: tyre('p', 'actualValuePressureTyre', (x) => this._bar(x)),
                statusTargetTyrePressure: tyre('tgt', 'targetPressureTyre', (x) => { const b = this._bar(x); return b >= 1 && b <= 6 ? b : null; }),
                statusTyreTemperature: tyre('t', 'actualValueTemperatureTyre', (x) => this._tyreC(x)),
            },
            'de.bmw.body.Light': {
                StatusFunctionsIndicators: (v) => this._indicate(v, 0),
                StatusFunctionsIndicators2: (v) => this._indicate(v, 1),
            },
            'de.bmw.infotainment.vehicle.Vehicle': {
                // the car's light sensor: 1 day, 2 night, 0 no change
                statusDayNightChangeOver: (v) => {
                    let x = v && typeof v === 'object' ? v.dayNightChangeOver : v;
                    if (x && typeof x === 'object') x = x.name === undefined ? x.value : x.name;
                    const n = x === 2 || x === 'NACHT' ? true : x === 1 || x === 'TAG' ? false : null;
                    if (n === null || n === this.night) return;
                    this.night = n; this.log.info('the car says it is ' + (n ? 'night' : 'day')); this.nightFns.forEach((f) => f());
                },
                statusNewCurrentUnitsStatusExt: (v) => {
                    const pick = (map, x) => map[x] || (typeof x === 'string' ? x : null);
                    this.carUnits = {
                        press: pick({ 1: 'BAR', 2: 'KPA', 3: 'PSI' }, v && v.unitOfMeasurementAirPressure),
                        temp: pick({ 1: 'C', 2: 'F' }, v && v.unitOfMeasurementTemperature),
                    };
                },
            },
            'de.bmw.infrastructure.EnvironmentalInformation': {
                ExteriorTemperature: (v) => { const t = v && v.temperatureExterior; if (isNum(t) && t !== 255) this.put('ambient', t * 0.5 - 40); },
            },
            'de.bmw.infrastructure.analytics.BasicDataSet': {
                // some cars leave this at one number for ever, so it counts only once it has moved
                basicDataSet: (v) => {
                    this._split(v);
                    const raw = v && v.valueTemperatureTransmissionOil;
                    if (!isNum(raw) || raw === 255) return;
                    if (this.bds === undefined) this.bds = raw;
                    if (raw !== this.bds) { this.bds = null; this.put('transBds', raw - 48); }
                },
            },
            // two generations of what the cluster is told to draw; the newer one counts once it has shown anything but "off"
            'de.bmw.infotainment.displaydata.DisplayDataServer2': {
                functionalLibraryData: (v) => { const l = v && v.ldmSetSpeed, c = l && cruiseOf(l.ldmSetSpeedColour, CRUISE, l.ldmSetSpeedValue); if (c) this._cruise(c, true); },
            },
            'de.bmw.infotainment.displaydataserver.DisplayDataServer': {
                functionalLibraryData: (v) => { const c = v && cruiseOf(v.ldmSymColor, LDM, v.cruiseCtrlSpeedHUD); if (c) this._cruise(c, false); },
            },
            'de.bmw.infotainment.misc.MDrive': {
                controlDisplayMSystems: (v) => {
                    const all = JSON.stringify(v), m = mModeOf(v);
                    if (all !== this.mRaw) { this.mRaw = all; this.log.info('M Setup: ' + all); }       // what else an M car says there
                    this.mCar = this.mCar || !!m; if (m && !this.fesWorks) this._setMode(m, 'M Drive');
                },
                dataDisplayGearbox: (v) => {
                    const p = v && v.displayProgramGearbox;
                    this.program = p === 1 || /^S_/.test(String(p)) ? 'S' : p === 2 || /^M_/.test(String(p)) ? 'M' : null;
                },
            },
            'de.bmw.infotainment.drivingexcitement.FES': {
                statusSwitchDriveDynamicSport2: (v) => this._boost(v && v.displayBoostPressure),
                statusVehicleDynamicEngine: (v) => { const p = v && v.displaySportEnginePower; if (isNum(p) && p >= 0 && p <= 150) this.put('powerPct', p); },
                statusFESVehicleDynamicSwitchHMI: (v) => {
                    const raw = v && v.actualValueModeDrivingExperience, m = modeOf(raw);
                    if (!m) {
                        if (raw !== this.oddMode) { this.oddMode = raw; this.log.info('drive mode not recognised: ' + JSON.stringify(raw)); }
                        return;
                    }
                    if (m !== 'comfort') this.fesWorks = true;          // not an M car whose FES is stuck on Comfort
                    if (this.mCar && !this.fesWorks) return;
                    this._setMode(m, 'FES ' + raw);
                },
            },
        };
    }

    /* ---------- tyres: 0.1 x the car's own pressure unit; its own degrees + 40 ---------- */
    _bar(raw) {
        if (!isNum(raw) || raw < 0 || raw >= 65532) return null;
        const v = raw / 10, k = { BAR: 1, KPA: 0.01, PSI: 1 / 14.5038 }[this.carUnits.press];
        if (k) return v * k;
        return v >= 60 ? v / 100 : v >= 7 ? v / 14.5038 : v;          // unit not said: by size
    }
    _tyreC(raw) {
        if (!isNum(raw) || raw < 0 || raw >= 65535) return null;
        return this.carUnits.temp === 'F' ? (raw - 72) * 5 / 9 : raw - 40;
    }

    /**
     * The sport display's boost: 0.01 bar a step, or 0.1 psi in a car set to psi (seen by a Redline user: 20 psi sent
     * as 200). Some cars send one number for ever, so it counts only once it has moved; until then the engine unit is
     * asked (app.json boostAbs).
     */
    _boost(raw) {
        if (!isNum(raw) || raw === 255 || raw < 0) return;
        if (this.boostFirst === undefined) this.boostFirst = raw;
        if (raw !== this.boostFirst) this.boostMoved = true;
        if (this.boostMoved) this.put('boostFes', this.carUnits.press === 'PSI' ? raw * 0.1 / 14.5038 : raw * 0.01);
    }
    /**
     * How xDrive shares the drive, as the car says it: 0.01 % a step for the rear axle, taken when its qualifier says valid. A car
     * that doesn't fill it sends 0 or 65535 (cauliflowermossgrape's M Vitals, MIT). Else it is worked out from the transfer case (_front).
     */
    _split(v) {
        const raw = v && v.valueDistributionLongitudinalTorqueRearAxisFrontAxis, q = v && v.qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis;
        if (!isNum(raw) || raw <= 0 || raw > 10000 || !(q === undefined || q === null || q === 2 || q === 10 || /^SIGNALWERT_IST_GUELTIG/.test(String(q)))) return;
        this.put('splitCar', 100 - raw * 0.01);
    }
    /** The front axle's torque from the transfer case: its share of what the gearbox puts out. An estimate, and none while the engine hardly pulls. */
    _front(nm) {
        const d = this.car.data(), out = isNum(d.torque) ? d.torque * (GEARS[d.gear - 1] || 0) : 0;
        if (nm <= 5) this.put('splitFront', 0); else if (out > 50) this.put('splitFront', Math.min(100, nm / out * 100));
    }
    /** Keeps the most boost this engine has held for a third of a second, and whether that was with the engine near full load. */
    _learn(t) {
        const b = this.num('boost'), r = this.boostRun, L = this.learnt;
        if (b === null || b > 3) { r.length = 0; return; }
        r.push([t, b]);
        while (t - r[0][0] > 500) r.shift();
        if (t - r[0][0] < 330) return;
        const held = Math.min.apply(null, r.map((x) => x[1]));
        if (held > L.bar) L.bar = Math.round(held * 100) / 100;
        if (held >= 0.5 && held > L.bar * 0.9 && this.num('load') >= 0.85) L.full = true;
    }
    /** Full boost, bar: the driver's number, else the most this engine has shown (a usual figure until it has been near full load). */
    boostTop() {
        const own = this.get('boostMax'), L = this.learnt;
        if (own > 0) return own;
        if (this.demo()) return 1.25;
        return L.bar > BOOST_START || L.full ? L.bar : BOOST_START;
    }
    forgetBoost() { this.learnt = { bar: 0, full: false }; this.boostRun = []; this.ctx.settings.set('_boost', { bar: 0, full: false }); }

    /* ---------- switching on and off ----------
     * cluster-render turns itself off for good when the cluster goes away twice just after a layer was made, so no
     * layer is made while the car switches on or off, and ours come down when it switches off (the guard in
     * cauliflowermossgrape's Redline, MIT). A car that never sends the state is not held back. */
    /** The two indicator signals say the same; a car may fill only one, so each counts by itself. */
    _indicate(v, i) {
        const s = sideOf(v), was = this.turn();
        if (s === null) return;
        this.sides[i] = s;
        if (this.turn() !== was) this.turnFns.forEach((f) => f());
    }
    /** 'left' | 'right' | 'both' | 'off': which way the car indicates. The car says it once, not for each flash. */
    turn() {
        if (this.demo()) return { 1: 'left', 3: 'right' }[Math.floor(time() / 4000) % 6] || 'off';
        return this.drop() ? 'off' : this.sides.find((s) => s !== 'off') || 'off';
    }
    _cruise(c, newer) {
        if (newer && c.state) this.cruiseNew = true;
        if (newer !== !!this.cruiseNew) return;
        const was = this.cruiseNow;
        if (was && was.state === c.state && was.set === c.set) return;
        this.cruiseNow = c;
        if (!was || was.state !== c.state) this.log.info('cruise control: ' + ['off', 'holding', 'standing by'][c.state] + ', set ' + c.set);
    }
    /**
     * The set speed comes in the unit the car's own cluster shows, which the signal doesn't name. It is taken to be the app's
     * until cruise control has held a speed for a while: then the set speed fits the real one in only one of the two.
     */
    _cruiseUnit(kmh) {
        const c = this.cruiseNow;
        if (!c || c.state !== 1 || !c.set || !(kmh > 30)) return;
        const r = c.set / kmh, vote = Math.abs(r - 1.02) < 0.06 ? -1 : Math.abs(r * 1.609344 - 1.02) < 0.06 ? 1 : 0;
        this.cruiseVotes = Math.max(-400, Math.min(400, this.cruiseVotes + vote));
        if (Math.abs(this.cruiseVotes) >= 100) this.cruiseMiles = this.cruiseVotes > 0;
    }
    /** Cruise control: { on: holding the speed, set: in mph (miles) or km/h, or null }; null when it is off. */
    cruise(miles) {
        if (this.demo()) return { on: this.mode === 'eco' || this.mode === 'comfort' || !this.mode, set: miles ? 65 : 105 };
        const c = this.cruiseNow;
        if (!c || !c.state) return null;
        const car = this.cruiseMiles === null ? miles : this.cruiseMiles;
        return { on: c.state === 1, set: c.set === null ? null : Math.round(car === miles ? c.set : car ? c.set * 1.609344 : c.set / 1.609344) };
    }
    _vehicleState(raw) {
        if (raw === undefined || raw === null) return;
        const n = Car.conditionOf(raw), before = [this.hold(), this.drop()].join();
        this.stateKnown = n !== undefined;
        if (n !== undefined) this.state = n;
        if ([this.hold(), this.drop()].join() === before) return;
        this.log.info('vehicle state ' + raw);
        this.stateFns.forEach((fn) => fn());
    }
    hold() { const s = this.state; return this.stateKnown === false || (isNum(s) && (s <= 5 || s === 8 || s === 12)); }
    drop() { const s = this.state; return isNum(s) && (s <= 5 || s === 12); }

    /* ---------- read-only control-unit reads: one at a time, only what is shown ---------- */
    need(names) { this.needs = names; }
    _units() {
        const jobs = (this.cfg.units || []).map((u) => Object.assign({ next: 0, miss: 0 }, u));
        this.jobs = jobs;
        if (!jobs.length) return;
        let rd = null, busy = false;
        try {
            const { ReadOnlyDiag } = require('./kit/readonly-diag');
            const { DidReader } = require('./kit/dids');
            const link = new ReadOnlyDiag(this.ctx.signals, this.log, { silentAfter: Infinity });
            Promise.resolve().then(() => link.init()).catch((e) => this.log.info('control units not reachable: ' + (e && e.message || e)));
            rd = new DidReader(link, { ecu: 18 });
        } catch (e) { this.log.info('control units off: ' + (e && e.message || e)); return; }
        this.unitTimer = setInterval(() => {
            if (busy || this.demo() || this.drop()) return;            // a car that is off is left to sleep
            const now = time();
            // the one waiting longest goes first, so a fast one (boost) never starves the rest
            const due = jobs.filter((j) => now >= j.next && (this.needs.indexOf(j.name) >= 0 || (this.look && now < this.look.until && this.look.names.indexOf(j.name) >= 0)) && !(j.unless && this.kept(j.unless, FRESH_MS) !== null));
            const job = due.sort((a, b) => a.next - b.next)[0];
            if (!job) return;
            busy = true;
            rd.value(job.name, job.from).then((v) => {
                if (isNum(v)) {
                    if (job.miss || !this.v[job.name]) this.log.info(job.name + ': ' + v.toFixed(2) + ' from control unit ' + job.from[0].ecu);
                    this.put(job.name, v); job.miss = 0;
                    if (job.name === 'bc') this._button(v);
                    if (job.name === 'frontNm') this._front(v);
                } else if (++job.miss === 3) this.log.info(job.name + ': this car gives no answer; asked again every ' + Math.round((job.retryMs || 60000) / 1000) + ' s');
                job.next = time() + (job.miss >= 3 ? job.retryMs || 60000 : job.everyMs);
            }).catch((e) => {
                job.next = time() + (job.retryMs || 60000);
                this.log.info(job.name + ': ' + (e && e.message || e));
            }).then(() => { busy = false; });
        }, 40);
    }
    /** The BC button on the stalk: a tap clears the peaks. Held since before the first read is not a tap. */
    _button(v) {
        const was = this.bcDown;
        this.bcDown = v === 1;
        if (!this.bcDown || was !== false || !this.get('bcReset')) return;
        this.bcAt = time();
        this.log.info('BC button: peaks cleared');
        this.resetPeaks();
    }
    /** Has this read failed often enough to say the car doesn't have it? */
    silent(name) { const j = this.jobs.find((x) => x.name === name); return !!j && j.miss >= 3; }

    /* ---------- samples: trip, peaks, smoothed g ---------- */
    resetTrip() { this.trip = { km: 0, ms: 0, at: 0 }; this.sprintAt = this.sprintFrom = this.sprintOff = null; this.resetPeaks(); }
    resetPeaks() { this.peak = {}; this.peakRuns = []; this.sprints = { last: null, best: null }; }
    /**
     * A sprint: the time from leaving a standstill to 60 mph, or to 100 km/h in a car shown in km/h. Samples also come with every
     * rpm message and repeat the last speed, so only a new speed counts; both ends are worked out between two of them. A run
     * ends without a time when the speed stays away for a second, when it starts with a jump, after 30 s or at a stop.
     */
    _sprint(v, t) {
        if (!isNum(v)) return;
        const was = this.sprintAt, goal = this.get('units') === 'metric' ? 100 : 96.56, S = this.sprints;
        if (goal !== this.sprintGoal) { this.sprintGoal = goal; S.last = S.best = null; this.sprintFrom = this.sprintOff = null; }      // another distance: its own times
        if (v < 0.5 || !was || t < was.t) { this.sprintAt = { v, t }; this.sprintFrom = this.sprintOff = null; return; }
        if (t - was.t > 1000) this.sprintFrom = null;
        if (v === was.v) return;
        this.sprintAt = { v, t };
        if (was.v < 0.5) { if (t - was.t <= 1000 && v < 12) { this.sprintFrom = was.t; this.sprintOff = { v, t }; } return; }
        if (this.sprintFrom === null) return;
        const o = this.sprintOff;                          // the first two speeds say when it really left
        if (o) { if (v > o.v) this.sprintFrom = o.t - Math.min(400, o.v * (t - o.t) / (v - o.v)); this.sprintOff = null; }
        if (v >= goal) {
            const s = (was.t + (t - was.t) * Math.max(0, Math.min(1, (goal - was.v) / (v - was.v || 1))) - this.sprintFrom) / 1000;
            this.sprintFrom = null;
            if (s > 1 && s < 30) { S.last = s; if (S.best === null || s < S.best) S.best = s; }
        } else if (t - this.sprintFrom > 30000) this.sprintFrom = null;
    }
    _sample(d, t) {
        const T = this.trip, dt = T.at ? Math.max(0, Math.min(1000, t - T.at)) : 0;
        T.at = t;
        if (isNum(d.speed) && d.speed > 1) { T.km += d.speed * dt / 3600000; T.ms += dt; }
        const k = Math.min(1, dt / 120);
        if (isNum(d.gLat)) this.g.lat += (d.gLat - this.g.lat) * k;
        if (isNum(d.gLong)) this.g.long += (d.gLong - this.g.long) * k;
        if (!d.demo) { this._learn(t); if (dt) this._cruiseUnit(d.speed); }
        this.peaks(d, t); this._sprint(d.speed, t);
    }
    /**
     * The highest values. With a hold time they are those of the last so many seconds: kept per slice, a twentieth of that
     * time each, so an old peak makes way for the next highest one and not for nothing. Also called once a second, for a
     * parked car that sends nothing new.
     */
    peaks(d, t) {
        const hold = this.get('peakHold') * 1000, runs = this.peakRuns;
        if (hold !== this.peakFor) { this.peakFor = hold; runs.length = 0; if (hold) runs.push({ at: t, v: Object.assign({}, this.peak) }); }
        if (hold && (!runs.length || t - runs[runs.length - 1].at >= hold / 20)) {
            runs.push({ at: t, v: {} });
            let gone = false;
            while (runs.length > 1 && t - runs[1].at >= hold) { runs.shift(); gone = true; }
            if (gone) { this.peak = {}; runs.forEach((r) => Object.keys(r.v).forEach((n) => { if (!(this.peak[n] >= r.v[n])) this.peak[n] = r.v[n]; })); }
        }
        const now = hold ? runs[runs.length - 1].v : null;
        const top = (n, v) => { if (!isNum(v)) return; if (!(this.peak[n] >= v)) this.peak[n] = v; if (now && !(now[n] >= v)) now[n] = v; };
        top('torque', d.torque); top('power', this.num('power')); top('boost', this.num('boost'));
        top('lat', Math.abs(this.g.lat)); top('accel', Math.max(0, this.g.long)); top('brake', Math.max(0, -this.g.long)); top('speed', d.speed); top('rpm', d.rpm);
    }

    demo() { return !!this.car.data().demo; }

    /** A value by name, metric, or null. */
    num(name) {
        const d = this.car.data(), ok = (v) => (isNum(v) ? v : null);
        if (d.demo && DEMO[name]) return DEMO[name](d);
        const corner = /^tyre([PT])(FL|FR|RL|RR)$/.exec(name);
        if (corner) return this.tyre(corner[1].toLowerCase(), corner[2]);
        switch (name) {
            case 'rpm': case 'speed': case 'oil': case 'coolant': case 'torque': return ok(d[name]);
            case 'power': return isNum(d.torque) && isNum(d.rpm) ? d.torque * d.rpm / 9549 : null;          // kW at the crank
            case 'load': {                                                                                // 0..1 of the engine's most
                const p = this.kept('powerPct', FRESH_MS), w = p === null ? this.num('power') : null;
                return p !== null ? p / 100 : w === null ? null : w / this.get('engineKw');
            }
            case 'boost': {
                const b = this.kept('boostFes', FRESH_MS);
                if (b !== null) return b;
                const a = this.kept('boostAbs', FRESH_MS), o = this.kept('baro');
                return a === null ? null : (a - (o === null ? 101.3 : o)) / 100;
            }
            case 'trans': { const t = this.kept('trans', 30000); return t !== null ? t : this.kept('transBds'); }
            case 'intake': case 'chargeAir': case 'exhaust': return this.kept(name, 20000);
            case 'oilPress': case 'boostTarget': {          // both come absolute: less the air outside
                const a = this.kept(name === 'oilPress' ? 'oilAbs' : 'boostWant', FRESH_MS), o = this.kept('baro');
                return a === null ? null : Math.max(0, (a - (o === null ? 101.3 : o)) / 100);
            }
            case 'lowFuel': case 'lambda': case 'knock': case 'wastegate': case 'airCharge': case 'fuelFlow': return this.kept(name, 5000);
            case 'frontNm': { const t = this.kept('frontNm', FRESH_MS); return t === null ? null : Math.max(0, t); }
            case 'xdrive': { const c = this.kept('splitCar', 10000); return c !== null ? c : this.kept('splitFront', 5000); }
            case 'timing': case 'rail': case 'throttle': return this.kept(name, 5000);
            case 'volts': case 'b48': case 'b48a': return this.kept(name, 60000);
            case 'fuel': { const l = this.kept('fuelL'); return l === null ? null : Math.min(100, l / this.get('tankLitres') * 100); }
            case 'tyreLow': { const c = this.lowest(); return c ? this.tyre('p', c) : null; }
            case 'tyreHot': { const t = CORNERS.map((c) => this.tyre('t', c)).filter(isNum); return t.length ? Math.max.apply(null, t) : null; }
            case 'gLat': return Math.abs(this.g.lat);
            case 'gLong': return this.g.long;
            case 'gAccel': return Math.max(0, this.g.long);
            case 'gBrake': return Math.max(0, -this.g.long);
            case 'engineLoad': { const l = this.num('load'); return l === null ? null : Math.max(0, Math.min(100, l * 100)); }
            case 'fuelVol': return d.demo ? this.get('tankLitres') * 0.62 : this.kept('fuelL');
            case 'peakAccel': return ok(this.peak.accel);
            case 'peakBrake': return ok(this.peak.brake);
            case 'peakRpm': return ok(this.peak.rpm);
            case 'sprint': return this.sprints.last;
            case 'sprintBest': return this.sprints.best;
            case 'peakPower': return ok(this.peak.power);
            case 'peakTorque': return ok(this.peak.torque);
            case 'peakBoost': return ok(this.peak.boost);
            case 'peakSpeed': return ok(this.peak.speed);
            case 'peakG': return ok(this.peak.lat);
            case 'tripKm': return this.trip.km;
            case 'tripMin': return this.trip.ms / 60000;
            case 'tripAvg': return this.trip.ms > 5000 ? this.trip.km / (this.trip.ms / 3600000) : null;
            default: return this.kept(name);
        }
    }
    /** The pressure tyre c should have: the driver's own number, else what the car asks for, else null. */
    target(c) {
        const own = this.get(c[0] === 'F' ? 'tyreFront' : 'tyreRear');
        return own > 0 ? own : this.tyre('tgt', c);
    }
    /** The tyre furthest below its target (the lowest, where no target is known), or null. */
    lowest() {
        const rank = (c) => this.tyre('p', c) / (this.target(c) || 2.4);
        return CORNERS.filter((c) => this.tyre('p', c) !== null).sort((a, b) => rank(a) - rank(b))[0] || null;
    }
    tyre(kind, c) {
        const v = (this.demo() ? DEMO_TYRES : this.tyres)[kind][c];
        return isNum(v) ? v : null;
    }
}

Feed.CORNERS = CORNERS;
Feed.modeOf = modeOf;
Feed.mModeOf = mModeOf;
module.exports = Feed;
