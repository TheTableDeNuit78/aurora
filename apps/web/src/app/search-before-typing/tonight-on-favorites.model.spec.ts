import { channelInitials } from '@iptvnator/shared/m3u-utils';
import {
    buildTonightRows,
    programmeStartMs,
    TONIGHT_LIMIT,
    tonightIn,
    tonightWindow,
    type TonightChannel,
} from './tonight-on-favorites.model';

const KEYS = 'PORTALS.SEARCH_VIEW.BEFORE_TYPING';

/** 20 Nov 2026 at hh:mm, local time — the clock the reader sees. */
function at(hours: number, minutes = 0, day = 20): number {
    return new Date(2026, 10, day, hours, minutes).getTime();
}

describe('tonightWindow', () => {
    it('opens at 18:00 in the afternoon and closes at midnight', () => {
        expect(tonightWindow(at(15, 12))).toEqual({
            fromMs: at(18),
            toMs: at(0, 0, 21),
        });
    });

    it('opens now once the evening has begun', () => {
        expect(tonightWindow(at(19, 5))).toEqual({
            fromMs: at(19, 5),
            toMs: at(0, 0, 21),
        });
    });
});

describe('tonightIn', () => {
    it('says the minutes under an hour, never « in 0 min »', () => {
        expect(tonightIn(at(19, 5) + 30_000, at(19, 5))).toEqual({
            key: `${KEYS}.TONIGHT_IN_MINUTES`,
            params: { minutes: 1 },
        });
        expect(tonightIn(at(20, 4), at(19, 5))).toEqual({
            key: `${KEYS}.TONIGHT_IN_MINUTES`,
            params: { minutes: 59 },
        });
    });

    it('says whole hours alone, and the minutes on two digits after', () => {
        expect(tonightIn(at(21, 5), at(19, 5))).toEqual({
            key: `${KEYS}.TONIGHT_IN_HOURS`,
            params: { hours: 2 },
        });
        expect(tonightIn(at(22, 40), at(19, 5))).toEqual({
            key: `${KEYS}.TONIGHT_IN_HOURS_MINUTES`,
            params: { hours: 3, minutes: '35' },
        });
        expect(tonightIn(at(20, 10), at(19, 5))).toEqual({
            key: `${KEYS}.TONIGHT_IN_HOURS_MINUTES`,
            params: { hours: 1, minutes: '05' },
        });
    });
});

describe('programmeStartMs', () => {
    it('reads the unix seconds first, then the ISO text', () => {
        expect(
            programmeStartMs({
                start: '2026-11-20T20:00:00.000Z',
                startTimestamp: 1_790_000_000,
            })
        ).toBe(1_790_000_000_000);
        expect(programmeStartMs({ start: '2026-11-20T20:00:00.000Z' })).toBe(
            Date.parse('2026-11-20T20:00:00.000Z')
        );
        expect(
            programmeStartMs({ start: 'x', start_timestamp: '1790000000' })
        ).toBe(1_790_000_000_000);
        expect(programmeStartMs({ start: 'not a date' })).toBeNaN();
    });
});

