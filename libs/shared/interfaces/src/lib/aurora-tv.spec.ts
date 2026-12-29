import {
    AURORA_TV_ANSWER_WAIT_MS,
    AURORA_TV_MAX_QUEUE,
    AURORA_TV_PENDING_TTL_MS,
    isAuroraTvRequestId,
    parseAuroraTvRequest,
} from './aurora-tv';

const film = { url: 'http://provider.test/movie/u/p/42.mkv', title: 'Le film' };

describe('parseAuroraTvRequest (C249 b — what a phone may ask the PC for the TV)', () => {
    it('reads the three things a phone asks: find the TVs, send a queue, press a button', () => {
        expect(parseAuroraTvRequest({ id: 'tel-1', kind: 'discover' })).toEqual(
            {
                id: 'tel-1',
                kind: 'discover',
            }
        );
        expect(
            parseAuroraTvRequest({
                id: 'tel-2',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [film] },
            })
        ).toEqual({
            id: 'tel-2',
            kind: 'start',
            start: { deviceId: 'tv-1', queue: [film] },
        });
        for (const control of [
            { type: 'play' },
            { type: 'pause' },
            { type: 'next' },
            { type: 'stop' },
            { type: 'seek-by', seconds: -10 },
            { type: 'seek-to', seconds: 641 },
        ])
            expect(
                parseAuroraTvRequest({ id: 'tel-3', kind: 'control', control })
            ).toEqual({ id: 'tel-3', kind: 'control', control });
    });

    it('reads « Continuer ici », and nothing more of it (idea 174)', () => {
        expect(
            parseAuroraTvRequest({
                id: 'tel-5',
                kind: 'take-film',
                control: { type: 'stop' },
                url: 'file:///C:/x',
            })
        ).toEqual({ id: 'tel-5', kind: 'take-film' });
    });

    it('keeps only what it knows of a control (no extra field reaches the TV)', () => {
        expect(
            parseAuroraTvRequest({
                id: 'tel-4',
                kind: 'control',
                control: { type: 'pause', seconds: 5, url: 'file:///C:/x' },
            })
        ).toEqual({ id: 'tel-4', kind: 'control', control: { type: 'pause' } });
    });

    it('refuses anything else', () => {
        for (const body of [
            null,
            undefined,
            'discover',
            42,
            {},
            { kind: 'discover' },
            { id: '', kind: 'discover' },
            { id: 'a b', kind: 'discover' },
            { id: '../x', kind: 'discover' },
            { id: 'x'.repeat(65), kind: 'discover' },
            { id: 'tel-1', kind: 'launch' },
            { id: 'tel-1', kind: 'control' },
            { id: 'tel-1', kind: 'control', control: { type: 'volume' } },
            { id: 'tel-1', kind: 'control', control: { type: 'seek-by' } },
            {
                id: 'tel-1',
                kind: 'control',
                control: { type: 'seek-to', seconds: Number.NaN },
            },
            {
                id: 'tel-1',
                kind: 'control',
                control: { type: 'seek-to', seconds: '10' },
            },
            { id: 'tel-1', kind: 'start' },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [] },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: '', queue: [film] },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'x'.repeat(257), queue: [film] },
            },
            { id: 'tel-1', kind: 'start', start: { queue: [film] } },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: film },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [null] },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [{ title: 'x' }] },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: [{ url: 'file:///C:/secret.txt', title: 'x' }],
                },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: [{ url: 'javascript:alert(1)', title: 'x' }],
                },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [{ url: film.url }] },
            },
            {
                id: 'tel-1',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: Array.from(
                        { length: AURORA_TV_MAX_QUEUE + 1 },
                        () => film
                    ),
                },
            },
        ])
            expect(parseAuroraTvRequest(body)).toBeNull();
    });

    it('a run starts at the episode asked, and the TV list picks an episode (C272 a, Hugo, 1 Dec. 2026 at 13:49)', () => {
        const queue = [
            film,
            { ...film, title: 'É2' },
            { ...film, title: 'É3' },
        ];
        expect(
            parseAuroraTvRequest({
                id: 'tel-6',
                kind: 'start',
                start: { deviceId: 'tv-1', queue, index: 2 },
            })?.start
        ).toEqual({ deviceId: 'tv-1', queue, index: 2 });
        // No index: none is invented.
        expect(
            parseAuroraTvRequest({
                id: 'tel-7',
                kind: 'start',
                start: { deviceId: 'tv-1', queue },
            })?.start
        ).not.toHaveProperty('index');
        expect(
            parseAuroraTvRequest({
                id: 'tel-8',
                kind: 'control',
                control: { type: 'episode', index: 4, seconds: 9 },
            })
        ).toEqual({
            id: 'tel-8',
            kind: 'control',
            control: { type: 'episode', index: 4 },
        });
        for (const index of [-1, 1.5, '1', null, AURORA_TV_MAX_QUEUE])
            expect(
                parseAuroraTvRequest({
                    id: 'tel-9',
                    kind: 'control',
                    control: { type: 'episode', index },
                })
            ).toBeNull();
        expect(
            parseAuroraTvRequest({
                id: 'tel-9',
                kind: 'control',
                control: { type: 'episode' },
            })
        ).toBeNull();
        // An index past the run, or not a whole number, refuses the whole start.
        for (const index of [3, -1, 0.5, '0'])
            expect(
                parseAuroraTvRequest({
                    id: 'tel-10',
                    kind: 'start',
                    start: { deviceId: 'tv-1', queue, index },
                })
            ).toBeNull();
    });

    it('takes a whole season, up to its limit', () => {
        const queue = Array.from({ length: AURORA_TV_MAX_QUEUE }, () => film);
        expect(
            parseAuroraTvRequest({
                id: 'tel-5',
                kind: 'start',
                start: { deviceId: 'tv-1', queue },
            })?.start?.queue
        ).toHaveLength(AURORA_TV_MAX_QUEUE);
    });

    it('ids: letters, digits, - and _, 64 at most', () => {
        expect(isAuroraTvRequestId('tel-lz3k9-ab12_cd')).toBe(true);
        expect(isAuroraTvRequestId('x'.repeat(64))).toBe(true);
        expect(isAuroraTvRequestId('x'.repeat(65))).toBe(false);
        expect(isAuroraTvRequestId('tel/1')).toBe(false);
        expect(isAuroraTvRequestId(7)).toBe(false);
    });

    it('a request the PC did not take is dropped before the phone gives up: it can never start the TV later', () => {
        expect(AURORA_TV_PENDING_TTL_MS).toBeLessThan(AURORA_TV_ANSWER_WAIT_MS);
    });
});
