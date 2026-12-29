import type { DestroyRef } from '@angular/core';
import type { XtreamOpenCatalog } from '@iptvnator/services';
import type {
    AuroraCatalog,
    AuroraCatalogType,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { toPwaCatalogLists } from './pwa-catalog-cache';
import {
    askMissingCatalogs,
    followPcCatalogs,
    followPcCatalogsUntil,
    PWA_CATALOG_FOLLOW_GAP_MS,
    PWA_CATALOG_FOLLOW_MS,
    refreshFollowedCatalogs,
    type FollowedPcCatalog,
    type PcCatalogFollowSource,
} from './pwa-catalog-follow';

/**
 * 3R-TEL-CATEGORIES-PC-VERS-TEL-F5 (Hugo, 8 Dec 2026 at 22:16, TESTS.md: « x
 * mais si je fais l'inverse cache sur pc rien n'est envoye au portable
 * naormal? »): the phone asks the PC again whether each catalog it opened
 * changed — at once when the app comes back, every 15 s while it is shown.
 * Synthetic data only.
 */

const URL_OF = (type: string) =>
    `http://pc.test:4334/api/v1/aurora/catalog/acc-1/${type}`;

function pcCatalog(type: AuroraCatalogType, version: string): AuroraCatalog {
    return {
        version,
        type,
        categories: [
            {
                id: 7,
                name: 'Synthetic Category',
                type: type === 'movie' ? 'movies' : type,
                xtream_id: 201,
                hidden: false,
            },
        ],
        items: [],
    };
}

interface FakeSource extends PcCatalogFollowSource {
    readonly categoryCache: Map<string, XtreamCategory[]>;
    readonly refreshAuroraCatalog: jest.Mock<
        Promise<void>,
        [string, AuroraCatalogType, string, string]
    >;
    readonly forgetMissingLists: jest.Mock<void, [string]>;
    readonly openAuroraCatalog: jest.Mock<
        Promise<boolean>,
        [string, AuroraCatalogType, string]
    >;
}

function fakeSource(): FakeSource {
    return {
        categoryCache: new Map<string, XtreamCategory[]>(),
        refreshAuroraCatalog: jest.fn<
            Promise<void>,
            [string, AuroraCatalogType, string, string]
        >(() => Promise.resolve()),
        contentCache: new Map(),
        openCatalogs: new Set<XtreamOpenCatalog>(),
        forgetMissingLists: jest.fn<void, [string]>(),
        openAuroraCatalog: jest.fn<
            Promise<boolean>,
            [string, AuroraCatalogType, string]
        >(() => Promise.resolve(false)),
    };
}

const followedOf = (
    ...types: AuroraCatalogType[]
): Map<string, FollowedPcCatalog> =>
    new Map(
        types.map((type) => [
            `acc-1-${type}`,
            { playlistId: 'acc-1', type, url: URL_OF(type) },
        ])
    );

/** Lets the pass in flight settle (its `finally`). */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

describe('refreshFollowedCatalogs', () => {
    it('asks again only the types whose lists came from the PC, each with its version', async () => {
        const source = fakeSource();
        source.categoryCache.set(
            'acc-1-vod-categories',
            toPwaCatalogLists(pcCatalog('movie', 'v-films')).categories
        );
        source.categoryCache.set(
            'acc-1-series-categories',
            toPwaCatalogLists(pcCatalog('series', 'v-series')).categories
        );
        // The Direct listed by the provider (no PC version): not asked.
        source.categoryCache.set('acc-1-live-categories', [
            { category_id: '1', category_name: 'Provider', parent_id: 0 },
        ]);

        await refreshFollowedCatalogs(
            source,
            followedOf('movie', 'series', 'live').values()
        );

        expect(source.refreshAuroraCatalog.mock.calls).toEqual([
            ['acc-1', 'movie', URL_OF('movie'), 'v-films'],
            ['acc-1', 'series', URL_OF('series'), 'v-series'],
        ]);
    });

    it('a catalog followed whose lists are not read (or forgotten): nothing asked', async () => {
        const source = fakeSource();
        await refreshFollowedCatalogs(source, followedOf('movie').values());
        expect(source.refreshAuroraCatalog).not.toHaveBeenCalled();
    });

    it('one after the other: the second waits for the first', async () => {
        const source = fakeSource();
        source.categoryCache.set(
            'acc-1-vod-categories',
            toPwaCatalogLists(pcCatalog('movie', 'v1')).categories
        );
        source.categoryCache.set(
            'acc-1-live-categories',
            toPwaCatalogLists(pcCatalog('live', 'v2')).categories
        );
        let finishFirst!: () => void;
        source.refreshAuroraCatalog.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finishFirst = resolve;
                })
        );

        const pass = refreshFollowedCatalogs(
            source,
            followedOf('movie', 'live').values()
        );
        await Promise.resolve();
        expect(source.refreshAuroraCatalog).toHaveBeenCalledTimes(1);
        finishFirst();
        await pass;
        expect(source.refreshAuroraCatalog).toHaveBeenCalledTimes(2);
        expect(source.refreshAuroraCatalog.mock.calls[1][1]).toBe('live');
    });
});

