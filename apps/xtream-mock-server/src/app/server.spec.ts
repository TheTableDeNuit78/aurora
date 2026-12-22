import { statSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import express from 'express';
import {
    getPortalData,
    getShortEpgListings,
    getVodDetails,
    getSeriesInfo,
    resetAll,
} from './data-store.js';
import {
    DROPPING_EPISODE_CUT_RATIO,
    DROPPING_EPISODE_REFUSE_MS,
    resetDroppingEpisodes,
    streamDroppingEpisode,
} from './dropping-episode.js';
import { LONG_PROGRAMME_TITLE } from './scenarios.js';
import {
    createXtreamMockApp,
    parseXtreamMockServerEnvironment,
} from './server.js';
import {
    type SlowSeriesDownloadOptions,
    streamSlowSeriesDownload,
} from './slow-series-download.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => {
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    const fixedText = 'Fixture value';
    return {
        faker: {
            seed: jest.fn(),
            company: {
                catchPhrase: () => fixedText,
                name: () => fixedText,
            },
            date: {
                past: () => fixedDate,
                recent: () => fixedDate,
            },
            location: { country: () => fixedText },
            lorem: {
                paragraph: () => fixedText,
                sentence: () => fixedText,
                words: () => fixedText,
            },
            music: {
                genre: () => fixedText,
                songName: () => fixedText,
            },
            number: {
                int: ({ min = 0 }: { min?: number }) => min,
            },
            person: { fullName: () => fixedText },
        },
    };
});

jest.setTimeout(60_000);

const DROPPING_EPISODE_URL = '/series/streamdrop/streamdrop/80000.mkv';
const droppingFixtureSize = statSync(
    join(process.cwd(), 'apps/xtream-mock-server/src/fixtures/episode.mkv')
).size;
const droppingCut = Math.floor(
    droppingFixtureSize * DROPPING_EPISODE_CUT_RATIO
);

/** Bytes received before the body ended, and whether it ended cleanly. */
async function readDroppingBody(
    response: Response
): Promise<{ bytes: number; complete: boolean }> {
    const reader = response.body?.getReader();
    let bytes = 0;
    try {
        for (;;) {
            const chunk = await reader?.read();
            if (!chunk || chunk.done) {
                return { bytes, complete: true };
            }
            bytes += chunk.value.length;
        }
    } catch {
        return { bytes, complete: false };
    }
}

