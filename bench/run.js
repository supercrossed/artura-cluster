'use strict';
/**
 * Runs the built app (dist/artura_cluster) in the kit's stubbed head unit, for bench/server.js:
 *   node bench/run.js <dist/artura_cluster> <data dir>
 * Settings and taps go in as the car's HMI would send them, manual signals as raw SOME/IP values, so the app's own
 * scaling is tested too. The settings page comes back as a PNG with its tap targets.
 * Plain Node 8, so it can run on the car's version.
 */
const path = require('path');
const { headUnit } = require(path.join(__dirname, '..', 'kit', 'tools', 'hu-stub.js'));

const send = (m) => { if (process.connected) process.send(m); };
const words = (a) => a.map((x) => (x && x.stack ? x.stack : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ');
const log = { info: (...a) => console.log(words(a)), warn: (...a) => console.log('WARN ' + words(a)), error: (...a) => console.log('ERROR ' + words(a)), debug: () => {} };
process.on('uncaughtException', (e) => { log.error('uncaught, the car would end the app here: ' + (e && e.stack || e)); process.exit(1); });

let frame = null, timer = null, sentAt = 0;
function flush() {
    timer = null; sentAt = Date.now();
    const cv = frame, list = (hu.display && hu.display.pageTargets) || [];
    if (cv) send({ t: 'screen', png: (Buffer.isBuffer(cv) ? cv : cv.png()).toString('base64'), targets: list.map((t) => ({ key: t.key, x: t.x, y: t.y, w: t.w, h: t.h })) });
}
const hu = headUnit(process.argv[2], {
    live: true, dataDir: process.argv[3], log,
    image: (name, cv) => { frame = cv; if (!timer) timer = setTimeout(flush, Math.max(0, sentAt + 300 - Date.now())); return Promise.resolve(); },
});
hu.settings.onChange(() => send({ t: 'settings', values: hu.settings.values }));

const raw = { rpm: (v) => v / 0.25, speed: (v) => v / 0.015625, g: (v) => (v * 9.80665 + 65) / 0.002, temp: (v) => v + 48, torque: (v) => (v + 1023.5) / 0.5 };
let mode = 'demo', v = {}, drive = null, dash = null, moved = false;
const UNITS = ['intake', 'timing', 'rail', 'throttle', 'volts', 'b48', 'b48a', 'oilAbs', 'boostWant', 'lowFuel', 'chargeAir', 'exhaust', 'oilLevel', 'frontNm', 'splitFront', 'lambda', 'knock', 'wastegate', 'airCharge', 'ethanol', 'fuelFlow'];       // control-unit reads: no diagnostics here, so straight into the feed
const CDS = 'de.bmw.infotainment.vehicle.CDS', FES = 'de.bmw.infotainment.drivingexcitement.FES', TPMS = 'de.bmw.infotainment.vehicle.TPMS';
setInterval(() => { if (drive !== null) hu.feed(FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: drive }); }, 500);
setInterval(() => {
    if (mode !== 'manual') return;
    if (dash) UNITS.forEach((k) => { if (typeof v[k] === 'number') dash.feed.put(k, v[k]); });
    const n = (k, d) => (typeof v[k] === 'number' ? v[k] : d), r = Math.round, gear = n('gear', 0);
    hu.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: r(raw.rpm(n('rpm', 0))) });
    hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: r(raw.speed(n('speed', 0))) });
    hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: r(raw.g(n('gLong', 0))) });
    hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: r(raw.g(n('gLat', 0))) });
    hu.feed(CDS, 'statusEngineTemperature', { temperatureEngineDrive: r(raw.temp(n('coolant', 90))), temperatureEngineOilDrive: r(raw.temp(n('oil', 100))) });
    hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualGearDrive: gear > 0 ? 'G' + gear : gear < 0 ? 'R' : 'N_OR_P', statusActualStageDrive: v.stage || (gear > 0 ? 'D' : gear < 0 ? 'R' : 'P') });
    hu.feed(FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: r(raw.torque(n('torque', 0))) });
    if (!moved) { moved = true; hu.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 1 }); }      // the app takes it only once it has moved
    hu.feed(FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: v.boost === null ? 255 : r(n('boost', 0) * 100) });
    hu.feed('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', { fluidLevelFuelTank: r(n('fuelL', 38)), range: r(n('range', 452)) });
    hu.feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: r((n('ambient', 21) + 40) * 2) });
    if (v.turn !== undefined) hu.feed('de.bmw.body.Light', 'StatusFunctionsIndicators', { controlIndicateDirection: { left: 3, right: 4, both: 8 }[v.turn] || 0 });
    if (v.night !== undefined) hu.feed('de.bmw.infotainment.vehicle.Vehicle', 'statusDayNightChangeOver', { dayNightChangeOver: v.night ? 2 : 1 });
    if (v.cruise !== undefined) hu.feed('de.bmw.infotainment.displaydata.DisplayDataServer2', 'functionalLibraryData', { ldmSetSpeed: { ldmSetSpeedColour: v.cruise, ldmSetSpeedValue: v.cruiseSet || 0 } });
    if (v.condition !== undefined) hu.feed('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', { statusConditionVehicle: v.condition });
    if (v.mEngine !== undefined) hu.feed('de.bmw.infotainment.misc.MDrive', 'controlDisplayMSystems', { controlDisplayEngineMode: v.mEngine });
    hu.feed('de.bmw.infotainment.misc.MDrive', 'dataDisplayGearbox', { displayProgramGearbox: { S: 1, M: 2 }[v.program] || 0 });
    hu.feed('de.bmw.infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 1, unitOfMeasurementTemperature: 1 });
    hu.feed('de.bmw.infrastructure.analytics.BasicDataSet', 'basicDataSet', { valueTemperatureTransmissionOil: r(n('trans', 84)) + 48 + (Date.now() % 2000 < 60 ? 1 : 0) });
    const p = r(n('tyreP', 2.4) * 10), each = v.tyres || {}, t = r(n('tyreT', 41) + 40), P = {}, T = {};
    ['FL', 'FR', 'RL', 'RR'].forEach((c, i) => { P['actualValuePressureTyre' + c + 'H'] = each[c] ? r(each[c] * 10) : p + (i > 1 ? 2 : 0); T['actualValueTemperatureTyre' + c + 'H'] = t + i * 2; });
    const aim = r(n('tyreTarget', 2.4) * 10);
    hu.feed(TPMS, 'statusTargetTyrePressure', v.tyreTarget === null ? {} : { targetPressureTyreFLH: aim, targetPressureTyreFRH: aim, targetPressureTyreRLH: aim + 2, targetPressureTyreRRH: aim + 2 });
    hu.feed(TPMS, 'statusTyrePressure', P); hu.feed(TPMS, 'statusTyreTemperature', T);
}, 33);

