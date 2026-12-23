'use strict';
/**
 * gauges.js - every data point the driver can put in a slot, its range, limits and units.
 *
 * To add one: give feed.js num() a value under its name (a control-unit read only needs an entry in app.json
 * config.units), then a line here. The settings page, the slots and the setups pick it up by themselves.
 * Ranges and limits are metric; text() converts to the units picked in the settings.
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);

const GROUPS = ['Temps', 'Pressures', 'Engine', 'Tyres', 'Trip', 'Peaks', 'Driving', 'Tuning'];
/** id -> { group, name (settings page), tag (on the dash), icon, kind, min, max, need (control-unit reads),
 *   cold: blue below; hot: red from here up; low: red from here down; warn: yellow this far before hot (-) or low (+);
 *   running: judged only with the engine running;
 *   norm: [from, to] once warm, the middle of the bar, never yellow;
 *   tyre: a corner or 'low', judged against that tyre's target; rise: no limit, but it turns yellow, then red, on the
 *   way to its top } */
const LIST = {
    oil: { group: 0, name: 'Engine oil', tag: 'OIL', icon: 'oil', kind: 'temp', min: 40, max: 150, cold: 77, warn: -10, hot: (get) => get('warnOil'), norm: (get) => [get('normOilLo'), get('normOilHi')] },
    coolant: { group: 0, name: 'Water', tag: 'WATER', icon: 'coolant', kind: 'temp', min: 40, max: 130, cold: 70, warn: -4, hot: (get) => get('warnCoolant'), norm: (get) => [get('normWaterLo'), get('normWaterHi')] },
    trans: { group: 0, name: 'Transmission oil', tag: 'TRANS', icon: 'trans', kind: 'temp', min: 20, max: 140, cold: 50, warn: -10, hot: (get) => get('warnTrans'), need: ['trans'] },
    intake: { group: 0, name: 'Intake air', tag: 'INTAKE', icon: 'intake', kind: 'temp', min: -10, max: 80, warn: -15, hot: (get) => get('warnIntake'), need: ['intake'] },
    chargeAir: { group: 0, name: 'Charge air, cooled', tag: 'CHARGE', icon: 'intake', kind: 'temp', min: -10, max: 100, need: ['chargeAir'] },
    exhaust: { group: 0, name: 'Exhaust after the catalyst', tag: 'EXHAUST', icon: 'exhaust', kind: 'temp', min: 0, max: 950, need: ['exhaust'] },
    ambient: { group: 0, name: 'Outside', tag: 'OUTSIDE', icon: 'ambient', kind: 'temp', min: -20, max: 45, cold: 3 },

    boost: { group: 1, name: 'Boost', tag: 'BOOST', icon: 'boost', kind: 'press', min: 0, max: (get, feed) => feed.boostTop(), rise: true, need: ['boostAbs', 'baro'] },
    rail: { group: 1, name: 'Fuel rail pressure', tag: 'RAIL', icon: 'fuel', kind: 'bar', min: 0, max: 350, need: ['rail'] },
    // red under 0.8 bar with the engine running: where an oil lamp usually comes on. BMW gives no limit
    oilPress: { group: 1, name: 'Oil pressure', tag: 'OIL P', icon: 'oil', kind: 'press', min: 0, max: 7, low: 0.8, warn: 0.3, running: true, need: ['oilAbs', 'baro'] },
    boostTarget: { group: 1, name: 'Boost asked for', tag: 'TARGET', icon: 'boost', kind: 'press', min: 0, max: (get, feed) => feed.boostTop(), need: ['boostWant', 'baro'] },
    lowFuel: { group: 1, name: 'Fuel, low pressure side', tag: 'LP FUEL', icon: 'fuel', kind: 'press', min: 0, max: 10, need: ['lowFuel'] },
    baro: { group: 1, name: 'Air pressure', tag: 'BARO', icon: 'intake', kind: 'kpa', min: 70, max: 110, need: ['baro'] },

    power: { group: 2, name: 'Power', tag: 'POWER', icon: 'power', kind: 'power', min: 0, max: (get) => get('engineKw') },
    torque: { group: 2, name: 'Torque', tag: 'TORQUE', icon: 'torque', kind: 'torque', min: 0, max: (get) => get('engineNm') },
    rpm: { group: 2, name: 'Engine speed', tag: 'RPM', icon: 'torque', kind: 'count', min: 0, max: (get) => get('redline') },
    throttle: { group: 2, name: 'Throttle', tag: 'THROTTLE', icon: 'power', kind: 'pct', min: 0, max: 100, need: ['throttle'] },
    engineLoad: { group: 2, name: 'Engine load', tag: 'LOAD', icon: 'power', kind: 'pct', min: 0, max: 100 },
    timing: { group: 2, name: 'Ignition timing', tag: 'TIMING', icon: 'power', kind: 'deg', min: -10, max: 50, need: ['timing'] },
    volts: { group: 2, name: '12 V supply', tag: 'VOLTS', icon: 'battery', kind: 'volt', min: 10, max: 16, warn: 0.4, low: 11.8, need: ['volts'] },
    b48: { group: 2, name: '48 V battery', tag: '48V', icon: 'battery', kind: 'pct', min: 0, max: 100, warn: 10, low: 15, need: ['b48'] },

    oilLevel: { group: 2, name: 'Oil above minimum', tag: 'OIL LVL', icon: 'oil', kind: 'oil', min: 0, max: 1.5, need: ['oilLevel'] },

    tyreLow: { group: 3, name: 'Lowest pressure', tag: 'TYRES', icon: 'tyre', kind: 'press', min: 1.5, max: 3.5, tyre: 'low' },
    tyreHot: { group: 3, name: 'Hottest tyre', tag: 'TYRE T', icon: 'tyre', kind: 'temp', min: 0, max: 110, cold: 15, warn: -10, hot: 95 },

    range: { group: 4, name: 'Range', tag: 'RANGE', icon: 'fuel', kind: 'dist', min: 0, max: 700, warn: 40, low: 60 },
    fuel: { group: 4, name: 'Fuel level', tag: 'FUEL', icon: 'fuel', kind: 'pct', min: 0, max: 100, warn: 8, low: 12 },
    fuelVol: { group: 4, name: 'Fuel in the tank', tag: 'FUEL', icon: 'fuel', kind: 'volume', min: 0, max: (get) => get('tankLitres') },
    speed: { group: 4, name: 'Speed', tag: 'SPEED', icon: 'torque', kind: 'speed', min: 0, max: 280 },
    tripKm: { group: 4, name: 'Trip distance', tag: 'TRIP', icon: 'flag', kind: 'dist1', min: 0, max: 500 },
    tripMin: { group: 4, name: 'Driving time', tag: 'TIME', icon: 'flag', kind: 'time', min: 0, max: 240 },
    tripAvg: { group: 4, name: 'Average speed', tag: 'AVG', icon: 'flag', kind: 'speed', min: 0, max: 200 },

    peakG: { group: 5, name: 'Peak cornering g', tag: 'MAX G', icon: 'tyre', kind: 'g', min: 0, max: 1.5 },
    peakPower: { group: 5, name: 'Peak power', tag: 'PEAK', icon: 'power', kind: 'power', min: 0, max: (get) => get('engineKw') },
    peakTorque: { group: 5, name: 'Peak torque', tag: 'MAX TQ', icon: 'torque', kind: 'torque', min: 0, max: (get) => get('engineNm') },
    peakBoost: { group: 5, name: 'Peak boost', tag: 'MAX BST', icon: 'boost', kind: 'press', min: 0, max: (get, feed) => feed.boostTop(), need: ['boostAbs', 'baro'] },
    peakSpeed: { group: 5, name: 'Top speed', tag: 'V-MAX', icon: 'torque', kind: 'speed', min: 0, max: 280 },
    peakRpm: { group: 5, name: 'Highest revs', tag: 'MAX RPM', icon: 'torque', kind: 'count', min: 0, max: (get) => get('redline') },

    gLat: { group: 6, name: 'Cornering g', tag: 'LAT G', icon: 'tyre', kind: 'g', min: 0, max: 1.5 },
    gAccel: { group: 6, name: 'Accelerating g', tag: 'ACCEL G', icon: 'power', kind: 'g', min: 0, max: 1.2 },
    gBrake: { group: 6, name: 'Braking g', tag: 'BRAKE G', icon: 'tyre', kind: 'g', min: 0, max: 1.2 },
    // the share of the drive in front and behind; the bar is the front's
    xdrive: { group: 6, name: 'xDrive, front : rear', tag: 'XDRIVE', icon: 'xdrive', kind: 'split', min: 0, max: 50, need: ['frontNm'] },
    frontNm: { group: 6, name: 'Front axle torque', tag: 'FRONT', icon: 'xdrive', kind: 'torque', min: 0, max: 1200, need: ['frontNm'] },
    peakAccel: { group: 6, name: 'Peak accelerating g', tag: 'MAX ACC', icon: 'power', kind: 'g', min: 0, max: 1.2 },
    peakBrake: { group: 6, name: 'Peak braking g', tag: 'MAX BRK', icon: 'tyre', kind: 'g', min: 0, max: 1.2 },
    // from a standstill to 60 mph, or to 100 km/h in a car shown in km/h (feed.js _sprint)
    sprint: { group: 6, name: '0-60 mph or 0-100 km/h', tag: 'SPRINT', icon: 'flag', kind: 'sec', min: 0, max: 12 },
    sprintBest: { group: 6, name: 'Best sprint', tag: 'BEST', icon: 'flag', kind: 'sec', min: 0, max: 12 },

    lambda: { group: 7, name: 'Lambda', tag: 'LAMBDA', icon: 'lambda', kind: 'ratio', min: 0.7, max: 1.3, need: ['lambda'] },
    knock: { group: 7, name: 'Knock retard', tag: 'KNOCK', icon: 'power', kind: 'deg1', min: 0, max: 10, warn: -2.25, hot: 4.5, need: ['knock'] },
    wastegate: { group: 7, name: 'Wastegate open', tag: 'WGATE', icon: 'boost', kind: 'pct', min: 0, max: 100, need: ['wastegate'] },
    airCharge: { group: 7, name: 'Air charge', tag: 'AIR', icon: 'intake', kind: 'pct', min: 0, max: 200, need: ['airCharge'] },
    ethanol: { group: 7, name: 'Ethanol in the fuel', tag: 'ETHANOL', icon: 'fuel', kind: 'pct', min: 0, max: 100, need: ['ethanol'] },
    fuelFlow: { group: 7, name: 'Fuel used now', tag: 'FLOW', icon: 'fuel', kind: 'flow', min: 0, max: 120, need: ['fuelFlow'] },
};
[['FL', 'front left'], ['FR', 'front right'], ['RL', 'rear left'], ['RR', 'rear right']].forEach((c) => {
    LIST['tyreP' + c[0]] = { group: 3, name: 'Pressure ' + c[1], tag: c[0] + ' PRESS', icon: 'tyre', kind: 'press', min: 1.5, max: 3.5, tyre: c[0] };
    LIST['tyreT' + c[0]] = { group: 3, name: 'Temp ' + c[1], tag: c[0] + ' TEMP', icon: 'tyre', kind: 'temp', min: 0, max: 110, cold: 15, warn: -10, hot: 95 };
});