describe('Xtream mock server factory', () => {
    afterEach(() => {
        resetAll();
        resetDroppingEpisodes();
        jest.restoreAllMocks();
    });

    // Real panels date series in epoch seconds; the generators write
    // YYYY-MM-DD, which the app cannot date. `nouveautes` sends seconds so
    // its series reach the home page's new series row (Aurora, C48 A).
    it('dates the nouveautes series in epoch seconds, and only those', () => {
        const dated = getPortalData('nouveautes', 'nouveautes').seriesItems;
        expect(dated).toHaveLength(24);
        expect(
            dated.every((series) => series.last_modified === '1577836800')
        ).toBe(true);
        expect(
            getPortalData('minimal', 'minimal').seriesItems[0].last_modified
        ).toBe('2020-01-01');
    });

    // « Sans doublons » (Aurora, C61 2 B): `doublons` lists its first three
    // films again as « FHD VOSTFR » copies under their own ids, and only it.
    it('repeats the first three doublons films as FHD VOSTFR copies, and only those', () => {
        const films = getPortalData('doublons', 'doublons').vodStreams;
        expect(films).toHaveLength(9);
        const copies = films.slice(6);
        expect(copies.map((film) => film.name)).toEqual(
            films.slice(0, 3).map((film) => `${film.name} FHD VOSTFR`)
        );
        expect(new Set(films.map((film) => film.stream_id)).size).toBe(9);
        expect(
            copies.every((film) => film.category_id === films[0].category_id)
        ).toBe(true);
        expect(getPortalData('langues', 'langues').vodStreams).toHaveLength(6);
    });

    // Tags written small (Aurora, D1): `casse` closes its first three films
    // with " vostfr", " 4k hdr" and " hd multi", the fourth untouched, and
    // only it.
    it('closes the first three casse films with tags written small, and only those', () => {
        const films = getPortalData('casse', 'casse').vodStreams;
        expect(films).toHaveLength(4);
        expect(films.slice(0, 3).map((film) => film.name.slice(-9))).toEqual([
            expect.stringMatching(/ vostfr$/),
            expect.stringMatching(/ 4k hdr$/),
            expect.stringMatching(/ hd multi$/),
        ]);
        expect(films[3].name).not.toMatch(/ (vostfr|4k hdr|hd multi)$/);
        expect(
            getPortalData('doublons', 'doublons').vodStreams.some((film) =>
                / (vostfr|4k hdr|hd multi)$/.test(film.name)
            )
        ).toBe(false);
    });

    // A title's closing country (Aurora, D798): `pays` names its first
    // films and series after two titles a country tells apart, then one
    // alone of its name; their details repeat the name; and only it.
    it('names the first pays titles after a country, their details alike, and only those', () => {
        const portal = getPortalData('pays', 'pays');
        const films = portal.vodStreams;
        const series = portal.seriesItems;
        expect(films).toHaveLength(6);
        expect(films.slice(0, 3).map((film) => film.name)).toEqual([
            'FR - Love Island (US) (2019)',
            'FR - Love Island (GB) (2019)',
            'FR - Wild Cards (CA) (2024)',
        ]);
        expect(series.slice(0, 3).map((item) => item.name)).toEqual([
            'FR - Shameless (US)',
            'FR - Shameless',
            'FR - Ghosts (GB)',
        ]);
        const closing = /\((US|GB|CA)\)/;
        expect(films.slice(3).some((film) => closing.test(film.name))).toBe(
            false
        );
        expect(series.slice(3).some((item) => closing.test(item.name))).toBe(
            false
        );
        const details = getVodDetails('pays', 'pays', films[1].stream_id) as {
            info?: { name?: string };
            movie_data?: { name?: string };
        } | null;
        expect(details?.info?.name).toBe('FR - Love Island (GB) (2019)');
        expect(details?.movie_data?.name).toBe('FR - Love Island (GB) (2019)');
        const info = getSeriesInfo('pays', 'pays', series[0].series_id) as {
            info?: { name?: string };
        } | null;
        expect(info?.info?.name).toBe('FR - Shameless (US)');
        expect(
            getPortalData('casse', 'casse').vodStreams.some((film) =>
                closing.test(film.name)
            )
        ).toBe(false);
    });

    // D798 and D820 on Direct: the first pays channels close with a country
    // or Quebec; the others, and the casse ones, are as generated.
    it('names the first pays channels after a country or Quebec, and only those', () => {
        const channels = getPortalData('pays', 'pays').liveStreams;
        expect(channels).toHaveLength(6);
        expect(channels.slice(0, 5).map((channel) => channel.name)).toEqual([
            'FR - TF1 (FR)',
            'FR - TF1 (BE)',
            'FR - Gulli (FR)',
            'FR - TVA QC',
            'CAFR | Noovo (QC)',
        ]);
        const closing = /\((FR|BE|QC)\)|\sQC$/;
        expect(closing.test(channels[5].name)).toBe(false);
        expect(
            getPortalData('casse', 'casse').liveStreams.some((channel) =>
                closing.test(channel.name)
            )
        ).toBe(false);
    });

    // Idea 7: `cadres` frames its channel names as Hugo's provider does — a
    // section title at the head of each block, with no guide nor archive.
    it('frames the cadres channels, a section title at the head of each block', () => {
        const channels = getPortalData('cadres', 'cadres').liveStreams;
        expect(
            channels.map((channel) => [channel.name, channel.epg_channel_id])
        ).toEqual([
            ['##### GENERAL #####', ''],
            ['FR - TF1 FHD ◉', 'frames-1'],
            ['FR - FRANCE 2', 'frames-2'],
            ['FR| DISNEY+ 5 - ', 'frames-3'],
            ['##### SPORT #####', ''],
            ['##### LIVE EVENT #####', 'frames-5'],
            ['CAFR - LCN HD ◉', 'frames-6'],
            ['CAFR - LCN HD', 'frames-7'],
        ]);
        expect(channels[0].tv_archive).toBe(0);
        expect(channels[4].tv_archive).toBe(0);
        const categories = channels.map((channel) => channel.category_id);
        expect(new Set(categories.slice(0, 4)).size).toBe(1);
        expect(new Set(categories.slice(4)).size).toBe(1);
        expect(categories[4]).not.toBe(categories[0]);
    });

    // Idée 22, C106 A: `nouveau` dates every title these last hours, where
    // the generators draw up to years back — each card wears « NOUVEAU ».
    it('dates the nouveau films and series these last hours, newest first', () => {
        const now = Math.floor(Date.now() / 1000);
        const { vodStreams, seriesItems } = getPortalData('nouveau', 'nouveau');
        const ago = (seconds: readonly string[]) =>
            seconds.map((value) => Math.round((now - Number(value)) / 3600));
        expect(ago(vodStreams.map((film) => film.added))).toEqual([
            1, 2, 3, 4, 5, 6,
        ]);
        expect(ago(seriesItems.map((series) => series.last_modified))).toEqual([
            1, 2, 3, 4, 5, 6,
        ]);
        // The other accounts keep the generators' dates.
        expect(
            ago(getPortalData('casse', 'casse').vodStreams.map((f) => f.added))
        ).not.toEqual([1, 2, 3, 4]);
    });

    // Idea 3: `jumelles` sends three « FR - FRANCE 2 » and two « FR - TF1 »
    // over two categories; the first channel's own stream is down, its
    // twins' loop a real clip; and only it.
    it('sends the jumelles channels twice under one name, the first one down', async () => {
        const channels = getPortalData('jumelles', 'jumelles').liveStreams;
        expect(channels.map((channel) => channel.name)).toEqual([
            'FR - FRANCE 2',
            'FR - TF1',
            'FR - FRANCE 2',
            'FR - CANAL+ HD',
            'FR - FRANCE 2',
            'FR - CANAL+ 4K',
            'FR - M6',
            'FR - TF1',
        ]);
        expect(channels.map((channel) => channel.stream_id)).toEqual([
            10000, 10001, 10002, 10003, 10004, 10005, 10006, 10007,
        ]);
        const categories = channels.map((channel) => channel.category_id);
        expect(new Set(categories.slice(0, 4)).size).toBe(1);
        expect(new Set(categories.slice(4)).size).toBe(1);
        expect(categories[4]).not.toBe(categories[0]);
        expect(getPortalData('pays', 'pays').liveStreams[0].name).toBe(
            'FR - TF1 (FR)'
        );

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (account: string, id: number, ext = 'ts') =>
            fetch(`${running.origin}/live/${account}/${account}/${id}.${ext}`);
        try {
            expect((await live('jumelles', 10000)).status).toBe(404);
            expect((await live('jumelles', 10000, 'm3u8')).status).toBe(404);
            for (const answer of [
                await live('jumelles', 10002),
                await live('enregistre', 10000),
            ]) {
                expect(answer.status).toBe(200);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
        } finally {
            await running.close();
        }
    });

    // C235 b, C236 a: `versions` names one channel's versions as Hugo's
    // provider does; France 2 FHD and Boomerang CH answer without a byte,
    // their versions loop a real clip; and only them.
    it('sends the versions channels, the silent ones without a byte', async () => {
        const channels = getPortalData('versions', 'versions').liveStreams;
        expect(channels.map((channel) => channel.name)).toEqual([
            'FR - FRANCE 2 FHD ◉',
            'CH - BOOMERANG HD',
            'FR - TF1 HD',
            'FR - FRANCE 2 HD',
            'BE - BOOMERANG HD',
            'FR - M6 HD',
        ]);
        expect(channels.map((channel) => channel.epg_channel_id)).toEqual([
            'France2.fr',
            'Boomerang.ch',
            'TF1.fr',
            'France2.fr',
            'Boomerang.be',
            'M6.fr',
        ]);
        expect(channels.map((channel) => channel.stream_id)).toEqual([
            10000, 10001, 10002, 10003, 10004, 10005,
        ]);

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (account: string, id: number, ext = 'ts') =>
            fetch(`${running.origin}/live/${account}/${account}/${id}.${ext}`);
        try {
            for (const id of [10000, 10001]) {
                const silent = await live('versions', id);
                expect(silent.status).toBe(200);
                expect((await silent.arrayBuffer()).byteLength).toBe(0);
            }
            for (const id of [10003, 10004]) {
                const answer = await live('versions', id);
                expect(answer.status).toBe(200);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
            // Another account's second channel is no silent version.
            const other = await live('jumelles', 10001);
            expect(other.status).toBe(200);
            await other.body?.cancel();
        } finally {
            await running.close();
        }
    });

    // "Show French content only" (Aurora, Hugo, 17 Nov 2026): `langues`
    // tags one title in three French, the others German, and only it.
    it('tags the langues titles FR or DE, and only those', () => {
        const portal = getPortalData('langues', 'langues');
        const heads = (items: { name: string }[]) =>
            items.map((item) => item.name.slice(0, 5));
        const expected = ['FR - ', 'DE - ', 'DE - ', 'FR - ', 'DE - ', 'DE - '];
        expect(heads(portal.vodStreams)).toEqual(expected);
        expect(heads(portal.seriesItems)).toEqual(expected);
        expect(
            portal.seriesItems.every(
                (series) => series.last_modified === '1577836800'
            )
        ).toBe(true);
        const german = getSeriesInfo(
            'langues',
            'langues',
            portal.seriesItems[1].series_id
        );
        expect(german?.info.name).toMatch(/^DE - /);
        expect(
            getPortalData('minimal', 'minimal').vodStreams[0].name
        ).not.toMatch(/^(FR|DE) - /);
    });

    // The old column's groups (Aurora, C69 A, Hugo 18 Nov 2026 at 14:00):
    // `prefixes` names its categories as providers do, three prefixes
    // shared, two alone, two without any, for films, series and channels —
    // none of another language, so "French only" hides none.
    it('names the prefixes categories with shared prefixes, and only those', () => {
        const portal = getPortalData('prefixes', 'prefixes');
        const names = (categories: { category_name: string }[]) =>
            categories.map((category) => category.category_name);
        for (const categories of [
            portal.vodCategories,
            portal.seriesCategories,
            portal.liveCategories,
        ]) {
            expect(categories).toHaveLength(16);
            expect(
                names(categories).filter((name) => name.startsWith('FR - '))
            ).toHaveLength(5);
            expect(
                names(categories).filter((name) => name.startsWith('VOD | '))
            ).toHaveLength(4);
            expect(
                names(categories).filter((name) => name.startsWith('|4K| '))
            ).toHaveLength(3);
            expect(names(categories)).toContain('Nouveautés');
            expect(new Set(names(categories)).size).toBe(16);
        }
        expect(portal.vodStreams.length).toBe(32);
        expect(
            names(getPortalData('minimal', 'minimal').vodCategories).some(
                (name) => /^(FR - |VOD \| |\|4K\| )/.test(name)
            )
        ).toBe(false);
    });

    // The category-scroll account (category-management.e2e.ts) keeps its 800
    // channel categories, one in four "Visible", their numbers permuted.
    it('names the category-scroll channel categories, one in four Visible', () => {
        const portal = getPortalData('category-scroll', 'category-scroll');
        const names = portal.liveCategories.map(
            (category) => category.category_name
        );
        expect(names).toHaveLength(800);
        expect(names.slice(0, 7)).toEqual([
            'Visible 000',
            'Hidden 137',
            'Hidden 274',
            'Hidden 411',
            'Visible 548',
            'Hidden 685',
            'Hidden 022',
        ]);
        expect(
            names.filter((name) => name.startsWith('Visible '))
        ).toHaveLength(200);
        expect(new Set(names).size).toBe(800);
        expect(portal.vodCategories).toHaveLength(0);
    });

    it('scoped HTTP reset preserves another active account and every detail cache', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const accounts = [
            ['minimal', 'minimal'],
            ['minimal', 'minimal:other'],
        ];
        const snapshots = accounts.map(([username, password]) => {
            const portal = getPortalData(username, password);
            const vodId = portal.vodStreams[0].stream_id;
            const seriesId = portal.seriesItems[0].series_id;
            return {
                portal,
                vodId,
                seriesId,
                vod: getVodDetails(username, password, vodId),
                series: getSeriesInfo(username, password, seriesId),
            };
        });
        try {
            // Both accounts are already active. Reset A while B continues its journey.
            const [reset, read] = await Promise.all([
                fetch(
                    `${running.origin}/reset?username=minimal&password=minimal`,
                    { method: 'POST' }
                ),
                fetch(
                    `${running.origin}/player_api.php?username=minimal&password=minimal%3Aother&action=get_vod_streams`
                ),
            ]);
            expect(reset.status).toBe(200);
            expect(read.status).toBe(200);
            const [a, b] = snapshots;
            expect(
                getPortalData(...(accounts[1] as [string, string])) === b.portal
            ).toBe(true);
            expect(
                getVodDetails(...(accounts[1] as [string, string]), b.vodId) ===
                    b.vod
            ).toBe(true);
            expect(
                getSeriesInfo(
                    ...(accounts[1] as [string, string]),
                    b.seriesId
                ) === b.series
            ).toBe(true);
            expect(
                getPortalData(...(accounts[0] as [string, string])) === a.portal
            ).toBe(false);
            expect(
                getVodDetails(...(accounts[0] as [string, string]), a.vodId) ===
                    a.vod
            ).toBe(false);
            expect(
                getSeriesInfo(
                    ...(accounts[0] as [string, string]),
                    a.seriesId
                ) === a.series
            ).toBe(false);
        } finally {
            await running.close();
        }
    });

    it('rejects incomplete, empty and repeated reset credentials without clearing state', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const portal = getPortalData('minimal', 'minimal');
        try {
            for (const query of [
                'username=minimal',
                'password=minimal',
                'username=&password=minimal',
                'username=minimal&password=',
                'username=minimal&username=other&password=minimal',
            ]) {
                expect(
                    (
                        await fetch(`${running.origin}/reset?${query}`, {
                            method: 'POST',
                        })
                    ).status
                ).toBe(400);
                expect(getPortalData('minimal', 'minimal') === portal).toBe(
                    true
                );
            }
            expect(
                (await fetch(`${running.origin}/reset`, { method: 'POST' }))
                    .status
            ).toBe(200);
            expect(getPortalData('minimal', 'minimal') === portal).toBe(false);
        } finally {
            await running.close();
        }
    });

    it('keeps delimiter-bearing credential tuples distinct', () => {
        const a = getPortalData('synthetic:account', 'secret');
        const b = getPortalData('synthetic', 'account:secret');
        expect(a === b).toBe(false);
        const id = a.vodStreams[0].stream_id;
        expect(getVodDetails('synthetic:account', 'secret', id)).not.toBe(
            getVodDetails('synthetic', 'account:secret', id)
        );
    });

    it('scoped reset rearms only the owning account stream and preserves concurrent refusals', async () => {
        const app = createXtreamMockApp({ host: '127.0.0.1', port: 0 });
        // Exercise identical episode IDs for different credential tuples.
        app.get('/probe/:username/:password/:streamId', streamDroppingEpisode);
        const running = await startLoopbackServer(app);
        const a = `${running.origin}/probe/synthetic/one/80000.mkv`;
        const b = `${running.origin}/probe/synthetic/two/80000.mkv`;
        jest.spyOn(Date, 'now').mockReturnValue(123_000);
        try {
            const cuts = await Promise.all(
                [a, b].map(async (url) => readDroppingBody(await fetch(url)))
            );
            expect(cuts.map((cut) => cut.complete)).toEqual([false, false]);
            const [reset, retry] = await Promise.all([
                fetch(
                    `${running.origin}/reset?username=synthetic&password=one`,
                    { method: 'POST' }
                ),
                fetch(b, { headers: { range: `bytes=${droppingCut}-` } }),
            ]);
            expect(reset.status).toBe(200);
            expect(retry.status).toBe(403);
            expect((await fetch(b)).status).toBe(403);
            expect((await readDroppingBody(await fetch(a))).complete).toBe(
                false
            );
        } finally {
            await running.close();
        }
    });

    it('serves the synthetic manifest-success/segment-failure and TS alternatives locally', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const base = `${running.origin}/live/live-fallback/live-fallback`;
        try {
            const manifest = await fetch(`${base}/10000.m3u8`);
            expect(manifest.status).toBe(200);
            expect(await manifest.text()).toContain('denied-segment.ts');
            expect((await fetch(`${base}/denied-segment.ts`)).status).toBe(403);
            expect((await fetch(`${base}/10001.m3u8`)).status).toBe(403);
            expect((await fetch(`${base}/10002.ts`)).status).toBe(403);
            const ts = await fetch(`${base}/10000.ts`, {
                headers: { 'User-Agent': 'synthetic' },
            });
            expect(ts.headers.get('x-fixture-user-agent')).toBe('synthetic');
            // A playable `.ts` is a live that never ends, as a provider's
            // (H26-5-1b): its first packets, then hang up.
            const reader = (ts.body as ReadableStream<Uint8Array>).getReader();
            let bytes = new Uint8Array(0);
            while (bytes.length <= 188) {
                const { value, done } = await reader.read();
                if (done || !value) break;
                bytes = new Uint8Array(Buffer.concat([bytes, value]));
            }
            await reader.cancel();
            expect(bytes.length).toBeGreaterThan(188);
            expect(bytes[0]).toBe(0x47);
            expect(bytes[188]).toBe(0x47);
        } finally {
            await running.close();
        }
    });

    it('serves the long-title EPG scenario beside the unchanged epg one', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const titles = async (user: string) => {
            const response = await fetch(
                `${running.origin}/player_api.php?username=${user}&password=${user}&action=get_simple_data_table&stream_id=10000`
            );
            const body = (await response.json()) as {
                epg_listings: { title: string }[];
            };
            return body.epg_listings.map((listing) =>
                Buffer.from(listing.title, 'base64').toString('utf8')
            );
        };
        try {
            expect(LONG_PROGRAMME_TITLE).toHaveLength(120);
            expect(await titles('epglong')).toEqual([
                LONG_PROGRAMME_TITLE,
                'Global Headlines',
                'Market Wrap',
                'Overnight Update',
                'Late Edition',
                'After Midnight',
            ]);
            expect((await titles('epg'))[0]).toBe('Earlier Bulletin');
        } finally {
            await running.close();
        }
    });

    it('keeps the current EPG programme across a nearby quarter-hour boundary', () => {
        const start = Date.parse('2026-11-07T18:14:58Z');
        const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
        const currentTitle = () =>
            Buffer.from(
                getShortEpgListings('epg', 'epg', 10_000, 1)[0].title,
                'base64'
            ).toString('utf8');
        expect(currentTitle()).toBe('Global Headlines');
        clock.mockReturnValue(start + 10_000);
        expect(currentTitle()).toBe('Global Headlines');
    });

    it('keeps performance controls absent unless explicitly enabled', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const response = await fetch(`${running.origin}/__control/state`);
            expect(response.status).toBe(404);
        } finally {
            await running.close();
        }
    });

    it('reports the configured port and preserves direct/PWA responses', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const health = await fetch(`${running.origin}/health`).then((r) =>
                r.json()
            );
            const direct = await fetch(
                `${running.origin}/player_api.php?username=performance&password=performance&action=get_live_categories`
            );
            const directBody = await direct.json();
            const proxy = await fetch(
                `${running.origin}/xtream?url=http%3A%2F%2Fignored.invalid&username=performance&password=performance&action=get_live_categories`
            );
            const proxyBody = await proxy.json();

            expect(health).toEqual({
                status: 'ok',
                server: 'xtream-mock-server',
                port: 0,
            });
            expect(direct.status).toBe(200);
            expect(directBody).toHaveLength(60);
            expect(proxy.status).toBe(200);
            expect(proxyBody).toEqual({
                payload: directBody,
                action: 'get_live_categories',
            });
        } finally {
            await running.close();
        }
    });

    it('preserves the basic M3U fixture and ordinary stream redirects', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const playlist = await fetch(`${running.origin}/playlist.m3u`);
            const stream = await fetch(
                `${running.origin}/live/user1/pass1/10000.m3u8`,
                { redirect: 'manual' }
            );

            expect(playlist.status).toBe(200);
            expect(playlist.headers.get('content-type')).toContain(
                'audio/x-mpegurl'
            );
            expect(await playlist.text()).toContain('#EXTM3U');
            expect(stream.status).toBe(302);
            expect(stream.headers.get('location')).toBe(
                'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
            );
        } finally {
            await running.close();
        }
    });

    it('serves an XMLTV guide for the marketing live channels at /demo/guide.xml', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const response = await fetch(`${running.origin}/demo/guide.xml`);
            const xml = await response.text();

            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('xml');
            expect(xml).toContain('<tv ');
            expect(xml).toContain('<display-name>Aurora News</display-name>');
            expect(xml).toContain('channel="aurora-news.fictional"');
            expect(xml).toContain(
                `${running.origin}/assets/marketing/logo/aurora-news.svg`
            );
            expect(xml).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/);
        } finally {
            await running.close();
        }
    });

    it('serves the marketing catalog twice so the second credential pair is an alternative source', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const titlesOf = async (username: string) => {
                const response = await fetch(
                    `${running.origin}/player_api.php?username=${username}&password=${username}&action=get_vod_streams`
                );
                const items = (await response.json()) as Array<{
                    name: string;
                    stream_id: number;
                }>;
                return items.map((item) => `${item.stream_id}:${item.name}`);
            };

            const primary = await titlesOf('marketing');
            const secondary = await titlesOf('marketing2');

            expect(primary.length).toBeGreaterThan(0);
            expect(secondary).toEqual(primary);
        } finally {
            await running.close();
        }
    });

    it('serves marketing movies and episodes from local bytes so download screenshots stay hermetic', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const movie = await fetch(
                `${running.origin}/movie/marketing/marketing/62000.mp4`,
                { redirect: 'manual' }
            );
            const episode = await fetch(
                `${running.origin}/series/marketing/marketing/80000.mkv`,
                { redirect: 'manual' }
            );
            const live = await fetch(
                `${running.origin}/live/marketing/marketing/10001.m3u8`,
                { redirect: 'manual' }
            );
            const ordinaryMovie = await fetch(
                `${running.origin}/movie/user1/pass1/62000.mp4`,
                { redirect: 'manual' }
            );

            for (const local of [movie, episode, live]) {
                expect(local.status).toBe(200);
                expect(local.headers.get('content-type')).toContain(
                    'video/mp4'
                );
                expect(
                    Number(local.headers.get('content-length'))
                ).toBeGreaterThan(1024 * 1024);
                await local.body?.cancel();
            }
            // Movies must finish quickly while episodes stay slow enough to
            // keep a progress row in frame.
            expect(Number(movie.headers.get('content-length'))).toBeGreaterThan(
                Number(episode.headers.get('content-length'))
            );

            expect(ordinaryMovie.status).toBe(302);
        } finally {
            await running.close();
        }
    });

    it('answers every muted scenario movie 200 without a byte, and only those (C72 A)', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const muted = await fetch(
                `${running.origin}/movie/muted/muted/50000.mkv`,
                { redirect: 'manual', headers: { Range: 'bytes=0-4095' } }
            );
            const ordinary = await fetch(
                `${running.origin}/movie/user1/pass1/50000.mkv`,
                { redirect: 'manual' }
            );

            expect(muted.status).toBe(200);
            expect(muted.headers.get('content-length')).toBe('0');
            expect((await muted.arrayBuffer()).byteLength).toBe(0);
            expect(ordinary.status).toBe(302);
            expect(ordinary.headers.get('location')).toBe(
                'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
            );
        } finally {
            await running.close();
        }
    });

    it('answers every muted scenario episode and channel 200 without a byte, and only those (C103 A)', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            for (const path of [
                '/series/muted/muted/90000.mkv',
                '/live/muted/muted/1000.ts',
                '/live/muted/muted/1000.m3u8',
            ]) {
                const muted = await fetch(`${running.origin}${path}`, {
                    redirect: 'manual',
                    headers: { Range: 'bytes=0-4095' },
                });
                expect({ path, status: muted.status }).toEqual({
                    path,
                    status: 200,
                });
                expect(muted.headers.get('content-length')).toBe('0');
                expect((await muted.arrayBuffer()).byteLength).toBe(0);
            }
            for (const path of [
                '/series/user1/pass1/90000.mkv',
                '/live/user1/pass1/1000.ts',
            ]) {
                const ordinary = await fetch(`${running.origin}${path}`, {
                    redirect: 'manual',
                });
                expect({ path, status: ordinary.status }).toEqual({
                    path,
                    status: 302,
                });
            }
        } finally {
            await running.close();
        }
    });

    it('loops a real MPEG-TS clip on the enregistre live .ts, and only there', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const live = await fetch(
                `${running.origin}/live/enregistre/enregistre/10001.ts`
            );
            expect(live.status).toBe(200);
            expect(live.headers.get('content-type')).toContain('video/mp2t');
            const reader = live.body?.getReader();
            const first = await reader?.read();
            expect(first?.value?.[0]).toBe(0x47);
            await reader?.cancel();

            for (const path of [
                '/live/enregistre/enregistre/10001.m3u8',
                '/live/user1/pass1/10001.ts',
            ]) {
                const other = await fetch(`${running.origin}${path}`, {
                    redirect: 'manual',
                });
                expect(other.status).toBe(302);
            }
        } finally {
            await running.close();
        }
    });

    // Idea 17, « Revoir depuis le début »: `debut` is the EPG fixture played
    // without the network — its live .ts loops a real clip, and replaying
    // the programme on air asks the timeshift for the local one.
    it('serves debut the timezone EPG, a looping live .ts and the local timeshift clip', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const epg = await fetch(
                `${running.origin}/player_api.php?username=debut&password=debut&action=get_short_epg&stream_id=10000`
            ).then((response) => response.json());
            const titles = epg.epg_listings.map((listing: { title: string }) =>
                Buffer.from(listing.title, 'base64').toString('utf8')
            );
            expect(titles).toContain('Global Headlines');

            const live = await fetch(
                `${running.origin}/live/debut/debut/10000.ts`
            );
            expect(live.status).toBe(200);
            expect(live.headers.get('content-type')).toContain('video/mp2t');
            const reader = live.body?.getReader();
            expect((await reader?.read())?.value?.[0]).toBe(0x47);
            await reader?.cancel();

            const replay = await fetch(
                `${running.origin}/timeshift/debut/debut/30/2026-11-22:18-45/10000.ts`,
                { redirect: 'manual' }
            );
            expect(replay.status).toBe(200);
            expect(replay.headers.get('content-type')).toContain('video/mp2t');
            expect(new Uint8Array(await replay.arrayBuffer())[0]).toBe(0x47);
        } finally {
            await running.close();
        }
    });

    it('logs occupe in, lists its catalog, then answers every stream 512 (idea 11)', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const api = (action: string) =>
            fetch(
                `${running.origin}/player_api.php?username=occupe&password=occupe&action=${action}`
            ).then((response) => response.json());
        try {
            const login = await fetch(
                `${running.origin}/player_api.php?username=occupe&password=occupe`
            ).then((response) => response.json());
            expect(login.user_info.auth).toBe(1);
            const [live] = await api('get_live_streams');
            const [movie] = await api('get_vod_streams');
            expect(live?.stream_id).toBeDefined();
            expect(movie?.stream_id).toBeDefined();

            const busy = [
                `/live/occupe/occupe/${live.stream_id}.ts`,
                `/live/occupe/occupe/${live.stream_id}.m3u8`,
                `/movie/occupe/occupe/${movie.stream_id}.mp4`,
                `/series/occupe/occupe/${live.stream_id}.mkv`,
                `/timeshift/occupe/occupe/30/2026-11-22:18-45/${live.stream_id}.ts`,
            ];
            for (const path of busy) {
                const response = await fetch(`${running.origin}${path}`, {
                    redirect: 'manual',
                });
                expect([path, response.status]).toEqual([path, 512]);
                await response.arrayBuffer();
            }

            const other = await fetch(
                `${running.origin}/live/debut/debut/10000.ts`
            );
            expect(other.status).toBe(200);
            await other.body?.cancel();
        } finally {
            await running.close();
        }
    });

    it('serves the download queue series fixture locally without changing ordinary series redirects', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const localSeries = await fetch(
                `${running.origin}/series/downloadqueue/downloadqueue/80000.mkv`,
                { redirect: 'manual' }
            );
            const ordinarySeries = await fetch(
                `${running.origin}/series/user1/pass1/80000.mkv`,
                { redirect: 'manual' }
            );

            expect(localSeries.status).toBe(200);
            expect(localSeries.headers.get('content-type')).toContain(
                'video/mp4'
            );
            expect(
                Number(localSeries.headers.get('content-length'))
            ).toBeGreaterThan(1024 * 1024);
            await localSeries.body?.cancel();

            expect(ordinarySeries.status).toBe(302);
            expect(ordinarySeries.headers.get('location')).toBe(
                'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
            );
        } finally {
            await running.close();
        }
    });

    it('drops stream-drop episodes a third of the way in, refuses the retry, then serves ranges again', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const first = await fetch(
                `${running.origin}${DROPPING_EPISODE_URL}`,
                {
                    headers: { range: 'bytes=0-' },
                }
            );
            expect(first.status).toBe(206);
            expect(Number(first.headers.get('content-length'))).toBe(
                droppingFixtureSize
            );
            expect(await readDroppingBody(first)).toEqual({
                bytes: droppingCut,
                complete: false,
            });

            // ffmpeg's own reconnect right after the drop.
            const retry = await fetch(
                `${running.origin}${DROPPING_EPISODE_URL}`,
                {
                    headers: { range: `bytes=${droppingCut}-` },
                }
            );
            expect(retry.status).toBe(403);
            await retry.body?.cancel();

            const later = Date.now() + DROPPING_EPISODE_REFUSE_MS + 1;
            jest.spyOn(Date, 'now').mockReturnValue(later);
            const resumed = await fetch(
                `${running.origin}${DROPPING_EPISODE_URL}`,
                {
                    headers: { range: `bytes=${droppingCut}-` },
                }
            );
            expect(resumed.status).toBe(206);
            expect(resumed.headers.get('content-range')).toBe(
                `bytes ${droppingCut}-${droppingFixtureSize - 1}/${droppingFixtureSize}`
            );
            expect(await readDroppingBody(resumed)).toEqual({
                bytes: droppingFixtureSize - droppingCut,
                complete: true,
            });

            // A reset arms the drop again for the next test.
            expect(
                (await fetch(`${running.origin}/reset`, { method: 'POST' }))
                    .status
            ).toBe(200);
            const afterReset = await fetch(
                `${running.origin}${DROPPING_EPISODE_URL}`
            );
            expect(afterReset.status).toBe(200);
            expect(await readDroppingBody(afterReset)).toEqual({
                bytes: droppingCut,
                complete: false,
            });
        } finally {
            await running.close();
        }
    });

    it('never answers the silent scenario detail actions while the rest of the portal works', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const categories = await fetch(
                `${running.origin}/player_api.php?username=silent&password=silent&action=get_vod_categories`
            );
            expect(categories.status).toBe(200);
            expect(await categories.json()).toHaveLength(2);

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 300);
            await expect(
                fetch(
                    `${running.origin}/player_api.php?username=silent&password=silent&action=get_vod_info&vod_id=1`,
                    { signal: controller.signal }
                )
            ).rejects.toMatchObject({ name: 'AbortError' });
            clearTimeout(timer);
        } finally {
            await running.close();
        }
    });

    it('keeps a non-EPG timezone stream empty across repeated short-EPG requests', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const requestUrl = `${running.origin}/player_api.php?username=epg&password=epg&action=get_short_epg&stream_id=10001`;
        try {
            const firstResponse = await fetch(requestUrl).then((response) =>
                response.json()
            );
            const secondResponse = await fetch(requestUrl).then((response) =>
                response.json()
            );

            expect(firstResponse.epg_listings).toHaveLength(0);
            expect(secondResponse.epg_listings).toHaveLength(0);
        } finally {
            await running.close();
        }
    });

    it('rejects non-loopback performance binds before opening a listener', () => {
        expect(() =>
            createXtreamMockApp({
                control: { enabled: true, token: 'test-token' },
                host: '0.0.0.0',
                port: 0,
            })
        ).toThrow(/loopback/i);
    });

    it('makes local-only performance media routes terminal without outbound requests', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({
                control: { enabled: true, token: 'test-token' },
                host: '127.0.0.1',
                port: 0,
            })
        );
        try {
            const httpModule =
                jest.requireActual<typeof import('node:http')>('node:http');
            const httpsModule =
                jest.requireActual<typeof import('node:https')>('node:https');
            const httpRequest = jest.spyOn(httpModule, 'request');
            const httpsRequest = jest.spyOn(httpsModule, 'request');
            const globalFetch = jest.spyOn(globalThis, 'fetch');
            const mediaResponses = await Promise.all(
                [
                    '/playlist.m3u',
                    '/live/performance/performance/1000000.m3u8',
                    '/live/performance/performance/1000000.ts',
                    '/movie/performance/performance/2000000.mkv',
                    '/series/performance/performance/3000000.mkv',
                    '/timeshift/performance/performance/60/start/1000000.ts',
                    '/streaming/timeshift.php?username=performance&password=performance',
                ].map((path) => rawLoopbackGet(running.origin, path))
            );

            expect(mediaResponses.map(({ status }) => status)).toEqual(
                Array(mediaResponses.length).fill(410)
            );
            expect(
                mediaResponses.every(
                    ({ headers }) => !headers.includes('location:')
                )
            ).toBe(true);
            expect(httpRequest).not.toHaveBeenCalled();
            expect(httpsRequest).not.toHaveBeenCalled();
            expect(globalFetch).not.toHaveBeenCalled();
        } finally {
            await running.close();
        }
    });
});