describe('buildTonightRows', () => {
    const rivage: TonightChannel = {
        id: 'rivage',
        name: 'FR - CINÉ RIVAGE HD',
        logo: null,
        programmes: [
            { title: 'Le Bal des Lucioles', startMs: at(23, 15) },
            { title: 'Trois Lunes', startMs: at(21, 5) },
            // On air already: not « to come ».
            { title: 'Le Journal', startMs: at(18, 30) },
            // Tomorrow: not tonight.
            { title: 'Nuit blanche', startMs: at(0, 30, 21) },
            { title: '   ', startMs: at(21, 30) },
        ],
    };
    const onde: TonightChannel = {
        id: 'onde',
        name: 'FR - ONDE 7 HEVC',
        logo: 'https://logo.example.test/onde7.png',
        programmes: [
            { title: 'Les Cartographes', startMs: at(22, 40) },
            { title: 'Les Cartographes', startMs: at(22, 40) },
        ],
    };

    it('lists what starts tonight on the favourites, the soonest first', () => {
        const rows = buildTonightRows([rivage, onde], at(19, 5), 0);

        expect(rows.map((row) => [row.title, row.channel])).toEqual([
            ['Trois Lunes', 'FR - CINÉ RIVAGE HD'],
            ['Les Cartographes', 'FR - ONDE 7 HEVC'],
            ['Le Bal des Lucioles', 'FR - CINÉ RIVAGE HD'],
        ]);
        expect(rows.map((row) => row.startMs)).toEqual([
            at(21, 5),
            at(22, 40),
            at(23, 15),
        ]);
        expect(rows.map((row) => row.in.params)).toEqual([
            { hours: 2 },
            { hours: 3, minutes: '35' },
            { hours: 4, minutes: '10' },
        ]);
    });

    it('gives each line the channel, its initials as Direct writes them, and its logo', () => {
        const [first, second] = buildTonightRows([rivage, onde], at(19, 5), 0);

        expect(first).toMatchObject({
            channelId: 'rivage',
            initials: 'CI',
            logo: null,
        });
        expect(second).toMatchObject({
            channelId: 'onde',
            initials: 'ON7',
            logo: 'https://logo.example.test/onde7.png',
        });
        expect(new Set([first.id, second.id]).size).toBe(2);
    });

    it('writes the channel as Direct does: its frames off, its letters read on the name left (R3-noms-ce-soir)', () => {
        // Seen on 30 Nov 2026 at 01:14: « FR - FRANCE 3 FHD ◉ · dans tes
        // favoris ». Direct's list writes « FR - FRANCE 3 FHD » (idea 7).
        const [row] = buildTonightRows(
            [
                {
                    id: 'france3',
                    name: 'FR - FRANCE 3 FHD ◉',
                    logo: null,
                    programmes: [{ title: 'Le Journal', startMs: at(20) }],
                },
            ],
            at(19, 5),
            0
        );

        expect(row.channel).toBe('FR - FRANCE 3 FHD');
        expect(row.initials).toBe(channelInitials('FR - FRANCE 3 FHD'));
    });

    it('shifts the guide by the offset set in Réglages before choosing', () => {
        // The provider writes 20:05; an offset of +60 min reads 21:05.
        const rows = buildTonightRows(
            [
                {
                    ...onde,
                    programmes: [{ title: 'Décalé', startMs: at(20, 5) }],
                },
            ],
            at(19, 5),
            60
        );

        expect(rows).toHaveLength(1);
        expect(rows[0].startMs).toBe(at(21, 5));
        expect(rows[0].in.params).toEqual({ hours: 2 });
    });

    it('keeps three lines at most', () => {
        const busy: TonightChannel = {
            ...onde,
            programmes: [20, 21, 22, 23].map((hour) => ({
                title: `À ${hour} h`,
                startMs: at(hour),
            })),
        };

        const rows = buildTonightRows([busy], at(19, 5), 0);

        expect(rows).toHaveLength(TONIGHT_LIMIT);
        expect(rows.map((row) => row.title)).toEqual([
            'À 20 h',
            'À 21 h',
            'À 22 h',
        ]);
    });

    it('waits for 18:00 in the afternoon', () => {
        const rows = buildTonightRows(
            [
                {
                    ...onde,
                    programmes: [
                        { title: 'Le goûter', startMs: at(16) },
                        { title: 'Le soir', startMs: at(18) },
                    ],
                },
            ],
            at(15, 12),
            0
        );

        expect(rows.map((row) => row.title)).toEqual(['Le soir']);
    });

    it('has nothing to say without a guide', () => {
        expect(buildTonightRows([], at(19, 5), 0)).toEqual([]);
        expect(
            buildTonightRows([{ ...onde, programmes: [] }], at(19, 5), 0)
        ).toEqual([]);
    });
});
