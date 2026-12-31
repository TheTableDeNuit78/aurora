import { createXtreamMockApp } from './server.js';
import { resetAll } from './data-store.js';
import {
    type RunningTestServer,
    startLoopbackServer,
} from './testing/http-server.fixture.js';

// The real faker does not load under jest (an ES module): a faker whose
// draws, like the real one's, follow one sequence that `seed()` sets
// (the same stand-in as stable-after-reset.spec.ts).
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
            date: { past: day, recent: day },
            location: { country: text },
            lorem: { paragraph: text, sentence: text, words: text },
            music: { genre: text, songName: text },
            number: {
                int: ({
                    min = 0,
                    max = 1000,
                }: {
                    min?: number;
                    max?: number;
                }) => min + (next() % (max - min + 1)),
            },
            person: { fullName: text },
        },
    };
});

jest.setTimeout(60_000);

/**
 * The mock portal's player_api contract, the one the e2e suites read.
 *
 * Moved from apps/web-e2e/src/xtream.e2e.ts (Hugo, 21 Dec 2026 at 23:29:
 * « sup ceux qui sont des doublons presque et mettre a jour les essaies
 * existant » ; 23:43: « le but est de réduire »): those checks asked the
 * mock server only, yet each loaded the app in its beforeEach. Here they
 * ask the same server over loopback, in milliseconds. Its health answer
 * and the /xtream proxy wrapper are checked by server.spec.ts (« reports
 * the configured port and preserves direct/PWA responses »).
 *
 * Default scenario (user1:pass1): 8 categories per content type, 40 items
 * per category, 3 seasons × 8 episodes per series item.
 */
const DEFAULT_USERNAME = 'user1';
const DEFAULT_PASSWORD = 'pass1';
const EPG_USERNAME = 'epg';
const EPG_PASSWORD = 'epg';

type RawEpgListing = {
    title: string;
    start: string;
    end: string;
    start_timestamp: string;
    stop_timestamp: string;
};

let running: RunningTestServer;

beforeAll(async () => {
    running = await startLoopbackServer(
        createXtreamMockApp({ host: '127.0.0.1', port: 0 })
    );
});

afterAll(async () => {
    await running.close();
});

beforeEach(() => {
    resetAll();
});

async function get(path: string): Promise<Response> {
    return fetch(`${running.origin}${path}`);
}

async function playerApi(
    query: string,
    username = DEFAULT_USERNAME,
    password = DEFAULT_PASSWORD
): Promise<Response> {
    return get(
        `/player_api.php?username=${username}&password=${password}${query}`
    );
}

function decodeXtreamText(value: string): string {
    return Buffer.from(value, 'base64').toString('utf-8');
}

function formatXtreamDateTime(timestampSeconds: number): string {
    return new Date(timestampSeconds * 1000)
        .toISOString()
        .replace('T', ' ')
        .replace('.000Z', '');
}

