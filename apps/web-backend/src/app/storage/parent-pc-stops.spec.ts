import { createParentPcStops } from './parent-pc-stops';

const FILM = 'http://provider.test/movie/u/p/2.mp4';
const TV = 'http://provider.test/live/u/p/1.ts';

describe('createParentPcStops (C407 D, the other way)', () => {
    it('none until the PC sends its stops, then its whole list each time, in place of the last', () => {
        const pc = createParentPcStops();
        expect(pc.stops()).toEqual([]);
        expect(pc.receive({ pcStops: [{ url: FILM, at: 5 }] })).toBe(true);
        expect(pc.stops()).toEqual([{ url: FILM, at: 5 }]);
        expect(
            pc.receive({
                pcStops: [
                    { url: TV, at: 7 },
                    { url: TV, at: 9 },
                ],
            })
        ).toBe(true);
        // One per stop: the same channel stopped twice held two places.
        expect(pc.stops()).toEqual([
            { url: TV, at: 7 },
            { url: TV, at: 9 },
        ]);
        expect(pc.receive({ pcStops: [] })).toBe(true);
        expect(pc.stops()).toEqual([]);
    });

    it('keeps only what is a stop; a list that is not one counts as none', () => {
        const pc = createParentPcStops();
        pc.receive({
            pcStops: [
                { url: FILM, at: 1 },
                { url: 'file:///C:/secret.txt', at: 2 },
                { url: TV, at: -1 },
                { url: TV },
                42,
            ],
        });
        expect(pc.stops()).toEqual([{ url: FILM, at: 1 }]);
        expect(pc.receive({ pcStops: 'not a list' })).toBe(true);
        expect(pc.stops()).toEqual([]);
    });

    it('takes what the PC reads with its stops, http(s) addresses each once; absent, it reads nothing (4-IDEE-13 2/2)', () => {
        const pc = createParentPcStops();
        expect(pc.playing()).toEqual([]);
        pc.receive({
            pcStops: [{ url: FILM, at: 1 }],
            pcPlaying: [TV, TV, 'file:///C:/secret.txt', 42],
        });
        expect(pc.playing()).toEqual([TV]);
        expect(pc.stops()).toEqual([{ url: FILM, at: 1 }]);
        // The next message without it: the PC stopped reading.
        pc.receive({ pcStops: [{ url: FILM, at: 1 }] });
        expect(pc.playing()).toEqual([]);
        pc.receive({ pcStops: [], pcPlaying: 'not a list' });
        expect(pc.playing()).toEqual([]);
    });

    it('takes the places the PC lost with its stops, and who it saw; absent, none (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', () => {
        const pc = createParentPcStops();
        expect(pc.lost()).toEqual([]);
        pc.receive({
            pcStops: [],
            pcLost: [{ url: FILM, at: 3 }, { url: 'file:///C:/x', at: 4 }, 42],
        });
        expect(pc.lost()).toEqual([{ url: FILM, at: 3 }]);
        expect(pc.stops()).toEqual([]);
        pc.receive({ pcStops: [] });
        expect(pc.lost()).toEqual([]);
        // And who the PC saw on an account this evening.
        const seen = { username: 'u', at: 5 };
        expect(pc.seen()).toEqual([]);
        pc.receive({ pcStops: [], pcSeen: [seen, { username: 'u' }, 42] });
        expect(pc.seen()).toEqual([seen]);
        pc.receive({ pcStops: [] });
        expect(pc.seen()).toEqual([]);
    });

    it('leaves the PC’s other messages to their readers, and keeps its list', () => {
        const pc = createParentPcStops();
        pc.receive({ pcStops: [{ url: FILM, at: 1 }] });
        for (const other of [
            'stop',
            null,
            undefined,
            42,
            { tmdbKey: 'x' },
            { audioRelay: {} },
        ])
            expect(pc.receive(other)).toBe(false);
        expect(pc.stops()).toEqual([{ url: FILM, at: 1 }]);
    });
});