/**
 * DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3 (24 Dec 2026): the provider down
 * and nothing from the PC yet, the phone kept its error for the session, the
 * PC's lists come in between included.
 */
describe('askMissingCatalogs', () => {
    interface PageState {
        account: string | null;
        blocked: boolean;
        reason: string | null;
        initialized: boolean;
        portal: string;
        section: 'live' | 'vod' | 'series' | 'search' | null;
        states: Record<'live' | 'vod' | 'series', string>;
    }

    /** An open page; blocked by a provider out of reach unless told. */
    function page(over: Partial<PageState> = {}) {
        const state: PageState = {
            account: 'acc-1',
            blocked: true,
            reason: 'unavailable',
            initialized: false,
            portal: 'unavailable',
            section: 'live',
            states: { live: 'idle', vod: 'idle', series: 'idle' },
            ...over,
        };
        const retry = jest.fn(() => Promise.resolve());
        const store: XtreamOpenCatalog = {
            playlistId: () => state.account,
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
            isContentBlocked: () => state.blocked,
            contentInitBlockReason: () => state.reason,
            retryContentInitialization: retry,
            isContentInitialized: () => state.initialized,
            portalStatus: () => state.portal,
            openScope: () => state.section,
            contentLoadStateByType: () => state.states,
        };
        return { state, retry, store };
    }

    function sourceWith(...pages: { store: XtreamOpenCatalog }[]): FakeSource {
        const source = fakeSource();
        for (const { store } of pages) source.openCatalogs.add(store);
        return source;
    }

    it.each(['error', 'unavailable', null])(
        'the page blocked (%s) and two lists come: looked for anew, then one try again',
        async (reason) => {
            const open = page({ reason });
            const source = sourceWith(open);
            source.openAuroraCatalog.mockResolvedValue(true);

            await askMissingCatalogs(
                source,
                followedOf('live', 'movie').values()
            );

            expect(source.forgetMissingLists.mock.calls).toEqual([['acc-1']]);
            expect(source.openAuroraCatalog.mock.calls).toEqual([
                ['acc-1', 'live', URL_OF('live')],
                ['acc-1', 'movie', URL_OF('movie')],
            ]);
            // Forgotten first: else « nothing » is what is read again.
            expect(
                source.forgetMissingLists.mock.invocationCallOrder[0]
            ).toBeLessThan(
                source.openAuroraCatalog.mock.invocationCallOrder[0]
            );
            expect(open.retry).toHaveBeenCalledTimes(1);
        }
    );

    it('nothing came: the PC asked, the provider left alone', async () => {
        const open = page();
        const source = sourceWith(open);

        await askMissingCatalogs(source, followedOf('live').values());

        expect(source.openAuroraCatalog).toHaveBeenCalledTimes(1);
        expect(open.retry).not.toHaveBeenCalled();
    });

    it('only the lists missing, only of the account that lacks them', async () => {
        const open = page();
        const other = page({ account: 'acc-2', blocked: false });
        const source = sourceWith(open, other);
        source.contentCache.set('acc-1-live-content', []);
        source.openAuroraCatalog.mockResolvedValue(true);
        const followed = followedOf('live', 'movie');
        followed.set('acc-2-movie', {
            playlistId: 'acc-2',
            type: 'movie',
            url: 'http://pc.test:4334/api/v1/aurora/catalog/acc-2/movie',
        });

        await askMissingCatalogs(source, followed.values());

        expect(source.openAuroraCatalog.mock.calls).toEqual([
            ['acc-1', 'movie', URL_OF('movie')],
        ]);
        expect(open.retry).toHaveBeenCalledTimes(1);
        expect(other.retry).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<PageState>]>([
        ['an expired account', { reason: 'expired' }],
        ['an import cancelled', { reason: 'cancelled' }],
        ['a load on its way', { blocked: false }],
        [
            'its section shown',
            {
                blocked: false,
                initialized: true,
                states: { live: 'ready', vod: 'idle', series: 'idle' },
            },
        ],
        [
            'a provider that answers',
            { blocked: false, initialized: true, portal: 'active' },
        ],
        ['no account', { account: null }],
    ])('%s: nothing asked', async (_, over) => {
        const open = page(over);
        const source = sourceWith(open);
        source.openAuroraCatalog.mockResolvedValue(true);

        await askMissingCatalogs(source, followedOf('live', 'movie').values());

        expect(source.forgetMissingLists).not.toHaveBeenCalled();
        expect(source.openAuroraCatalog).not.toHaveBeenCalled();
        expect(open.retry).not.toHaveBeenCalled();
    });

    it("Direct shown from the PC's list, Films still without its own: tried once it comes, never for another", async () => {
        const open = page({
            blocked: false,
            reason: null,
            initialized: true,
            section: 'vod',
            states: { live: 'ready', vod: 'loading', series: 'idle' },
        });
        const source = sourceWith(open);
        const onThePc = new Set<AuroraCatalogType>(['series']);
        source.openAuroraCatalog.mockImplementation((account, type) => {
            if (!onThePc.has(type)) return Promise.resolve(false);
            source.contentCache.set(`${account}-${type}-content`, []);
            return Promise.resolve(true);
        });
        const followed = followedOf('movie', 'series');

        // Séries alone: a try would find no film, and block Direct too.
        await askMissingCatalogs(source, followed.values());
        expect(source.openAuroraCatalog).toHaveBeenCalledTimes(2);
        expect(open.retry).not.toHaveBeenCalled();

        onThePc.add('movie');
        await askMissingCatalogs(source, followed.values());
        expect(open.retry).toHaveBeenCalledTimes(1);
    });

    it.each(['search', null] as const)(
        'a page that reads every list (%s): tried once for the one that comes, then left alone',
        async (section) => {
            const open = page({
                blocked: false,
                reason: null,
                initialized: true,
                section,
                states: { live: 'ready', vod: 'idle', series: 'idle' },
            });
            const source = sourceWith(open);
            source.openAuroraCatalog.mockImplementation((account, type) => {
                if (type !== 'movie') return Promise.resolve(false);
                source.contentCache.set(`${account}-movie-content`, []);
                return Promise.resolve(true);
            });
            open.retry.mockImplementation(() => {
                open.state.states = { ...open.state.states, vod: 'ready' };
                return Promise.resolve();
            });
            const followed = followedOf('movie', 'series');

            await askMissingCatalogs(source, followed.values());
            expect(open.retry).toHaveBeenCalledTimes(1);
            await askMissingCatalogs(source, followed.values());
            expect(open.retry).toHaveBeenCalledTimes(1);
        }
    );

    it.each<[string, (state: PageState) => void]>([
        ['the account left', (state) => (state.account = 'acc-2')],
        ['its lists shown', (state) => (state.blocked = false)],
    ])('%s while the PC answered: no try again', async (_, change) => {
        const open = page();
        const source = sourceWith(open);
        source.openAuroraCatalog.mockImplementation(() => {
            change(open.state);
            return Promise.resolve(true);
        });

        await askMissingCatalogs(source, followedOf('live').values());

        expect(open.retry).not.toHaveBeenCalled();
    });
});

describe('followPcCatalogs', () => {
    let hidden: boolean;
    let clock: number;
    const now = () => clock;

    beforeEach(() => {
        jest.useFakeTimers();
        hidden = false;
        clock = 1_000_000;
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden,
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (document as { hidden?: boolean }).hidden;
    });

    it('the rhythm is 15 s, two passes within 1 s are one', () => {
        expect(PWA_CATALOG_FOLLOW_MS).toBe(15_000);
        expect(PWA_CATALOG_FOLLOW_GAP_MS).toBe(1_000);
    });

    it('every 15 s while shown: one pass each time, none before', async () => {
        const pass = jest.fn(() => Promise.resolve());
        const stop = followPcCatalogs(pass, window, 15_000, now);

        jest.advanceTimersByTime(14_999);
        expect(pass).not.toHaveBeenCalled();
        clock += 15_000;
        jest.advanceTimersByTime(1);
        expect(pass).toHaveBeenCalledTimes(1);
        await settle();
        clock += 15_000;
        jest.advanceTimersByTime(15_000);
        expect(pass).toHaveBeenCalledTimes(2);
        stop();
    });

    it('back on the app (shown again, focused, online): a pass at once', async () => {
        const pass = jest.fn(() => Promise.resolve());
        const stop = followPcCatalogs(pass, window, 15_000, now);

        document.dispatchEvent(new Event('visibilitychange'));
        expect(pass).toHaveBeenCalledTimes(1);
        await settle();
        clock += PWA_CATALOG_FOLLOW_GAP_MS;
        window.dispatchEvent(new Event('focus'));
        expect(pass).toHaveBeenCalledTimes(2);
        await settle();
        clock += PWA_CATALOG_FOLLOW_GAP_MS;
        window.dispatchEvent(new Event('online'));
        expect(pass).toHaveBeenCalledTimes(3);
        stop();
    });

    it('focus and visibility together, within 1 s: one pass', async () => {
        const pass = jest.fn(() => Promise.resolve());
        const stop = followPcCatalogs(pass, window, 15_000, now);

        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
        clock += PWA_CATALOG_FOLLOW_GAP_MS - 1;
        window.dispatchEvent(new Event('focus'));
        expect(pass).toHaveBeenCalledTimes(1);
        stop();
    });

    it('hidden (another app in front, screen off): never a pass', () => {
        hidden = true;
        const pass = jest.fn(() => Promise.resolve());
        const stop = followPcCatalogs(pass, window, 15_000, now);

        clock += 60_000;
        jest.advanceTimersByTime(60_000);
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        expect(pass).not.toHaveBeenCalled();
        stop();
    });

    it('a pass still on the way: the next waits, then runs', async () => {
        let finish!: () => void;
        const pass = jest.fn(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
        );
        const stop = followPcCatalogs(pass, window, 15_000, now);

        window.dispatchEvent(new Event('focus'));
        clock += 15_000;
        jest.advanceTimersByTime(15_000);
        expect(pass).toHaveBeenCalledTimes(1);

        finish();
        await settle();
        clock += 15_000;
        jest.advanceTimersByTime(15_000);
        expect(pass).toHaveBeenCalledTimes(2);
        stop();
    });

    it('a pass that fails does not stop the next ones', async () => {
        const pass = jest
            .fn<Promise<void>, []>()
            .mockRejectedValueOnce(new Error('synthetic outage'))
            .mockResolvedValue(undefined);
        const stop = followPcCatalogs(pass, window, 15_000, now);

        window.dispatchEvent(new Event('focus'));
        await settle();
        clock += 15_000;
        jest.advanceTimersByTime(15_000);
        expect(pass).toHaveBeenCalledTimes(2);
        stop();
    });

    it('stopped: neither the clock nor coming back runs a pass', () => {
        const pass = jest.fn(() => Promise.resolve());
        const stop = followPcCatalogs(pass, window, 15_000, now);
        stop();

        clock += 60_000;
        jest.advanceTimersByTime(60_000);
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
        expect(pass).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('followPcCatalogsUntil', () => {
    afterEach(() => jest.useRealTimers());

    function destroyRef(): Pick<DestroyRef, 'onDestroy'> & {
        readonly destroy: () => void;
    } {
        const callbacks: (() => void)[] = [];
        return {
            onDestroy: (callback: () => void) => {
                callbacks.push(callback);
                return () => undefined;
            },
            destroy: () => callbacks.forEach((callback) => callback()),
        };
    }

    it('reads the catalogs followed at each pass, and stops with the app', async () => {
        jest.useFakeTimers();
        const source = fakeSource();
        source.categoryCache.set(
            'acc-1-vod-categories',
            toPwaCatalogLists(pcCatalog('movie', 'v1')).categories
        );
        const followed = new Map<string, FollowedPcCatalog>();
        const ref = destroyRef();
        followPcCatalogsUntil(source, followed, ref);

        jest.advanceTimersByTime(PWA_CATALOG_FOLLOW_MS);
        await settle();
        expect(source.refreshAuroraCatalog).not.toHaveBeenCalled();

        // Opened after the follow started: asked at the next pass.
        followed.set('acc-1-movie', {
            playlistId: 'acc-1',
            type: 'movie',
            url: URL_OF('movie'),
        });
        jest.advanceTimersByTime(PWA_CATALOG_FOLLOW_MS);
        expect(source.refreshAuroraCatalog).toHaveBeenCalledWith(
            'acc-1',
            'movie',
            URL_OF('movie'),
            'v1'
        );

        // A page left without its lists: the same pass looks for them.
        await settle();
        followed.set('acc-1-live', {
            playlistId: 'acc-1',
            type: 'live',
            url: URL_OF('live'),
        });
        source.contentCache.set('acc-1-movie-content', []);
        source.openCatalogs.add({
            playlistId: () => 'acc-1',
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
            isContentBlocked: () => true,
        });
        jest.advanceTimersByTime(PWA_CATALOG_FOLLOW_MS);
        await settle();
        expect(source.openAuroraCatalog.mock.calls).toEqual([
            ['acc-1', 'live', URL_OF('live')],
        ]);

        ref.destroy();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('asked at each catalog opened: one follow for a list, another for another list', () => {
        jest.useFakeTimers();
        const followed = new Map<string, FollowedPcCatalog>();
        const ref = destroyRef();

        followPcCatalogsUntil(fakeSource(), followed, ref);
        followPcCatalogsUntil(fakeSource(), followed, ref);
        expect(jest.getTimerCount()).toBe(1);

        const other = destroyRef();
        followPcCatalogsUntil(fakeSource(), new Map(), other);
        expect(jest.getTimerCount()).toBe(2);
        ref.destroy();
        expect(jest.getTimerCount()).toBe(1);
        other.destroy();
    });

    it('the app already torn down when the chunk came: nothing left running', () => {
        jest.useFakeTimers();
        const gone: Pick<DestroyRef, 'onDestroy'> = {
            onDestroy: () => {
                throw new Error('NG0205: Injector has already been destroyed.');
            },
        };
        expect(() =>
            followPcCatalogsUntil(fakeSource(), new Map(), gone)
        ).not.toThrow();
        expect(jest.getTimerCount()).toBe(0);
    });
});
