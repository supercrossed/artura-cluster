'use strict';
/**
 * glide.js - the rev needle's motion between the car's values: quick, but not nervous.
 *
 * The car sends the revs 10 to 20 times a second, each a little early or late and some 10 to 50 rpm off when the engine is
 * worked hard. Taking the speed from the last two values alone made the needle twitch (a video of 0.4.0 in a car: frame to
 * frame it moved at anything from a quarter to three times its speed). So there are two steps:
 *
 *   see()   follows the revs and how fast they change (a Kalman filter). A small stray is mostly passed over; a big one,
 *           a shift or a blip, is believed at once. Knowing the speed is what keeps it from trailing like an average would.
 *   go()    a path from where the needle is, at the speed it has, to where the revs are about to be, at theirs. The needle's
 *           speed never changes suddenly.
 *
 * cluster-render passes values on 30 times a second, out of step with the display, so the needle gets this path instead of a
 * value, and the shader reads where it is at each frame from a clock the cluster runs by itself (shaders.js PATH, dash.js revs):
 *
 *   until k[0]   on along the path before, so it doesn't matter when in that time the new one arrives
 *   until k[1]   to where the revs are about to be
 *   until k[2]   on, slowing to a stop, in case the next value is late
 *
 * A path: { t: when it starts, s; k: [three times after that]; v: [value, speed] at the start, at k[0] and at k[1] }, values
 * 0..1 of the scale, speeds in that a second. Plain Node 8.
 */
const FULL = 8000;                                         // the numbers below were tuned in rpm on a scale to 8000
const KEEP = 0.03;                                         // s: the new path and the one before are still next to each other a little later
const COAST = 0.15;                                        // s
const ACCEL = 10000 / FULL, STRAY = 60 / FULL, LATE = 0.01;// how readily the revs change speed; how far off a value is, and how late (s)
const BELIEVE = 3, JUMP = 0.1;                             // times as far off as expected: no stray, the revs did change, over about this long (s)
const SLOW = 500 / FULL;                                  // a second: a speed below this is more likely strays than revs, so little is made of it
const STRETCH = 1.5, GAP_MAX = 0.3, FORGET = 0.5;          // of the time between values; s: a longer one doesn't count; s: start afresh
// way: s it takes to get there; lead: how much of what the revs do meanwhile is drawn ahead; end: how much of their speed it arrives with
const FEEL = { quick: { way: 0.09, lead: 0.55, end: 0.4 }, balanced: { way: 0.12, lead: 0.45, end: 0.5 }, smooth: { way: 0.17, lead: 0.45, end: 0.5 } };

const clamp = (v) => Math.max(0, Math.min(1, v));
/** From a at speed m to b at speed n in h seconds, after x of them: [value, speed]. */
function bend(x, h, a, m, b, n) {
    const s = x / h, u = 1 - s;
    return [u * u * ((1 + 2 * s) * a + x * m) + s * s * ((3 - 2 * s) * b - u * h * n), 6 * s * u * (b - a) / h + u * (1 - 3 * s) * m + s * (3 * s - 2) * n];
}
/** A path's [value, speed] at t seconds. The shader reads the value the same way. */
function at(p, t) {
    const s = t - p.t, k = p.k, v = p.v;
    if (s < 0) return [v[0] + v[1] * Math.max(s, -KEEP), v[1]];
    if (s < k[0]) return bend(s, k[0], v[0], v[1], v[2], v[3]);
    if (s < k[1]) return bend(s - k[0], k[1] - k[0], v[2], v[3], v[4], v[5]);
    const d = k[2] - k[1], x = Math.min(d, s - k[1]);
    return [v[4] + v[5] * (x - x * x / (2 * d)), v[5] * (1 - x / d)];
}

class Glide {
    constructor(feel) { this.feel(feel); this.p = null; this.gap = 0.06; this.z = null; }
    feel(name) { this.f = FEEL[name] || FEEL.balanced; }
    /** The car's value z (0..1) at t seconds. */
    see(z, t) {
        const d = t - this.t;
        if (d < 0.01 && this.x !== undefined) { this.x = this.z = z; return; }           // several at once, after the app was held up: where the revs are, but nothing about their speed
        this.z = z; this.t = t;
        if (this.x === undefined || !(d < FORGET)) { this.x = z; this.v = 0; this.c = [STRAY * STRAY, 0, 150]; return; }
        const h = Math.max(0.002, d), q = ACCEL * ACCEL, c = this.c;
        if (h > 0.005 && h < GAP_MAX) this.gap = this.gap * 0.8 + h * 0.2;
        let xx = c[0] + 2 * h * c[1] + h * h * c[2] + q * h * h * h / 3, xv = c[1] + h * c[2] + q * h * h / 2, vv = c[2] + q * h;      // how unsure: of the value, both, the speed
        this.x += this.v * h;
        const off = z - this.x, stray = STRAY * STRAY + Math.pow(this.v * LATE, 2), far = off * off / (BELIEVE * BELIEVE) - xx - stray;
        if (far > 0) { xx += far; xv += far / JUMP * 0.7; vv += far / (JUMP * JUMP); }
        const a = xx / (xx + stray), b = xv / (xx + stray);
        this.x += a * off; this.v += b * off;
        this.c = [xx - a * xx, xv - a * xv, vv - b * xv];
    }
    /** The path from t on. */
    go(t) {
        const way = Math.max(this.f.way, this.gap * STRETCH), v = this.v * this.v * this.v / (this.v * this.v + SLOW * SLOW);
        return this._path(clamp(this.x + v * (KEEP + way) * this.f.lead), v * this.f.end, t, way);
    }
    /** No newer value came: to the last one, and stay. */
    settle(t) { this.x = this.z; this.v = 0; this.c = [STRAY * STRAY, 0, 1]; return this._path(this.z, 0, t, 0.15); }
    /** Does the path end at the last value, or nearer to it than eps, and stay there? */
    ends(eps) { return !!this.p && this.p.v[5] === 0 && Math.abs(this.p.v[4] - this.z) < eps; }
    _path(to, speed, t, way) {
        const p = this.p, a = p ? at(p, t) : [to, 0], b = p ? at(p, t + KEEP) : [to, 0], mean = (to - b[0]) / way;
        const n = speed * mean <= 0 ? 0 : Math.abs(speed) > 3 * Math.abs(mean) ? 3 * mean : speed;      // more would swing past it
        this.p = { t, k: [KEEP, KEEP + way, KEEP + way + COAST], v: [a[0], a[1], b[0], b[1], to, n] };
        return this.p;
    }
}
module.exports = { Glide, at, KEEP, FEEL };