describe('Slow series download stream', () => {
    it('completes the configured byte count over a loopback response', async () => {
        const options = {
            chunkSize: 1_024,
            intervalMs: 1,
            totalBytes: 10 * 1_024 + 7,
        } satisfies SlowSeriesDownloadOptions;
        const running = await startLoopbackServer(
            createSlowSeriesDownloadApp(options)
        );
        let closed = false;

        try {
            const response = await fetch(`${running.origin}/slow-series`);
            const body = await response.arrayBuffer();

            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('video/mp4');
            expect(Number(response.headers.get('content-length'))).toBe(
                options.totalBytes
            );
            expect(body.byteLength).toBe(options.totalBytes);

            await within(running.close(), 1_000);
            closed = true;
        } finally {
            if (!closed) await running.close().catch(() => undefined);
        }
    });

    it('stops a longer recursive stream after the response body is cancelled', async () => {
        const options = {
            chunkSize: 1_024,
            intervalMs: 25,
            totalBytes: 64 * 1_024,
        } satisfies SlowSeriesDownloadOptions;
        const running = await startLoopbackServer(
            createSlowSeriesDownloadApp(options)
        );
        let closed = false;

        try {
            const response = await fetch(`${running.origin}/slow-series`);
            const reader = response.body?.getReader();
            if (!reader) throw new Error('Expected a streaming response body.');

            const firstChunk = await within(reader.read(), 1_000);
            expect(firstChunk.done).toBe(false);
            expect(firstChunk.value?.byteLength).toBeGreaterThan(0);
            await within(reader.cancel(), 1_000);
            await within(running.close(), 1_000);
            closed = true;
        } finally {
            if (!closed) await running.close().catch(() => undefined);
        }
    });
});

