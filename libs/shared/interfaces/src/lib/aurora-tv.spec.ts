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
        expect(parseAuroraTvRequest({ id: 'tel-1', kind: 'discover' })).toEqual({
            id: 'tel-1',
            kind: 'discover',
        });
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
            { id: 'tel-1', kind: 'control', control: { type: 'seek-to', seconds: Number.NaN } },
            { id: 'tel-1', kind: 'control', control: { type: 'seek-to', seconds: '10' } },
            { id: 'tel-1', kind: 'start' },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: '', queue: [film] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'x'.repeat(257), queue: [film] } },
            { id: 'tel-1', kind: 'start', start: { queue: [film] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: film } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [null] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [{ title: 'x' }] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [{ url: 'file:///C:/secret.txt', title: 'x' }] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [{ url: 'javascript:alert(1)', title: 'x' }] } },
            { id: 'tel-1', kind: 'start', start: { deviceId: 'tv-1', queue: [{ url: film.url }] } },
            {
                id: 'tel-1',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: Array.from({ length: AURORA_TV_MAX_QUEUE + 1 }, () => film),
                },
            },
        ])
            expect(parseAuroraTvRequest(body)).toBeNull();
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
