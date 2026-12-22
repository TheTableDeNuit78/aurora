import {
    AURORA_CATEGORY_ANSWER_TTL_MS,
    AURORA_CATEGORY_ANSWER_WAIT_MS,
    AURORA_CATEGORY_MAX_IDS,
    AURORA_CATEGORY_PENDING_TTL_MS,
    AURORA_CATEGORY_REQUESTS_PATH,
    isAuroraCategoryRequestId,
    parseAuroraCategoryRequest,
} from './aurora-categories';

describe('the phone’s category requests (3R-TEL-CATEGORIES-GERER-F5)', () => {
    const request = {
        id: 'tel-lz3k9-ab12',
        account: 'compte-du-serveur',
        type: 'movies',
        hide: [12, 40],
        show: [7],
    };

    it('reads a request, the list shown by hand only when given', () => {
        // Strict: absent stays absent, never `shownByHand: undefined`.
        expect(parseAuroraCategoryRequest(request)).toStrictEqual(request);
        expect(
            parseAuroraCategoryRequest({ ...request, shownByHand: [] })
        ).toEqual({ ...request, shownByHand: [] });
        expect(
            parseAuroraCategoryRequest({ ...request, shownByHand: [3] })
        ).toEqual({ ...request, shownByHand: [3] });
        // Nothing else of the body is kept.
        expect(
            parseAuroraCategoryRequest({ ...request, extra: 'x' })
        ).toStrictEqual(request);
    });

    it('one path for the phone, the server and the PC', () => {
        // The server mounts its router at `/v1` + `/aurora/categories/requests`
        // (`aurora-categories-router.ts`); the phone posts there and the PC
        // hears it as the server's `changed` (`hosted-server.service.ts`).
        expect(AURORA_CATEGORY_REQUESTS_PATH).toBe(
            '/v1/aurora/categories/requests'
        );
    });

    it('refuses what is not one', () => {
        for (const bad of [
            null,
            'x',
            7,
            { ...request, id: 'tel/1' },
            { ...request, id: 'x'.repeat(65) },
            { ...request, account: '' },
            { ...request, account: 7 },
            { ...request, account: 'a'.repeat(257) },
            { ...request, type: 'vod' },
            { ...request, type: undefined },
            { ...request, hide: undefined },
            { ...request, hide: ['12'] },
            { ...request, hide: [1.5] },
            { ...request, show: null },
            { ...request, show: [Number.NaN] },
            { ...request, shownByHand: 'all' },
            { ...request, shownByHand: [Infinity] },
            {
                ...request,
                hide: Array.from(
                    { length: AURORA_CATEGORY_MAX_IDS + 1 },
                    (_, i) => i
                ),
            },
        ]) {
            expect(parseAuroraCategoryRequest(bad)).toBeNull();
        }
        // The longest list allowed passes; the account at its longest too.
        expect(
            parseAuroraCategoryRequest({
                ...request,
                account: 'a'.repeat(256),
                show: Array.from(
                    { length: AURORA_CATEGORY_MAX_IDS },
                    (_, i) => i
                ),
            })
        ).not.toBeNull();
    });

    it('reads the three types of the PC’s base', () => {
        for (const type of ['live', 'movies', 'series'])
            expect(parseAuroraCategoryRequest({ ...request, type })?.type).toBe(
                type
            );
    });

    it('ids are short words', () => {
        expect(isAuroraCategoryRequestId('tel-lz3k9-ab12_cd')).toBe(true);
        expect(isAuroraCategoryRequestId('x'.repeat(64))).toBe(true);
        expect(isAuroraCategoryRequestId('')).toBe(false);
        expect(isAuroraCategoryRequestId('x'.repeat(65))).toBe(false);
        expect(isAuroraCategoryRequestId('tel 1')).toBe(false);
        expect(isAuroraCategoryRequestId(7)).toBe(false);
    });

    it('a request is dropped before the phone stops waiting, its answer kept after', () => {
        expect(AURORA_CATEGORY_PENDING_TTL_MS).toBeLessThan(
            AURORA_CATEGORY_ANSWER_WAIT_MS
        );
        expect(AURORA_CATEGORY_ANSWER_WAIT_MS).toBeLessThan(
            AURORA_CATEGORY_ANSWER_TTL_MS
        );
    });
});
