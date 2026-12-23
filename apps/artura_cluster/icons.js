'use strict';
/**
 * icons.js - the gauge icons, thin line drawings like the Artura's, drawn into the static picture (art.js).
 * draw(art, name, cx, cy, size, pal): about size px high, centred. Shapes are laid out in a 32 x 32 box.
 */
function pen(art, cx, cy, size, pal, k) {
    const s = size / 32, X = (x) => cx + (x - 16) * s, Y = (y) => cy + (y - 16) * s, W = Math.max(1.6, 2.2 * s);
    const P = {
        line: (a, b, c, d, w) => { art.line(X(a), Y(b), X(c), Y(d), (w || 1) * W, pal, k); return P; },
        path: (pts, w) => { art.path(pts.map((p) => [X(p[0]), Y(p[1])]), (w || 1) * W, pal, k); return P; },
        dot: (x, y, r) => { art.circle(X(x), Y(y), r * s, pal, k); return P; },
        ring: (x, y, r) => { art.circle(X(x), Y(y), r * s, pal, k, W); return P; },
        arc: (x, y, r, a, b) => { art.arc(X(x), Y(y), r * s, W, a, b, pal, k); return P; },
        box: (x, y, w, h, r) => { art.rrect(X(x), Y(y), w * s, h * s, (r || 0) * s, pal, k, W); return P; },
        fill: (pts) => { art.poly(pts.map((p) => [X(p[0]), Y(p[1])]), pal, k); return P; },
    };
    return P;
}
/** The thermometer several icons share: bulb at (x, y). */
function therm(p, x, y, top) {
    p.line(x, top, x, y, 1.5).dot(x, y, 4.2);
    p.line(x + 3, top + 2, x + 6.5, top + 2).line(x + 3, top + 7, x + 6.5, top + 7);
}
function waves(p, y) {
    p.path([[3, y], [6, y - 1.6], [9, y], [12, y + 1.6], [15, y], [18, y - 1.6], [21, y], [24, y + 1.6], [29, y]]);
}
const ICONS = {
    coolant(p) { therm(p, 15, 17, 3); p.path([[3, 22], [6, 20.6], [9, 22]]).path([[21, 22], [25, 20.6], [29, 22]]); waves(p, 28); },
    oil(p) {
        p.path([[8, 14], [20, 14], [29, 9], [30.5, 11], [23, 24], [8, 24], [8, 14]]).path([[8, 16], [3, 13], [2, 15.5], [8, 20]]);
        p.line(11, 14, 11, 10).line(8, 10, 16, 10).dot(30, 17, 1.8);
    },
    trans(p) {
        p.ring(12, 18, 7.5).dot(12, 18, 2);
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; p.line(12 + 7.5 * Math.sin(a), 18 - 7.5 * Math.cos(a), 12 + 11 * Math.sin(a), 18 - 11 * Math.cos(a), 1.5); }
        p.line(27, 5, 27, 21, 1.5).dot(27, 23, 3.6).line(22.5, 7, 25, 7).line(22.5, 12, 25, 12);
    },
    intake(p) { therm(p, 23, 22, 5); p.path([[2, 10], [13, 10], [15, 8], [14, 5.5], [11.5, 6]]).line(2, 16, 16, 16).path([[2, 22], [12, 22], [14, 24], [13, 27], [10.5, 26.5]]); },
    ambient(p) { therm(p, 11, 23, 5); p.line(24, 8, 24, 22).line(18, 11.5, 30, 18.5).line(30, 11.5, 18, 18.5); },
    fuel(p) {
        p.box(5, 4, 14, 24, 2).line(3, 28, 21, 28).line(8, 13, 16, 13).line(8, 8, 8, 13).line(16, 8, 16, 13).line(8, 8, 16, 8);
        p.path([[19, 15], [23, 15], [23, 23], [25, 25], [27, 23], [27, 12], [22, 6]]);
    },
    boost(p) { p.ring(15, 18, 10).ring(15, 18, 3).path([[15, 8], [29, 8], [29, 14], [23.5, 14]]); [20, 140, 260].forEach((a) => p.line(15 + 4 * Math.sin(a * 0.01745), 18 - 4 * Math.cos(a * 0.01745), 15 + 7 * Math.sin(a * 0.01745 + 0.5), 18 - 7 * Math.cos(a * 0.01745 + 0.5))); },
    torque(p) { p.arc(16, 17, 11, -140, 100).fill([[29.6, 13], [24, 18], [31, 21.5]]).ring(16, 17, 4); },
    power(p) { p.fill([[18, 2], [7, 18], [14.5, 18], [12, 30], [25, 12.5], [17, 12.5]]); },
    tyre(p) { p.arc(16, 13, 10.5, -125, 125).line(7.5, 19.5, 5, 26).line(24.5, 19.5, 27, 26).line(5, 27, 27, 27).line(16, 8, 16, 17).dot(16, 21, 1.5); },
    battery(p) { p.box(3, 9, 26, 18, 2).line(8, 6.5, 12, 6.5, 1.5).line(20, 6.5, 24, 6.5, 1.5).line(7, 18, 13, 18).line(19, 18, 25, 18).line(22, 15, 22, 21); },
    pin(p) { p.arc(16, 12, 8, -130, 130).line(9.8, 17, 16, 28).line(22.2, 17, 16, 28).dot(16, 12, 2.6); },
    cruise(p) {
        p.arc(17, 19, 11, -118, 118).line(17, 19, 22, 12.5, 1.2).dot(17, 19, 2.4);
        [-90, -45, 45, 90].forEach((a) => { const s = Math.sin(a * 0.01745), c = Math.cos(a * 0.01745); p.line(17 + 8 * s, 19 - 8 * c, 17 + 10.5 * s, 19 - 10.5 * c, 0.8); });
        p.line(1, 3, 6, 8, 1.2).fill([[10, 12], [3.4, 9.6], [7.6, 5.4]]);
    },
    // the car's two axles and the shaft between them, the front one driven too
    xdrive(p) {
        [[6, 6], [6, 26], [26, 6], [26, 26]].forEach((q) => p.line(q[0], q[1] - 3.5, q[0], q[1] + 3.5, 2));
        p.line(6, 6, 26, 6).line(6, 26, 26, 26).line(16, 6, 16, 26).dot(16, 16, 3.2).dot(16, 26, 2.4).dot(16, 6, 2.4);
    },
    lambda(p) { p.path([[8, 4], [12, 4], [25, 28]], 1.3).line(16, 12, 7, 28, 1.3); },
    exhaust(p) { p.path([[2, 19], [12, 19], [17, 23], [21, 23]]).path([[2, 27], [21, 27]]).line(21, 21, 21, 29, 1.2); [0, 6].forEach((d) => p.path([[24 + d / 2, 18 - d], [27 + d / 2, 15 - d], [24 + d / 2, 12 - d], [27 + d / 2, 9 - d]])); },
    flag(p) { p.line(8, 4, 8, 29, 1.3).fill([[9, 4], [27, 9.5], [9, 16]]); },
};
function draw(art, name, cx, cy, size, pal, k) { if (ICONS[name]) ICONS[name](pen(art, cx, cy, size, pal, k === undefined ? 1 : k)); }
module.exports = { draw, ICONS };