/** [value text, unit] in the driver's units. u = { system: 'us' | 'uk' | 'metric', power: 'hp' | 'ps' | 'kw', press: 'psi' | 'bar' }. */
function text(kind, v, u) {
    const us = u.system === 'us', miles = u.system !== 'metric', psi = u.press === 'psi';
    const unit = {
        temp: us ? '°F' : '°C', press: psi ? 'psi' : 'bar', bar: psi ? 'psi' : 'bar', kpa: 'kPa', dist: miles ? 'mi' : 'km', dist1: miles ? 'mi' : 'km',
        speed: miles ? 'mph' : 'km/h', power: { hp: 'hp', ps: 'PS', kw: 'kW' }[u.power], torque: us ? 'lb-ft' : 'Nm', pct: '%', g: 'g', volt: 'V', deg: '°', time: 'h', count: 'rpm', sec: 's', volume: us ? 'gal' : 'L', oil: us ? 'qt' : 'L', flow: us ? 'gal/h' : 'L/h', deg1: '°',
    }[kind] || '';
    if (!isNum(v)) return ['--', unit];
    const r = (x) => String(Math.round(x) || 0);
    switch (kind) {
        case 'temp': return [r(us ? v * 1.8 + 32 : v), unit];
        case 'press': return [psi ? r(v * 14.5038) : (Math.abs(v) < 0.05 ? 0 : v).toFixed(1), unit];
        case 'bar': return [r(psi ? v * 14.5038 : v), unit];
        case 'dist': case 'speed': return [r(miles ? v / 1.609344 : v), unit];
        case 'dist1': { const d = miles ? v / 1.609344 : v; return [d < 100 ? d.toFixed(1) : r(d), unit]; }
        case 'power': return [r(u.power === 'hp' ? v * 1.34102 : u.power === 'ps' ? v * 1.35962 : v), unit];
        case 'torque': return [r(us ? v * 0.737562 : v), unit];
        case 'g': return [v.toFixed(2), unit];
        case 'sec': case 'deg1': return [v.toFixed(1), unit];
        case 'ratio': return [v.toFixed(2), unit];
        case 'split': return [r(v) + ':' + r(100 - Math.round(v)), unit];
        case 'oil': return [(us ? v / 0.946353 : v).toFixed(1), unit];
        case 'flow': return [(us ? v / 3.785412 : v).toFixed(1), unit];
        case 'volume': return [r(us ? v / 3.785412 : v), unit];
        case 'volt': return [v.toFixed(1), unit];
        case 'time': { const m = Math.floor(v); return [Math.floor(m / 60) + ':' + (m % 60 < 10 ? '0' : '') + m % 60, unit]; }
        default: return [r(v), unit];
    }
}