async function getEpgFixtureStream(): Promise<{
    category_id: string;
    name: string;
    stream_id: number;
}> {
    const categories = (await (
        await playerApi(
            '&action=get_live_categories',
            EPG_USERNAME,
            EPG_PASSWORD
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const epgCategory = categories.find(
        (category) => category.category_name === 'EPG Focus'
    );
    if (!epgCategory) {
        throw new Error('Expected the EPG fixture category to exist.');
    }
    const streams = (await (
        await playerApi(
            `&action=get_live_streams&category_id=${epgCategory.category_id}`,
            EPG_USERNAME,
            EPG_PASSWORD
        )
    ).json()) as Array<{
        category_id: string;
        name: string;
        stream_id: number;
    }>;
    const stream = streams.find((item) => item.name === 'Timezone News');
    if (!stream) {
        throw new Error('Expected the EPG fixture stream to exist.');
    }
    return stream;
}

describe('the Xtream mock player_api contract', () => {
    it('get_account_info — an active account returns its fields', async () => {
        const response = await playerApi('');
        expect(response.ok).toBe(true);
        const body = await response.json();

        expect(body.user_info.username).toBe(DEFAULT_USERNAME);
        expect(body.user_info.status).toBe('Active');
        expect(body.server_info.url).toBeDefined();
        expect(Array.isArray(body.user_info.allowed_output_formats)).toBe(true);
    });

    // OPTION-FORMAT-DU-FLUX-F5: no setting chooses a channel's format any more.
    it('an account behind « ts. » is the same one, giving its channels in .ts alone', async () => {
        const formats = async (path: string) => {
            const body = await (await get(path)).json();
            return (body.payload ?? body).user_info.allowed_output_formats;
        };
        const as = (user: string) =>
            `username=${user}&password=${EPG_PASSWORD}`;
        for (const path of ['/player_api.php?', '/xtream?url=none&']) {
            expect(await formats(path + as('ts.epg'))).toEqual(['ts']);
            expect(await formats(path + as('epg'))).toContain('m3u8');
        }
        const channels = async (user: string) =>
            (
                await playerApi('&action=get_live_streams', user, EPG_PASSWORD)
            ).json();
        expect(await channels('ts.epg')).toEqual(await channels('epg'));

        // Its streams are the account's own, under its own name.
        const refused = '/live-fallback/live-fallback/10002.ts';
        expect((await get(`/live/ts.${refused.slice(1)}`)).status).toBe(403);
        const { asked } = await (await get('/streams-asked')).json();
        expect(asked.at(-1)).toBe(`/live${refused}`);
    });

    // One date, two answers: the app believes the status, not the date.
    it.each([
        ['expired', 'Expired'],
        ['overdue', 'Active'],
    ])(
        'get_account_info — the %s account says %s with a 2020 exp_date',
        async (user, status) => {
            const response = await playerApi('', user, user);
            expect(response.ok).toBe(true);
            const body = await response.json();
            expect(body.user_info.status).toBe(status);
            expect(body.user_info.exp_date).toBe('1577836800');
        }
    );

    it('get_live_categories — returns the 8 categories of the default scenario', async () => {
        const response = await playerApi('&action=get_live_categories');
        expect(response.ok).toBe(true);
        const categories = await response.json();
        expect(Array.isArray(categories)).toBe(true);
        expect(categories.length).toBe(8);
        expect(categories[0]).toHaveProperty('category_id');
        expect(categories[0]).toHaveProperty('category_name');
    });

    it('get_live_streams — streams have their required fields', async () => {
        const response = await playerApi('&action=get_live_streams');
        expect(response.ok).toBe(true);
        const streams = await response.json();
        expect(Array.isArray(streams)).toBe(true);
        expect(streams.length).toBeGreaterThan(0);

        const first = streams[0];
        expect(first.stream_type).toBe('live');
        expect(first.stream_id).toBeGreaterThan(0);
        expect(first.epg_channel_id).toMatch(/channel-\d+\.mock/);
    });

    it('get_vod_streams — streams have a rating and a container_extension', async () => {
        const response = await playerApi('&action=get_vod_streams');
        expect(response.ok).toBe(true);
        const streams = await response.json();
        expect(Array.isArray(streams)).toBe(true);

        const first = streams[0];
        expect(first.stream_type).toBe('movie');
        expect(typeof first.rating).toBe('number');
        expect(['mkv', 'mp4', 'avi']).toContain(first.container_extension);
    });

    it('get_series — the series list has its structure', async () => {
        const response = await playerApi('&action=get_series');
        expect(response.ok).toBe(true);
        const series = await response.json();
        expect(Array.isArray(series)).toBe(true);
        expect(series.length).toBeGreaterThan(0);

        const first = series[0];
        expect(first.series_id).toBeGreaterThan(0);
        expect(typeof first.name).toBe('string');
        expect(typeof first.cover).toBe('string');
        expect(Array.isArray(first.backdrop_path)).toBe(true);
    });

    it('get_series_info — 3 seasons, 8 episodes keyed by season number', async () => {
        const series = await (await playerApi('&action=get_series')).json();
        const response = await playerApi(
            `&action=get_series_info&series_id=${series[0].series_id}`
        );
        expect(response.ok).toBe(true);
        const info = await response.json();

        expect(Array.isArray(info.seasons)).toBe(true);
        expect(info.seasons.length).toBe(3);
        expect(info.seasons[0].name).toBe('Season 1');
        expect(Array.isArray(info.episodes['1'])).toBe(true);
        expect(info.episodes['1'].length).toBe(8);
        expect(info.episodes['1'][0].episode_num).toBe(1);
    });

    it('get_vod_info — returns the full movie details', async () => {
        const streams = await (
            await playerApi('&action=get_vod_streams')
        ).json();
        const firstVodId = streams[0].stream_id;
        const response = await playerApi(
            `&action=get_vod_info&vod_id=${firstVodId}`
        );
        expect(response.ok).toBe(true);
        const details = await response.json();

        expect(details.info).toBeDefined();
        expect(details.movie_data).toBeDefined();
        expect(details.info.duration_secs).toBeGreaterThan(0);
        expect(details.movie_data.stream_id).toBe(firstVodId);
    });

    it('get_short_epg — returns base64-encoded listings', async () => {
        const streams = await (
            await playerApi('&action=get_live_streams')
        ).json();
        const response = await playerApi(
            `&action=get_short_epg&stream_id=${streams[0].stream_id}`
        );
        expect(response.ok).toBe(true);
        const body = await response.json();

        expect(Array.isArray(body.epg_listings)).toBe(true);
        expect(body.epg_listings.length).toBeGreaterThan(0);
        const listing = body.epg_listings[0];
        expect(decodeXtreamText(listing.title).length).toBeGreaterThan(0);
        expect(listing.start_timestamp).toBeDefined();
        expect(listing.stop_timestamp).toBeDefined();
    });

    it('the EPG fixture — short EPG starts at the current programme, respects limit, and exposes timestamp-vs-string mismatches', async () => {
        const stream = await getEpgFixtureStream();
        const response = await playerApi(
            `&action=get_short_epg&stream_id=${stream.stream_id}&limit=2`,
            EPG_USERNAME,
            EPG_PASSWORD
        );
        expect(response.ok).toBe(true);
        const body = (await response.json()) as {
            epg_listings: RawEpgListing[];
        };

        expect(body.epg_listings).toHaveLength(2);
        const [currentListing, nextListing] = body.epg_listings;
        expect(decodeXtreamText(currentListing.title)).toBe('Global Headlines');
        expect(decodeXtreamText(nextListing.title)).toBe('Market Wrap');

        const now = Math.floor(Date.now() / 1000);
        expect(
            Number.parseInt(currentListing.start_timestamp, 10)
        ).toBeLessThanOrEqual(now);
        expect(
            Number.parseInt(currentListing.stop_timestamp, 10)
        ).toBeGreaterThanOrEqual(now);
        expect(currentListing.start).not.toBe(
            formatXtreamDateTime(
                Number.parseInt(currentListing.start_timestamp, 10)
            )
        );
        expect(currentListing.end).not.toBe(
            formatXtreamDateTime(
                Number.parseInt(currentListing.stop_timestamp, 10)
            )
        );
    });

    it('the EPG fixture — full EPG and its legacy alias return the same ordered schedule, a programme across midnight', async () => {
        const stream = await getEpgFixtureStream();
        const fullResponse = await playerApi(
            `&action=get_simple_data_table&stream_id=${stream.stream_id}`,
            EPG_USERNAME,
            EPG_PASSWORD
        );
        const aliasResponse = await playerApi(
            `&action=get_simple_date_table&stream_id=${stream.stream_id}`,
            EPG_USERNAME,
            EPG_PASSWORD
        );
        expect(fullResponse.ok).toBe(true);
        expect(aliasResponse.ok).toBe(true);
        const fullBody = (await fullResponse.json()) as {
            epg_listings: RawEpgListing[];
        };
        const aliasBody = await aliasResponse.json();

        expect(aliasBody).toEqual(fullBody);
        expect(
            fullBody.epg_listings.map((listing) =>
                decodeXtreamText(listing.title)
            )
        ).toEqual([
            'Earlier Bulletin',
            'Global Headlines',
            'Market Wrap',
            'Overnight Update',
            'Late Edition',
            'After Midnight',
        ]);

        const boundaryListing = fullBody.epg_listings.find(
            (listing) => decodeXtreamText(listing.title) === 'Late Edition'
        );
        if (!boundaryListing) {
            throw new Error(
                'Expected the full EPG fixture to include Late Edition.'
            );
        }
        const boundaryStart = new Date(
            Number.parseInt(boundaryListing.start_timestamp, 10) * 1000
        );
        const boundaryStop = new Date(
            Number.parseInt(boundaryListing.stop_timestamp, 10) * 1000
        );
        expect(boundaryStart.getUTCDate()).not.toBe(boundaryStop.getUTCDate());
    });

    it('reset — the data regenerates identically after an HTTP reset', async () => {
        const before = await (
            await playerApi('&action=get_live_categories')
        ).json();
        const reset = await fetch(
            `${running.origin}/reset?username=${DEFAULT_USERNAME}&password=${DEFAULT_PASSWORD}`,
            { method: 'POST' }
        );
        expect(reset.ok).toBe(true);
        const after = await (
            await playerApi('&action=get_live_categories')
        ).json();

        expect(after).toEqual(before);
    });

    it('category filter — get_live_streams keeps only the asked category', async () => {
        const categories = await (
            await playerApi('&action=get_live_categories')
        ).json();
        const categoryId = categories[0].category_id;
        const streams = await (
            await playerApi(
                `&action=get_live_streams&category_id=${categoryId}`
            )
        ).json();

        expect(Array.isArray(streams)).toBe(true);
        expect(streams.length).toBeGreaterThan(0);
        for (const stream of streams) {
            expect(String(stream.category_id)).toBe(String(categoryId));
        }
    });

    it('the minimal scenario — 2 categories × 5 items', async () => {
        const categories = await (
            await playerApi('&action=get_live_categories', 'minimal', 'minimal')
        ).json();
        expect(categories.length).toBe(2);

        const streams = await (
            await playerApi('&action=get_live_streams', 'minimal', 'minimal')
        ).json();
        expect(streams.length).toBe(10);
    });
});