describe('Xtream mock environment parsing', () => {
    it('uses safe defaults and enables control only for the exact flag', () => {
        expect(parseXtreamMockServerEnvironment({})).toEqual({
            host: '127.0.0.1',
            port: 3211,
        });
        expect(
            parseXtreamMockServerEnvironment({
                IPTVNATOR_XTREAM_MOCK_CONTROL: '1',
                IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN: 'secret-token',
            })
        ).toEqual({
            control: { enabled: true, token: 'secret-token' },
            host: '127.0.0.1',
            port: 3211,
        });
        expect(
            parseXtreamMockServerEnvironment({
                HOST: '::1',
                PORT: '4321',
                IPTVNATOR_XTREAM_MOCK_CONTROL: '1',
                IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN: 'secret-token',
            })
        ).toEqual({
            control: { enabled: true, token: 'secret-token' },
            host: '::1',
            port: 4321,
        });
        expect(
            parseXtreamMockServerEnvironment({
                IPTVNATOR_XTREAM_MOCK_CONTROL: 'true',
                IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN: 'ignored',
            })
        ).toEqual({ host: '127.0.0.1', port: 3211 });
    });

    it('falls back to the Playwright-side XTREAM_MOCK_PORT alias when PORT is unset', () => {
        expect(
            parseXtreamMockServerEnvironment({ XTREAM_MOCK_PORT: '3311' })
        ).toEqual({ host: '127.0.0.1', port: 3311 });
        expect(
            parseXtreamMockServerEnvironment({
                PORT: '3221',
                XTREAM_MOCK_PORT: '3311',
            })
        ).toEqual({ host: '127.0.0.1', port: 3221 });
        expect(() =>
            parseXtreamMockServerEnvironment({ XTREAM_MOCK_PORT: '12x' })
        ).toThrow(/port/i);
    });

    it.each([
        [{ PORT: '-1' }, /port/i],
        [{ PORT: '12x' }, /port/i],
        [{ PORT: '65536' }, /port/i],
        [{ IPTVNATOR_XTREAM_MOCK_CONTROL: '1' }, /token/i],
        [
            {
                HOST: '192.0.2.1',
                IPTVNATOR_XTREAM_MOCK_CONTROL: '1',
                IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN: 'secret-token',
            },
            /loopback/i,
        ],
    ])('rejects invalid environment %#', (environment, message) => {
        expect(() => parseXtreamMockServerEnvironment(environment)).toThrow(
            message
        );
    });
});

async function rawLoopbackGet(
    origin: string,
    path: string
): Promise<{ headers: string; status: number }> {
    const url = new URL(origin);
    return new Promise((resolve, reject) => {
        const socket = connect(Number(url.port), url.hostname);
        let raw = '';
        socket.setEncoding('utf8');
        socket.once('error', reject);
        socket.on('data', (chunk) => (raw += chunk));
        socket.once('end', () => {
            const [headers = ''] = raw.split('\r\n\r\n');
            const status = Number(headers.split(' ')[1]);
            resolve({ headers: headers.toLowerCase(), status });
        });
        socket.once('connect', () => {
            socket.write(
                `GET ${path} HTTP/1.1\r\nHost: ${url.host}\r\nConnection: close\r\n\r\n`
            );
        });
    });
}

function createSlowSeriesDownloadApp(
    options: SlowSeriesDownloadOptions
): express.Express {
    const app = express();
    app.get('/slow-series', (request, response) => {
        streamSlowSeriesDownload(request, response, options);
    });
    return app;
}

async function within<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
            () => reject(new Error(`Operation exceeded ${timeoutMs}ms.`)),
            timeoutMs
        );
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}