/**
 * A pressure against its target, with the bands cauliflowermossgrape's Redline and Car Vitals use (MIT): red under
 * 85 %, yellow under 93 % or over 115 %. No target known: red to 1.9 bar, yellow to 2.1.
 */
function pressure(p, target) {
    if (!isNum(target)) return p <= 1.9 ? 'hot' : p <= 2.1 ? 'warn' : 'ok';
    const r = p / target;
    return r < 0.85 ? 'hot' : r < 0.93 || r > 1.15 ? 'warn' : 'ok';
}
/** What is normal for a gauge: [from, to], at least a degree apart; null when that isn't known. */
function normal(g, get) {
    if (!g.norm) return null;
    const n = g.norm(get);
    return [n[0], Math.max(n[1], n[0] + 1)];
}
/** Where the normal range sits on a bar, 0..1: around the middle. Below and above it the scale runs on to its ends. */
const MIDDLE = [0.46, 0.54];
function place(g, v, max, get) {
    const n = normal(g, get), on = (a, b, p, q) => p + (q - p) * (v - a) / (b - a);
    const f = !n ? on(g.min, max, 0, 1) : v < n[0] ? on(g.min, n[0], 0, MIDDLE[0]) : v <= n[1] ? on(n[0], n[1], MIDDLE[0], MIDDLE[1]) : on(n[1], max, MIDDLE[1], 1);
    return Math.max(0, Math.min(1, f));
}
/** How a value is doing: 'ok' | 'cold' | 'warn' | 'hot' | 'none'. */
function judge(g, v, feed, get) {
    if (!isNum(v)) return 'none';
    if (g.running && !(feed.num('rpm') > 500)) return 'ok';
    if (g.tyre) { const c = g.tyre === 'low' ? feed.lowest() : g.tyre; return pressure(v, c ? feed.target(c) : null); }
    const hot = typeof g.hot === 'function' ? g.hot(get) : g.hot, w = g.warn || 0, n = normal(g, get);
    if ((hot !== undefined && v >= hot) || (g.low !== undefined && v <= g.low)) return 'hot';
    if ((hot !== undefined && v >= hot + w && !(n && v <= n[1])) || (g.low !== undefined && v <= g.low + w)) return 'warn';
    return g.cold !== undefined && v < g.cold ? 'cold' : 'ok';
}

/** A gauge now: { value, frac 0..1, state (judge), text, unit }; null for an id we don't know. */
function read(id, feed, get, u) {
    const g = LIST[id];
    if (!g) return null;
    const v = feed.num(id), max = typeof g.max === 'function' ? g.max(get, feed) : g.max, t = text(g.kind, v, u);
    const frac = isNum(v) ? place(g, v, max, get) : 0;
    const state = g.rise && isNum(v) ? (frac >= 0.9 ? 'hot' : frac >= 0.65 ? 'warn' : 'ok') : judge(g, v, feed, get);
    return { value: v, frac, state, text: t[0], unit: t[1] };
}
/** The control-unit reads a set of gauges needs. */
function needs(ids) {
    const out = [];
    ids.forEach((id) => ((LIST[id] || {}).need || []).forEach((n) => { if (out.indexOf(n) < 0) out.push(n); }));
    return out;
}
module.exports = { LIST, GROUPS, MIDDLE, text, read, needs, pressure, isNum };