function press(key, value) {
    if (hu.settings.get(key) !== value) hu.settings.set(key, value);
}
process.on('message', (m) => {
    if (m.t === 'signals') {
        // the kit never shows demo data in a car that drives, so the car stops first
        if (mode === 'manual' && m.mode !== 'manual') { hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 }); hu.settings.set('demo', 'off'); }
        mode = m.mode; v = m.values; press('demo', mode === 'manual' ? 'off' : 'on'); } else if (m.t === 'set') press(m.key, m.value);
    else if (m.t === 'drive') drive = m.value === undefined ? null : m.value;
    else if (m.t === 'bc') { if (dash) [0, 1, 0].forEach((x) => dash.feed._button(x)); }      // a tap on the stalk's BC button
    else if (m.t === 'tap') {
        const list = (hu.display && hu.display.pageTargets) || [];
        const t = m.key ? list.find((x) => x.key === m.key) : list.find((x) => m.x >= x.x && m.x < x.x + x.w && m.y >= x.y && m.y < x.y + x.h);
        if (t && t.run) t.run(); else log.warn('bench: nothing to tap at ' + (m.key || m.x + ',' + m.y));
    }
});
process.on('disconnect', () => process.exit(0));

// the app's own status line, for the page
const Module = require('module'), load = Module._load;
Module._load = function (req) {
    const x = load.apply(this, arguments);
    if (req !== './dash' || x.bench) return x;
    const Bench = class extends x { constructor(ctx) { super(ctx); dash = this; this.onStatus((s) => send({ t: 'status', s: s })); } };
    Bench.bench = true;
    return Bench;
};
hu.start();
send({ t: 'settings', values: hu.settings.values });
