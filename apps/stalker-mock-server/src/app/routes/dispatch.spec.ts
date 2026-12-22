import { Request, Response } from 'express';
import { getPortalData, resetMac } from '../data-store';
import dispatchPortalAction from './dispatch';

// The real faker does not load under jest (an ES module): a faker whose
// draws, like the real one's, follow one sequence that `seed()` sets
// (the same stand-in as the Xtream mock's player-api-contract.spec.ts).
jest.mock('@faker-js/faker', () => {
    let state = 1;
    const next = () => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return state;
    };
    const text = () => `text ${next()}`;
    const day = () => new Date(Date.UTC(2020, 0, 1) + (next() % 2000) * 864e5);
    return {
        faker: {
            seed: (seed: number | number[]) => {
                state = ([] as number[])
                    .concat(seed)
                    .reduce((h, n) => Math.imul(h ^ n, 0x9e3779b1) >>> 0, 7);
            },
            company: { catchPhrase: text, name: text },
            date: { past: day },
            lorem: { paragraph: text, sentence: text, words: text },
            music: { genre: text, songName: text },
            person: { fullName: text },
            word: { noun: text },
        },
    };
});

/**
 * The mock portal's action contract, the one the e2e suites read.
 *
 * Moved from apps/web-e2e/src/stalker.e2e.ts (Hugo, 21 Dec 2026 at 23:29:
 * « sup ceux qui sont des doublons presque et mettre a jour les essaies
 * existant » ; 23:43: « le but est de réduire »): those checks asked the
 * mock server only, yet each loaded the app in its beforeEach. Here they
 * call the dispatcher the /stalker proxy route calls, in milliseconds. The
 * proxy route itself is what every app-driven test of that file goes
 * through; its scoped /reset answers every one of their beforeEach.
 *
 * Default scenario MAC: 8 categories per content type, 40 items per
 * category, 3 seasons × 8 episodes per series item.
 */
const DEFAULT_MAC = '00:1A:79:00:00:01';

type PortalBody = { js: unknown };

function portal(query: Record<string, string>): PortalBody {
    let body: PortalBody | undefined;
    const req = {
        query,
        headers: { cookie: `mac=${DEFAULT_MAC}` },
        params: {},
    } as unknown as Request;
    const res = {
        json: (data: PortalBody) => {
            body = data;
        },
        status: () => res,
        type: () => res,
        send: (text: string) => {
            throw new Error(`Plain-text portal answer: ${text}`);
        },
    } as unknown as Response;

    dispatchPortalAction(req, res);

    if (!body) {
        throw new Error(`No JSON answer to ${JSON.stringify(query)}`);
    }
    return body;
}

describe('stalker mock portal actions', () => {
    let log: jest.SpyInstance;

    beforeEach(() => {
        log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        resetMac(DEFAULT_MAC);
    });

    afterEach(() => {
        log.mockRestore();
    });

    it('regenerates the same catalog after a reset (deterministic seed)', () => {
        const query = { action: 'get_categories', type: 'vod' };
        const generated = getPortalData(DEFAULT_MAC);
        const before = portal(query).js;

        resetMac(DEFAULT_MAC);

        // The reset dropped the cached catalog: the next read builds anew…
        expect(getPortalData(DEFAULT_MAC)).not.toBe(generated);
        // …and the seed makes it the same one.
        expect(portal(query).js).toEqual(before);
    });

    it('create_link returns a playable stream URL', () => {
        const streamUrl = (
            portal({
                action: 'create_link',
                cmd: 'ffrt4://vod/20001/index.m3u8',
            }).js as { cmd: string }
        ).cmd;

        expect(streamUrl).toMatch(/^https?:\/\//);
        expect(streamUrl).toMatch(/\.m3u8$/);
    });

    it('returns radio categories and stations', () => {
        const categories = portal({ action: 'get_categories', type: 'radio' })
            .js as { id: string }[];
        expect(categories.length).toBeGreaterThan(0);

        const firstCategory = categories[0].id;
        const stations = portal({
            action: 'get_ordered_list',
            type: 'radio',
            category: firstCategory,
            p: '1',
            JsHttpRequest: '1-xml',
        }).js as { data: unknown[] };

        expect(stations.data[0]).toEqual(
            expect.objectContaining({
                category_id: firstCategory,
                radio: true,
            })
        );
    });

    it('loads the seasons of a series item', () => {
        // First fetch a series item to get its ID
        const list = portal({
            action: 'get_ordered_list',
            type: 'series',
            category: '3001',
            p: '1',
            JsHttpRequest: '1-xml',
        }).js as { data: { id: string }[] };
        const firstItem = list.data[0];
        expect(firstItem).toBeDefined();

        // Fetch seasons for the first series item
        const seasons = portal({
            action: 'get_ordered_list',
            type: 'series',
            movie_id: firstItem.id,
        }).js as { name: string; series: unknown[] }[];

        expect(Array.isArray(seasons)).toBeTruthy();
        // Default scenario has 3 seasons per series
        expect(seasons.length).toBe(3);
        expect(seasons[0].name).toBe('Season 1');
        expect(Array.isArray(seasons[0].series)).toBeTruthy();
        // Default scenario has 8 episodes per season
        expect(seasons[0].series.length).toBe(8);
    });
});
