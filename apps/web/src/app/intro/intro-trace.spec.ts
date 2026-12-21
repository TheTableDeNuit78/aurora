import {
    HALF,
    IntroMask,
    OVERLAP,
    PIECES,
    RADIUS,
    TRACE_END,
    TRACE_START,
    drawnShare,
    pieceLength,
    strokeMasks,
} from './intro-trace';

/**
 * D781 (old Aurora): the frame uncovered by its masks is the frame the dashed
 * stroke drew. A small grid in logo units: at each instant, are points laid
 * across the stroke's width, all along it, under a mask? Expected: visible up
 * to the end of the dash, hidden beyond, within one unit (anti-aliasing).
 */

type Pt = [number, number];
let TOTAL: number;
beforeEach(() => {
    TOTAL = PIECES.reduce((sum, piece) => sum + pieceLength(piece), 0);
});
const TOLERANCE = 1;

/** The numbers of a transform at fraction `k` of the mask's time. */
function values(mask: IntroMask, k: number): number[] {
    const read = (i: number): number[] =>
        (String(mask.frames[i].transform).match(/-?\d+(\.\d+)?/g) ?? []).map(
            Number
        );
    const offsets = mask.frames.map((frame) => Number(frame.offset));
    let i = 0;
    while (i < offsets.length - 2 && offsets[i + 1] < k) i++;
    const a = read(i);
    const b = read(i + 1);
    const f =
        offsets[i + 1] > offsets[i]
            ? Math.min(
                  1,
                  Math.max(0, (k - offsets[i]) / (offsets[i + 1] - offsets[i]))
              )
            : 1;
    return a.map((x, j) => x + (b[j] - x) * f);
}

const inside = (
    p: Pt,
    box: { x: number; y: number; w: number; h: number }
): boolean =>
    p[0] >= box.x &&
    p[0] <= box.x + box.w &&
    p[1] >= box.y &&
    p[1] <= box.y + box.h;

/** Is the point under this mask at `t` seconds, as the browser would draw it? */
function covers(mask: IntroMask, p: Pt, t: number): boolean {
    if (!inside(p, mask.window)) return false;
    const k = Math.min(1, Math.max(0, (t - mask.start) / mask.duration));
    const n = values(mask, k);
    if (String(mask.frames[0].transform).startsWith('translate')) {
        return inside([p[0] - n[0], p[1] - n[1]], mask.mask);
    }
    const [ox, oy] = mask.origin
        .split(' ')
        .map((v) => Number(v.replace('px', '')));
    const o: Pt = [mask.mask.x + ox, mask.mask.y + oy];
    const a = (-n[0] * Math.PI) / 180;
    const dx = p[0] - o[0];
    const dy = p[1] - o[1];
    return inside(
        [
            o[0] + dx * Math.cos(a) - dy * Math.sin(a),
            o[1] + dx * Math.sin(a) + dy * Math.cos(a),
        ],
        mask.mask
    );
}

/** The point `d` along a piece, `w` across the stroke from its middle line. */
function pointOn(piece: (typeof PIECES)[number], d: number, w: number): Pt {
    const length = pieceLength(piece);
    if (piece.side) {
        const ux = (piece.to[0] - piece.from[0]) / length;
        const uy = (piece.to[1] - piece.from[1]) / length;
        return [
            piece.from[0] + ux * d - uy * w,
            piece.from[1] + uy * d + ux * w,
        ];
    }
    const phi = ((piece.start + (90 * d) / length) * Math.PI) / 180;
    return [
        piece.centre[0] + (RADIUS + w) * Math.cos(phi),
        piece.centre[1] + (RADIUS + w) * Math.sin(phi),
    ];
}

/** The point of the middle line at distance `s` from the start. */
function centreAt(s: number): Pt {
    let s0 = 0;
    for (const piece of PIECES) {
        const length = pieceLength(piece);
        if (s < s0 + length) return pointOn(piece, s - s0, 0);
        s0 += length;
    }
    return pointOn(PIECES[PIECES.length - 1], 0, 0);
}

/** Points across the stroke, all along it, with their distance from the start. */
function points(): { p: Pt; s: number }[] {
    const all: { p: Pt; s: number }[] = [];
    let s0 = 0;
    for (const piece of PIECES) {
        const length = pieceLength(piece);
        for (let d = 0.25; d < length; d += 0.5) {
            for (const w of [-HALF + 0.5, -8, -4, 0, 4, 8, HALF - 0.5]) {
                all.push({ p: pointOn(piece, d, w), s: s0 + d });
            }
        }
        s0 += length;
    }
    return all;
}

describe('startup intro — the frame uncovered by its masks (D781)', () => {
    it('shows the stroke up to the end of the dash and nothing beyond, within one unit, at every instant', () => {
        const masks = strokeMasks();
        const pts = points();
        const faults: string[] = [];
        let worst = 0;
        for (let t = 0; t <= 0.8 + 1e-9; t += 0.01) {
            const end =
                drawnShare(
                    Math.min(
                        1,
                        Math.max(
                            0,
                            (t - TRACE_START) / (TRACE_END - TRACE_START)
                        )
                    )
                ) * TOTAL;
            for (const { p, s } of pts) {
                const hidden = masks.some((mask) => covers(mask, p, t));
                const gap = hidden ? end - s : s - end;
                if (gap > 0) worst = Math.max(worst, gap);
                if (gap > TOLERANCE && faults.length < 8) {
                    faults.push(
                        `${(t * 1000).toFixed(0)} ms: (${p[0].toFixed(1)}, ${p[1].toFixed(1)}) at ${s.toFixed(1)} is ${hidden ? 'hidden' : 'shown'}, end at ${end.toFixed(1)}`
                    );
                }
            }
        }
        expect({ faults, worst: worst <= TOLERANCE }).toEqual({
            faults: [],
            worst: true,
        });
    });

    it('lets neighbouring masks share the stroke where they meet, so no thread of light shows between them', () => {
        const masks = strokeMasks();
        let s0 = 0;
        const seams = PIECES.map((piece) => {
            const junction = s0;
            s0 += pieceLength(piece);
            // At rest, half a unit on either side of the junction: one of
            // the two stretches must lie under both masks.
            const shared = [junction - 0.5, junction + 0.5].some(
                (s) =>
                    masks.filter((mask) =>
                        covers(mask, centreAt((s + TOTAL) % TOTAL), 0)
                    ).length >= 2
            );
            return { junction: Math.round(junction), shared };
        });
        expect(seams).toEqual(seams.map((seam) => ({ ...seam, shared: true })));
    });

    it('has nine masks inside the logo, all at rest before the stroke and gone after it', () => {
        const masks = strokeMasks();
        expect(masks).toHaveLength(9);
        for (const mask of masks) {
            expect(mask.window.x).toBeGreaterThanOrEqual(0);
            expect(mask.window.y).toBeGreaterThanOrEqual(0);
            expect(mask.window.x + mask.window.w).toBeLessThanOrEqual(256);
            expect(mask.window.y + mask.window.h).toBeLessThanOrEqual(256);
            expect(mask.start).toBeGreaterThanOrEqual(TRACE_START);
            expect(mask.start + mask.duration).toBeLessThanOrEqual(
                TRACE_END + 1e-9
            );
        }
        expect(OVERLAP).toBeGreaterThan(0);
    });
});
