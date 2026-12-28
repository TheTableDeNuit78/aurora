import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getEpgListings, getShortEpgListings, resetAll } from './data-store.js';
import {
    generateClockAlignedEpgListings,
    LIVE_STREAM_ID_BASE,
    type RawEpgListing,
} from './generators/live.generator.js';

// Every draw is named after the seed it follows, so the same titles prove the
// same seed and the same order (the real faker is not loaded by jest here).
jest.mock('@faker-js/faker', () => {
    let seeded = '';
    let drawn = 0;
    const draw = () => `${seeded}#${drawn++}`;
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    return {
        faker: {
            seed: jest.fn((value: unknown) => {
                seeded = JSON.stringify(value);
                drawn = 0;
            }),
            company: { catchPhrase: draw, name: draw },
            date: { past: () => fixedDate, recent: () => fixedDate },
            location: { country: draw },
            lorem: { paragraph: draw, sentence: draw, words: draw },
            music: { genre: draw, songName: draw },
            number: { int: ({ min = 0 }: { min?: number }) => min },
            person: { fullName: draw },
        },
    };
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CHANNEL = LIVE_STREAM_ID_BASE;
/** The first channel of `marketing` (MARKETING_LIVE_STREAM_ID_BASE, marketing.generator.ts). */
const MARKETING_CHANNEL = 52_000;

/** A local time on 28 Nov 2026 (a day without a clock change). */
const at = (hour: number, minute = 0, second = 0, day = 28) =>
    new Date(2026, 10, day, hour, minute, second).getTime();

/** Either side of even hours, of odd hours and of midnight. */
const MOMENTS: ReadonlyArray<readonly [string, number]> = [
    ['06:01', at(6, 1)],
    ['06:59:59', at(6, 59, 59)],
    ['07:59:59', at(7, 59, 59)],
    ['08:00', at(8)],
    ['08:13', at(8, 13)],
    ['13:47', at(13, 47)],
    ['22:30', at(22, 30)],
    ['23:59:59', at(23, 59, 59)],
    ['00:00 the next day', at(0, 0, 0, 29)],
    ['01:10 the next day', at(1, 10, 0, 29)],
];

const startMs = (listing: RawEpgListing) =>
    Number(listing.start_timestamp) * 1000;
const stopMs = (listing: RawEpgListing) =>
    Number(listing.stop_timestamp) * 1000;
const onAir = (listings: readonly RawEpgListing[], nowMs: number) =>
    listings.filter(
        (listing) => startMs(listing) <= nowMs && nowMs < stopMs(listing)
    );
const middleOf = (listing: RawEpgListing) =>
    (startMs(listing) + stopMs(listing)) / 2;
const localMidnightOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

describe('the clock-aligned guide (the playback journey, J3)', () => {
    it.each(MOMENTS)(
        'centres the programme on air at 45 past an odd hour of the same day at %s',
        (_label, nowMs) => {
            const listings = generateClockAlignedEpgListings(CHANNEL, nowMs);
            const airing = onAir(listings, nowMs);
            expect(airing).toHaveLength(1);
            const middle = middleOf(airing[0]);
            expect(((middle - localMidnightOf(middle)) / MINUTE) % 120).toBe(
                105
            );
            expect(new Date(middle).toDateString()).toBe(
                new Date(nowMs).toDateString()
            );
            expect(stopMs(airing[0]) - startMs(airing[0])).toBe(220 * MINUTE);
        }
    );

    it('lays the guide out the same way around that middle at every moment', () => {
        const shapes = MOMENTS.map(([, nowMs]) => {
            const listings = generateClockAlignedEpgListings(CHANNEL, nowMs);
            const middle = middleOf(onAir(listings, nowMs)[0]);
            return listings.map((listing) => [
                startMs(listing) - middle,
                stopMs(listing) - middle,
            ]);
        });
        for (const shape of shapes) expect(shape).toEqual(shapes[0]);

        const [first] = shapes;
        // Back to back, two days back and three ahead of the even hour.
        expect(
            first.every(
                ([, stop], i) =>
                    i === first.length - 1 || stop === first[i + 1][0]
            )
        ).toBe(true);
        expect(first[0][0]).toBe(-105 * MINUTE - 2 * 24 * HOUR);
        expect(first[first.length - 1][1]).toBe(-105 * MINUTE + 3 * 24 * HOUR);
        // Half-hour programmes, but the programme on air and its two neighbours.
        const lengths = first.map(([start, stop]) => (stop - start) / MINUTE);
        expect(lengths.filter((length) => length !== 30)).toEqual([
            25, 220, 25,
        ]);
    });

    it('keeps a guide fetched just before an even hour right for an hour and a half after it', () => {
        const fetchedAt = at(7, 59, 59);
        const listings = generateClockAlignedEpgListings(CHANNEL, fetchedAt);
        const drawnAt = at(9, 34, 59);
        expect(onAir(listings, drawnAt)).toEqual(onAir(listings, fetchedAt));
    });
});

/**
 * The guide ribbon of the playback journey at its opening zoom, as libs/ui/epg
 * draws it; libs/ui/epg/src/lib/epg-timeline/epg-timeline-journey-geometry.spec.ts
 * fails if one of these figures changes there.
 */
const RIBBON = {
    /** TIMELINE_DEFAULT_SCALE (epg-timeline.utils.ts). */
    pxPerMinute: 1.75,
    /**
     * The ribbon's width in the journey: the host's clientWidth, 581 px in
     * every run of J3 on 28 Nov 2026 at 07:20 (a 1,264 px window, dpr 1).
     */
    widthPx: 581,
    /** TIMELINE_LABEL_ALLOWANCE_PX (epg-timeline-window.controller.ts). */
    labelAllowancePx: 160,
    /** TIMELINE_BLOCK_GAP_PX (epg-timeline-render.util.ts). */
    blockGapPx: 4,
    /** timelineTickStepForScale(1.75) (epg-timeline-render.util.ts). */
    tickStepMin: 120,
} as const;

const pxToMs = (px: number) => (px / RIBBON.pxPerMinute) * MINUTE;
const TICK_STEP_MS = RIBBON.tickStepMin * MINUTE;
const minutesToNearestTick = (ms: number) => {
    const past = (ms - localMidnightOf(ms)) % TICK_STEP_MS;
    return Math.min(past, TICK_STEP_MS - past) / MINUTE;
};

/**
 * What the ribbon renders around `centreMs` (timelineWindowRange: one width
 * each side; marksInRange: the ticks, midnight's divider among them, from a
 * label's room left of that; renderItemsInRange: the blocks whose drawn width,
 * the programme less the gap, reaches into it).
 */
function ribbonAround(
    listings: readonly RawEpgListing[],
    centreMs: number,
    widthPx: number = RIBBON.widthPx
) {
    const fromMs = centreMs - pxToMs(widthPx);
    const toMs = centreMs + pxToMs(widthPx);
    const ticksFromMs = fromMs - pxToMs(RIBBON.labelAllowancePx);
    const gapMs = pxToMs(RIBBON.blockGapPx);
    const ticks: number[] = [];
    for (
        let tick = localMidnightOf(ticksFromMs);
        tick <= toMs;
        tick += TICK_STEP_MS
    ) {
        if (tick >= ticksFromMs) ticks.push(tick);
    }
    const blocks = listings.filter(
        (listing) =>
            stopMs(listing) - gapMs >= fromMs && startMs(listing) <= toMs
    );
    // How far each edge is from the nearest block that would come in or go.
    const blockEdgeMinutes = [
        ...listings.map((listing) => stopMs(listing) - gapMs - fromMs),
        ...listings.map((listing) => startMs(listing) - toMs),
    ].reduce((nearest, gap) => Math.min(nearest, Math.abs(gap)), Infinity);
    return {
        ticks,
        blocks,
        tickEdgeMinutes: Math.min(
            minutesToNearestTick(ticksFromMs),
            minutesToNearestTick(toMs)
        ),
        blockEdgeMinutes: blockEdgeMinutes / MINUTE,
    };
}

const OFFSET_MIN = -new Date(at(12)).getTimezoneOffset();

describe(`the playback journey's ribbon on the local clock (UTC${OFFSET_MIN >= 0 ? '+' : ''}${OFFSET_MIN} min here)`, () => {
    it.each(MOMENTS)(
        'renders the same six ticks and seventeen blocks, far from coming in or going, at %s',
        (_label, nowMs) => {
            const listings = generateClockAlignedEpgListings(CHANNEL, nowMs);
            const centre = middleOf(onAir(listings, nowMs)[0]);
            const ribbon = ribbonAround(listings, centre);

            expect(
                ribbon.ticks.map((tick) => (tick - centre) / MINUTE)
            ).toEqual([-345, -225, -105, 15, 135, 255]);
            expect(ribbon.blocks).toHaveLength(17);
            expect(ribbon.tickEdgeMinutes).toBeGreaterThan(40);
            expect(ribbon.blockEdgeMinutes).toBeGreaterThan(12);
        }
    );

    it('keeps those ticks for a ribbon from 450 to 650 px wide, and those blocks from 556 to 603 px', () => {
        const nowMs = at(8, 13);
        const listings = generateClockAlignedEpgListings(CHANNEL, nowMs);
        const centre = middleOf(onAir(listings, nowMs)[0]);
        const at581 = ribbonAround(listings, centre);
        for (let widthPx = 450; widthPx <= 650; widthPx++) {
            const ribbon = ribbonAround(listings, centre, widthPx);
            expect([widthPx, ribbon.ticks]).toEqual([widthPx, at581.ticks]);
            if (widthPx >= 556 && widthPx <= 603) {
                expect([widthPx, ribbon.blocks]).toEqual([
                    widthPx,
                    at581.blocks,
                ]);
            }
        }
        expect(ribbonAround(listings, centre, 445).ticks).not.toEqual(
            at581.ticks
        );
        expect(ribbonAround(listings, centre, 555).blocks).not.toEqual(
            at581.blocks
        );
        expect(ribbonAround(listings, centre, 604).blocks).not.toEqual(
            at581.blocks
        );
    });

    it('gives the playback journey the band of widths it checks', () => {
        const nowMs = at(8, 13);
        const listings = generateClockAlignedEpgListings(CHANNEL, nowMs);
        const centre = middleOf(onAir(listings, nowMs)[0]);
        const drawn = (widthPx: number) => {
            const ribbon = ribbonAround(listings, centre, widthPx);
            return JSON.stringify([
                ribbon.ticks,
                ribbon.blocks.map((listing) => listing.id),
            ]);
        };
        const at581 = drawn(RIBBON.widthPx);
        let min = RIBBON.widthPx;
        while (drawn(min - 1) === at581) min--;
        let max = RIBBON.widthPx;
        while (drawn(max + 1) === at581) max++;
        expect({ min, max }).toEqual({ min: 556, max: 603 });

        // The journey fails a run whose ribbon leaves that band.
        const journey = readFileSync(
            join(
                process.cwd(),
                'apps/electron-backend-e2e/src/performance/playback-journey-ribbon.ts'
            ),
            'utf8'
        );
        const band =
            /PLAYBACK_JOURNEY_RIBBON_WIDTH_BAND_PX = \{\s*min: (\d+),\s*max: (\d+),?\s*\}/.exec(
                journey
            );
        expect(band && { min: Number(band[1]), max: Number(band[2]) }).toEqual({
            min,
            max,
        });
    });
});

describe('the guides of the accounts', () => {
    beforeEach(() => resetAll());
    afterEach(() => jest.restoreAllMocks());

    it('lays its guide out again at every request, with the same titles', () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(at(7, 30));
        const first = getEpgListings('journey-live', 'journey-live', CHANNEL);
        clock.mockReturnValue(at(8, 30));
        const second = getEpgListings('journey-live', 'journey-live', CHANNEL);

        expect(new Date(middleOf(onAir(first, at(7, 30))[0])).getHours()).toBe(
            7
        );
        expect(new Date(middleOf(onAir(second, at(8, 30))[0])).getHours()).toBe(
            9
        );
        expect(new Set(first.map((listing) => listing.title)).size).toBe(
            first.length
        );
        expect(second.map((listing) => listing.title)).toEqual(
            first.map((listing) => listing.title)
        );
    });

    it('answers get_short_epg from the programme on air', () => {
        jest.spyOn(Date, 'now').mockReturnValue(at(13, 47));
        const [first] = getShortEpgListings(
            'journey-live',
            'journey-live',
            CHANNEL,
            4
        );
        expect(new Date(middleOf(first)).getHours()).toBe(13);
    });

    it("leaves live-fallback's guide as it was: laid out from the first request, then kept", () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(at(7, 30));
        const first = getEpgListings('live-fallback', 'live-fallback', CHANNEL);
        clock.mockReturnValue(at(8, 30));
        expect(getEpgListings('live-fallback', 'live-fallback', CHANNEL)).toBe(
            first
        );
        expect(onAir(first, at(7, 30)).map(startMs)).toEqual([at(7, 30)]);
    });

    // The photo of Direct (aurora-captures.e2e.ts) showed the next programme
    // when a half-hour struck between the account's first request and it.
    it.each(MOMENTS)(
        "keeps marketing's third programme on air for a quarter of an hour, asked first at %s",
        (_label, nowMs) => {
            const clock = jest.spyOn(Date, 'now').mockReturnValue(nowMs);
            const guide = getEpgListings(
                'marketing',
                'marketing',
                MARKETING_CHANNEL
            );
            clock.mockReturnValue(nowMs + 15 * MINUTE - 1);
            expect(
                getEpgListings('marketing', 'marketing', MARKETING_CHANNEL)
            ).toBe(guide);

            const third = [`${MARKETING_CHANNEL}-2`];
            for (const ms of [nowMs, nowMs + 15 * MINUTE - 1]) {
                expect(onAir(guide, ms).map(({ id }) => id)).toEqual(third);
            }
        }
    );
});
