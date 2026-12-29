import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseService } from './database-electron.service';
import {
    tellOpenCatalogs,
    XtreamDailyRefreshService,
    type XtreamAccountUpdated,
} from './xtream-daily-refresh.service';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from './xtream-open-catalogs';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/** A file's code, its comments taken out. */
function codeOf(file: string): string {
    return readFileSync(resolve(__dirname, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
}

describe('the eager services barrel (R-octets-initiaux)', () => {
    // Re-exported there, the update weighed 3,284 bytes in the web's first
    // load, and a relay service 578 more (30 Nov 2026): its secondary entry
    // keeps it with its lazy callers (docs/architecture/nx-workspace-boundaries.md).
    const barrel = codeOf('../index.ts');

    it('exports the open catalogs set, never the update itself', () => {
        expect(barrel).toMatch(/xtream-open-catalogs/);
        expect(barrel).not.toMatch(/xtream-daily-refresh/);
    });

    // One `export { Name }` keeps such a barrel alive in the build, and every
    // file it cites joins the first load: 124,908 bytes on 24 Dec 2026 (idea 44),
    // the day after the five had been cleared of them.
    it.each([
        '../index.ts',
        '../../../portal/xtream/data-access/src/index.ts',
        '../../../shared/interfaces/src/index.ts',
        '../../../shared/m3u-utils/src/index.ts',
        '../../../shared/tmdb/src/index.ts',
        // Read by the shell and the home page, before it can draw.
        '../../../playback/util/src/index.ts',
        '../../../portal/shared/data-access/src/index.ts',
        '../../../portal/shared/util/src/index.ts',
        '../../../portal/stalker/data-access/src/index.ts',
        '../../../ui/components/src/index.ts',
        '../../../ui/epg/src/index.ts',
        '../../../workspace/shell/feature/src/index.ts',
    ])('%s, read at start, only re-exports whole files', (file) => {
        expect(codeOf(file)).toMatch(/export \* from/);
        expect(codeOf(file)).not.toMatch(/export\s*\{/);
    });

    // The other half: without it, a whole-file barrel still keeps alive every
    // file it names. The home page waited for the TV guide, hls.js and the
    // sheets, 2.8 MB it never draws (5-ACCUEIL-CODE-DES-AUTRES-ECRANS-F5).
    it.each([
        'playback/util',
        'portal/shared/data-access',
        'portal/shared/util',
        'portal/stalker/data-access',
        'ui/components',
        'ui/epg',
    ])(
        '%s, read before the home page draws, does nothing by loading',
        (lib) => {
            const { sideEffects } = JSON.parse(
                readFileSync(
                    resolve(__dirname, '../../..', lib, 'package.json'),
                    'utf8'
                )
            ) as { sideEffects: unknown };
            expect(sideEffects).toBe(false);
        }
    );

    it('the update has its own entry, which leads to the service', () => {
        const paths = JSON.parse(
            readFileSync(
                resolve(__dirname, '../../../../tsconfig.base.json'),
                'utf8'
            )
        ).compilerOptions.paths as Record<string, string[]>;
        expect(paths['@iptvnator/services/xtream-daily-refresh']).toEqual([
            'libs/services/src/lib/xtream-daily-refresh.service.ts',
        ]);
        // The accounts' page too: the shell's route opens the shell's whole
        // barrel at every start.
        expect(paths['@iptvnator/workspace/shell/feature/sources']).toEqual([
            'libs/workspace/shell/feature/src/lib/workspace-sources/workspace-sources.component.ts',
        ]);
        expect(
            codeOf('../../../workspace/shell/feature/src/index.ts').trim()
        ).toBe(
            "export * from './lib/workspace-shell/workspace-shell.component';"
        );
    });

    it('on the startup side, a token and its set: no service, no reaction', () => {
        const code = codeOf('./xtream-open-catalogs.ts');
        expect(code).toMatch(/new InjectionToken</);
        expect(code).not.toMatch(
            /@Injectable|signal\(|\.(updatePlaylist|reloadCategories)\(/
        );
    });
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((ok) => {
        resolve = ok;
    });
    return { promise, resolve };
}

describe('tellOpenCatalogs (R5-cache, C207 b, C216 a)', () => {
    let open: string | null;
    let store: {
        playlistId: () => string | null;
        updatePlaylist: jest.Mock<void, [{ updateDate: number }]>;
        reloadCategories: jest.Mock<Promise<void>, []>;
        reloadCachedContent: jest.Mock<Promise<void>, []>;
    };
    const tell = (update: XtreamAccountUpdated) =>
        tellOpenCatalogs(new Set<XtreamOpenCatalog>([store]), update);

    beforeEach(() => {
        open = null;
        store = {
            playlistId: () => open,
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
        };
    });

    it('the open account reads its catalog again: the categories, then the rows', async () => {
        open = 'p';
        const categories = deferred();
        store.reloadCategories.mockReturnValue(categories.promise);

        tell({ playlistId: 'p', changed: true, updateDate: 7 });
        await settle();
        expect(store.reloadCategories).toHaveBeenCalledTimes(1);
        // The rows wait for the categories they sit in.
        expect(store.reloadCachedContent).not.toHaveBeenCalled();

        categories.resolve();
        await settle();
        expect(store.reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('the open account takes the day its update wrote, at once, changed or not: its route does not re-open it (R5-cache-vide)', () => {
        open = 'p';

        // Synchronous: told before the playlists' store, whose new day the
        // route compares with this one.
        tell({ playlistId: 'p', changed: false, updateDate: 42 });
        expect(store.updatePlaylist).toHaveBeenCalledWith({ updateDate: 42 });
        // Nothing changed: nothing read again.
        expect(store.reloadCategories).not.toHaveBeenCalled();

        tell({ playlistId: 'p', changed: true, updateDate: 43 });
        expect(store.updatePlaylist).toHaveBeenLastCalledWith({
            updateDate: 43,
        });
        expect(store.updatePlaylist.mock.invocationCallOrder[1]).toBeLessThan(
            store.reloadCategories.mock.invocationCallOrder[0]
        );
    });

    it('a list left unread writes no day: the account keeps the one it has', () => {
        open = 'p';
        tell({ playlistId: 'p', changed: true });
        expect(store.updatePlaylist).not.toHaveBeenCalled();
        expect(store.reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('another account, or none open, reads nothing and keeps its day', async () => {
        tell({ playlistId: 'p', changed: true, updateDate: 7 });
        open = 'q';
        tell({ playlistId: 'p', changed: true, updateDate: 7 });
        await settle();
        expect(store.updatePlaylist).not.toHaveBeenCalled();
        expect(store.reloadCategories).not.toHaveBeenCalled();
        expect(store.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('a failed category reload reads no rows and throws nothing', async () => {
        open = 'p';
        store.reloadCategories.mockRejectedValue(new Error('worker'));

        expect(() =>
            tell({ playlistId: 'p', changed: true, updateDate: 7 })
        ).not.toThrow();
        await settle();
        expect(store.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('a store that throws stops neither the others nor the update', () => {
        open = 'p';
        const failing: XtreamOpenCatalog = {
            playlistId: () => {
                throw new Error('store');
            },
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
        };
        expect(() =>
            tellOpenCatalogs(new Set<XtreamOpenCatalog>([failing, store]), {
                playlistId: 'p',
                changed: false,
                updateDate: 5,
            })
        ).not.toThrow();
        expect(store.updatePlaylist).toHaveBeenCalledWith({ updateDate: 5 });
    });
});

describe('XtreamDailyRefreshService tells the open catalogs first', () => {
    const account = {
        _id: 'p',
        serverUrl: 'http://main.example.invalid',
        username: 'u',
        password: 'secret',
    } as PlaylistMeta;
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;

    afterEach(() => {
        host.electron = original;
    });

    it('the open account, joined before the service exists, takes the day, then reads its lists again', async () => {
        const outcome: XtreamCatalogUpdateOutcome = {
            types: [
                {
                    type: 'movie',
                    downloaded: true,
                    success: true,
                    applied: true,
                    added: 1,
                    updated: 0,
                    removed: 0,
                    categoriesAdded: 0,
                    categoriesRenamed: 0,
                    categoriesRemoved: 0,
                },
            ],
        };
        host.electron = {
            xtreamUpdateCatalog: jest.fn().mockResolvedValue(outcome),
        };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DatabaseService,
                    useValue: {
                        getXtreamImportStatus: jest
                            .fn()
                            .mockResolvedValue('completed'),
                        updateXtreamPlaylistDetails: jest
                            .fn()
                            .mockResolvedValue(true),
                    },
                },
                {
                    provide: XtreamPendingRestoreService,
                    useValue: { getOrThrow: jest.fn().mockReturnValue(null) },
                },
            ],
        });
        const order: string[] = [];
        // Joined before the update's service even exists, as the store does.
        TestBed.inject(XTREAM_OPEN_CATALOGS).add({
            playlistId: () => 'p',
            updatePlaylist: ({ updateDate }) =>
                order.push(`store:${typeof updateDate}`),
            reloadCategories: () => {
                order.push('store:reload');
                return Promise.resolve();
            },
            reloadCachedContent: () => Promise.resolve(),
        });
        const service = TestBed.inject(XtreamDailyRefreshService);

        const result = await service.updateAccount({
            ...account,
            xtreamContentTypes: ['movie'],
        } as PlaylistMeta);

        expect(result.status).toBe('done');
        expect(order).toEqual(['store:number', 'store:reload']);
        expect(service.changed()?.playlistId).toBe('p');
    });
});
