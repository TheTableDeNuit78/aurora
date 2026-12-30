import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { Language, Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { MockProvider } from 'ng-mocks';
import { of } from 'rxjs';
import { AppDateLocaleService } from '../app-date-locales';
import { PhoneFirebaseService } from '../phone-firebase/phone-firebase.service';
import {
    importBackupText,
    restoreBackupText,
    restoreDroppedBackup,
    RESTORED_SOURCES_WAIT_MS,
} from './backup-file-import';
import { settingsHolding } from './test-stubs/settings-store-holding.stub';

// 3B-SAUVEGARDE-FICHIER (Hugo, 1 Dec 2026 at 13:06: « j'ai plus qu'à
// déposer ce fichier, ça se connecte automatiquement »; 3 Dec 2026 at 19:10:
// « fini la sauvegarde dans un fichier »).

const BACKUP = JSON.stringify({
    kind: 'iptvnator-playlist-backup',
    version: 1,
    playlists: [],
});

const summaryOf = (
    counts: Partial<PlaylistBackupImportSummary>
): PlaylistBackupImportSummary => ({
    imported: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    ...counts,
});

const xtream = {
    _id: 'restored-xtream',
    title: 'Mon compte',
    serverUrl: 'http://provider.test',
} as Playlist;
const m3u = { _id: 'restored-m3u', title: 'Ma liste' } as Playlist;

const fileOf = (text: string, name = 'aurora-sauvegarde-2026-12-03.json') =>
    ({ name, text: () => Promise.resolve(text) }) as unknown as File;

describe('restoreDroppedBackup', () => {
    let importBackup: jest.Mock<
        ReturnType<PlaylistBackupService['importBackup']>,
        Parameters<PlaylistBackupService['importBackup']>
    >;
    let getAllData: jest.Mock<ReturnType<PlaylistsService['getAllData']>, []>;
    let reconcile: jest.Mock<boolean, []>;
    let store: MockStore;
    let navigate: jest.SpyInstance<
        ReturnType<Router['navigate']>,
        Parameters<Router['navigate']>
    >;
    let useLanguage: jest.Mock<Promise<void>, [string]>;
    /**
     * The language the settings store holds: the one on screen until a
     * restore writes the file's.
     */
    let language: Language;

    function configure(
        existing: Playlist[],
        listed: PlaylistMeta[],
        runtime: { readonly sqlite?: boolean } = {}
    ) {
        importBackup = jest.fn<
            ReturnType<PlaylistBackupService['importBackup']>,
            Parameters<PlaylistBackupService['importBackup']>
        >();
        getAllData = jest.fn<ReturnType<PlaylistsService['getAllData']>, []>(
            () => of(existing)
        );
        reconcile = jest.fn<boolean, []>(() => false);
        useLanguage = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
        language = Language.FRENCH;
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                MockProvider(PlaylistBackupService, { importBackup }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: reconcile,
                }),
                {
                    provide: SettingsStore,
                    useValue: settingsHolding(() => language),
                },
                MockProvider(AppDateLocaleService, { use: useLanguage }),
                { provide: PlaylistsService, useValue: { getAllData } },
                ...(runtime.sqlite
                    ? [
                          {
                              provide: RuntimeCapabilitiesService,
                              useValue: {
                                  supportsXtreamSqliteDataSource: true,
                              },
                          },
                      ]
                    : []),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: listed },
                    ],
                }),
            ],
        });
        store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');
        navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        return TestBed.inject(Injector);
    }

    it('takes the file back, then opens its first account on a fresh install', async () => {
        const injector = configure([], [xtream, m3u]);
        importBackup.mockResolvedValue(summaryOf({ imported: 2 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 2, failed: 0 });
        // No word of the phone's connection here: Electron takes the file's.
        expect(importBackup).toHaveBeenCalledWith(
            BACKUP,
            expect.any(Function),
            undefined
        );
        expect(reconcile).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.removeAllPlaylists()
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.loadPlaylists()
        );
        // The account connects with its restored login: its catalog opens.
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('reads the list again without emptying it under an open page (4.65)', async () => {
        const injector = configure([xtream], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ merged: 1 }));
        await restoreBackupText(injector, BACKUP, { inPlace: true });
        expect(jest.mocked(store.dispatch).mock.calls).toEqual([
            [PlaylistActions.loadSharedPlaylists()],
        ]);
    });

    it("gives the file's Firebase connection to the phone app itself (4.2)", async () => {
        const injector = configure([], [xtream]);
        importBackup.mockImplementation(async (_json, _favorites, take) =>
            summaryOf({ firebase: await take?.('the connection') })
        );
        const taken = jest
            .spyOn(TestBed.inject(PhoneFirebaseService), 'takeFromFile')
            .mockResolvedValue('restored');
        const scope = globalThis as { AuroraPhone?: unknown };
        scope.AuroraPhone = { tell: jest.fn() };
        try {
            const summary = await importBackupText(injector, BACKUP);
            expect(taken).toHaveBeenCalledWith('the connection');
            expect(summary.firebase).toBe('restored');
        } finally {
            delete scope.AuroraPhone;
        }
    });

    // C536 A (Hugo, 12 Dec 2026 at 22:17: « 536A, pardon. C'est mieux le A,
    // non? »): on the PC a Live-only account opened on an empty Movies page.
    it('opens a Live-only account on Live on the PC, not on an empty Movies page', async () => {
        const liveOnly = {
            ...xtream,
            xtreamContentTypes: ['live'],
        } as Playlist;
        const injector = configure([], [liveOnly], { sqlite: true });
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'live',
        ]);
    });

    it('still opens a full account on Movies on the PC', async () => {
        const full = {
            ...xtream,
            xtreamContentTypes: ['movie', 'live', 'series'],
        } as Playlist;
        const injector = configure([], [full], { sqlite: true });
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('keeps Movies where the selection does not apply (the PWA loads every type)', async () => {
        const liveOnly = {
            ...xtream,
            xtreamContentTypes: ['live'],
        } as Playlist;
        const injector = configure([], [liveOnly]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('opens the Xtream account before an M3U list: its catalog is the one to import', async () => {
        const injector = configure([], [m3u, xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 2 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('still restores, without moving, when the saved list cannot be read', async () => {
        const injector = configure([], [xtream]);
        getAllData.mockImplementation(() => {
            throw new Error('database locked');
        });
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(importBackup).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('waits for the reloaded list before opening the account', async () => {
        jest.useFakeTimers();
        try {
            const injector = configure([], []);
            importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

            const running = restoreDroppedBackup(injector, fileOf(BACKUP));
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(navigate).not.toHaveBeenCalled();

            store.overrideSelector(selectAllPlaylistsMeta, [m3u]);
            store.refreshState();
            await expect(running).resolves.toEqual({
                ok: true,
                restored: 1,
                failed: 0,
            });
            expect(navigate).toHaveBeenCalledWith([
                '/workspace',
                'playlists',
                'restored-m3u',
            ]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('stays on the dashboard when the list never comes', async () => {
        jest.useFakeTimers();
        try {
            const injector = configure([], []);
            importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

            const running = restoreDroppedBackup(injector, fileOf(BACKUP));
            for (let i = 0; i < 20; i++) await Promise.resolve();
            jest.advanceTimersByTime(RESTORED_SOURCES_WAIT_MS);

            await expect(running).resolves.toEqual({
                ok: true,
                restored: 1,
                failed: 0,
            });
            expect(navigate).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('never leaves the current page when sources were already there', async () => {
        const injector = configure([m3u], [m3u, xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1, merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 2, failed: 0 });
        expect(navigate).not.toHaveBeenCalled();
    });

    it('says how many sources failed beside the restored ones', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1, failed: 2 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 2 });
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('refuses, and opens nothing, when no source could come back', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ failed: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
        expect(navigate).not.toHaveBeenCalled();
    });

    it.each([
        ['broken JSON', '{broken'],
        ['another JSON', '{"name":"package"}'],
        ['a JSON list', '[]'],
        ['null', 'null'],
    ])(
        'says a file is no backup (%s), and touches nothing',
        async (_, text) => {
            const injector = configure([], [xtream]);

            const result = await restoreDroppedBackup(injector, fileOf(text));

            expect(result).toEqual({ ok: false, reason: 'not-backup' });
            expect(importBackup).not.toHaveBeenCalled();
            expect(store.dispatch).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
        }
    );

    it('says an unreadable file could not be read', async () => {
        const injector = configure([], [xtream]);
        const file = {
            name: 'aurora-sauvegarde.json',
            text: () => Promise.reject(new Error('locked')),
        } as unknown as File;

        const result = await restoreDroppedBackup(injector, file);

        expect(result).toEqual({ ok: false, reason: 'read-error' });
        expect(importBackup).not.toHaveBeenCalled();
    });

    it('says the restore failed when the backup service throws', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockRejectedValue(
            new Error('Unsupported backup version.')
        );

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
        expect(navigate).not.toHaveBeenCalled();
    });

    it('takes a second dropped file back after a first one', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));
        await restoreDroppedBackup(injector, fileOf(BACKUP));
        getAllData.mockReturnValue(of([xtream]));
        importBackup.mockResolvedValue(summaryOf({ merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(importBackup).toHaveBeenCalledTimes(2);
        // Only the fresh install opened the account.
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('opens the restored source once when two dropped files cross on an empty app', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockImplementation(async () => {
            getAllData.mockReturnValue(of([xtream]));
            return summaryOf({ imported: 1 });
        });

        const results = await Promise.all([
            restoreDroppedBackup(injector, fileOf(BACKUP)),
            restoreDroppedBackup(injector, fileOf(BACKUP)),
        ]);

        expect(results).toEqual([
            { ok: true, restored: 1, failed: 0 },
            { ok: true, restored: 1, failed: 0 },
        ]);
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('still opens the restored source when the first of two crossing files failed on an empty app', async () => {
        const injector = configure([], [xtream]);
        importBackup
            .mockRejectedValueOnce(new Error('Unsupported backup version.'))
            .mockImplementationOnce(async () => {
                getAllData.mockReturnValue(of([xtream]));
                return summaryOf({ imported: 1 });
            });

        const results = await Promise.all([
            restoreDroppedBackup(injector, fileOf(BACKUP)),
            restoreDroppedBackup(injector, fileOf(BACKUP)),
        ]);

        expect(results).toEqual([
            { ok: false, reason: 'restore-failed' },
            { ok: true, restored: 1, failed: 0 },
        ]);
        expect(importBackup).toHaveBeenCalledTimes(2);
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    // 3R-SAUVEGARDE-LANGUE-TOUT-DE-SUITE (Hugo, 7 Dec 2026 at 03:14:
    // « 6. Oui »): the language a backup brings back shows at once, not at
    // the next start. The backup service writes it to the settings store.
    const restoringLanguage = (
        restored: Language | undefined,
        summary: PlaylistBackupImportSummary
    ) =>
        importBackup.mockImplementation(async () => {
            if (restored) language = restored;
            return summary;
        });

    it('shows the language the file brought back at once', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(useLanguage).toHaveBeenCalledWith('en');
        expect(useLanguage).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the language already shown', Language.FRENCH, Language.FRENCH],
        [
            'the language already shown, not the default one',
            Language.ENGLISH,
            Language.ENGLISH,
        ],
        // The backup service leaves the stored language as it was for an
        // older file: playlist-backup.service.all-settings.spec.ts, « restores
        // an old file (EPG addresses only) as before: only the EPG changes ».
        ['no language (an older file)', Language.FRENCH, undefined],
    ])('switches nothing for a file with %s', async (_, shown, restored) => {
        const injector = configure([m3u], [m3u]);
        language = shown;
        restoringLanguage(restored, summaryOf({ merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(useLanguage).not.toHaveBeenCalled();
    });

    // The settings, language included, are written before the sources: when
    // every source fails, Settings' list and the next start already hold the
    // file's language, so the screen follows the store.
    it('shows the language the file brought back even when no source could come back', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ failed: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(useLanguage).toHaveBeenCalledWith('en');
        expect(useLanguage).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
    });

    it('shows the language the file brought back even when every source was already there', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ skipped: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 0, failed: 0 });
        expect(useLanguage).toHaveBeenCalledWith('en');
        expect(useLanguage).toHaveBeenCalledTimes(1);
    });

    it('keeps the language shown when the backup service throws', async () => {
        const injector = configure([m3u], [m3u]);
        importBackup.mockImplementation(async () => {
            // The settings were written, the language among them, then their
            // save failed: the screen keeps its language, the one saved; the
            // settings store puts it back in memory itself
            // (3R-SAUVEGARDE-LANGUE-ECRITURE-RATEE). This fake leaves English
            // in the store: the screen must keep its language even so.
            language = Language.ENGLISH;
            throw new Error('Settings could not be saved.');
        });

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
        expect(useLanguage).not.toHaveBeenCalled();
    });

    it('shows the last language when two files come back one after the other', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
        await restoreDroppedBackup(injector, fileOf(BACKUP));
        restoringLanguage(Language.FRENCH, summaryOf({ merged: 1 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(useLanguage).toHaveBeenNthCalledWith(1, 'en');
        expect(useLanguage).toHaveBeenCalledTimes(2);
        expect(useLanguage).toHaveBeenLastCalledWith('fr');
    });

    it('waits up to 3 s for the language to show before giving its result', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
        let languageShows: () => void = () => undefined;
        useLanguage.mockReturnValue(
            new Promise<void>((resolve) => {
                languageShows = () => resolve();
            })
        );
        let settled = false;
        const running = restoreDroppedBackup(injector, fileOf(BACKUP)).then(
            (result) => {
                settled = true;
                return result;
            }
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        try {
            expect(useLanguage).toHaveBeenCalledWith('en');
            expect(settled).toBe(false);
        } finally {
            languageShows();
        }
        await expect(running).resolves.toEqual({
            ok: true,
            restored: 1,
            failed: 0,
        });
        expect(settled).toBe(true);
    });

    it('stays a restore when the language cannot switch', async () => {
        const injector = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
        // A switch that throws. The real one resolves even when its
        // files fail to load (the texts keep the previous language):
        // this only guards the catch around it.
        useLanguage.mockRejectedValue(new Error('No locale data.'));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(useLanguage).toHaveBeenCalledWith('en');
        expect(useLanguage).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
    });

    it('stays a restore when there is no language service', async () => {
        const parent = configure([m3u], [m3u]);
        restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
        // The service cannot be built (no TranslateService in this
        // injector, for instance): the restore still ends.
        const injector = Injector.create({
            providers: [
                {
                    provide: AppDateLocaleService,
                    useFactory: () => {
                        throw new Error('No language service.');
                    },
                },
            ],
            parent,
        });

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(useLanguage).not.toHaveBeenCalled();
    });

    describe('importBackupText, one restore at a time, its language bounded to 3 s', () => {
        /**
         * An import the test ends by hand: the backup service still at work
         * before it writes the settings, the language among them.
         */
        const holdingImport = (restored: Language): (() => void) => {
            let end: () => void = () => undefined;
            const ended = new Promise<void>((resolve) => {
                end = resolve;
            });
            importBackup.mockImplementationOnce(async () => {
                await ended;
                language = restored;
                return summaryOf({ merged: 1 });
            });
            return () => end();
        };

        // Settings and a file dropped on the workspace each guard only
        // themselves: two restores take turns, so the second reads the stored
        // language once the first wrote it and its switch ended.
        it('starts a second restore only once the first one ended, its language included', async () => {
            const injector = configure([m3u], [m3u]);
            const firstEnds = holdingImport(Language.ENGLISH);
            restoringLanguage(Language.FRENCH, summaryOf({ merged: 1 }));

            const first = importBackupText(injector, BACKUP);
            const second = importBackupText(injector, BACKUP);
            try {
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(importBackup).toHaveBeenCalledTimes(1);
            } finally {
                firstEnds();
            }
            await expect(first).resolves.toEqual(summaryOf({ merged: 1 }));
            await expect(second).resolves.toEqual(summaryOf({ merged: 1 }));
            expect(importBackup).toHaveBeenCalledTimes(2);
            expect(useLanguage).toHaveBeenLastCalledWith('fr');
            expect(language).toBe(Language.FRENCH);
        });

        it('starts a second restore only once the first one showed its language', async () => {
            const injector = configure([m3u], [m3u]);
            importBackup.mockImplementationOnce(async () => {
                language = Language.ENGLISH;
                return summaryOf({ merged: 1 });
            });
            restoringLanguage(Language.FRENCH, summaryOf({ merged: 1 }));
            let languageShows: () => void = () => undefined;
            useLanguage.mockReturnValueOnce(
                new Promise<void>((resolve) => {
                    languageShows = () => resolve();
                })
            );

            const first = importBackupText(injector, BACKUP);
            const second = importBackupText(injector, BACKUP);
            try {
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(useLanguage).toHaveBeenCalledWith('en');
                expect(importBackup).toHaveBeenCalledTimes(1);
            } finally {
                languageShows();
            }
            await expect(first).resolves.toEqual(summaryOf({ merged: 1 }));
            await expect(second).resolves.toEqual(summaryOf({ merged: 1 }));
            expect(importBackup).toHaveBeenCalledTimes(2);
            expect(useLanguage).toHaveBeenCalledTimes(2);
            expect(useLanguage).toHaveBeenLastCalledWith('fr');
        });

        it('starts the next restore even when the one before it failed', async () => {
            const injector = configure([m3u], [m3u]);
            importBackup.mockRejectedValueOnce(
                new Error('Unsupported backup version.')
            );
            restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));

            const first = importBackupText(injector, BACKUP);
            const second = importBackupText(injector, BACKUP);

            await expect(first).rejects.toThrow('Unsupported backup version.');
            await expect(second).resolves.toEqual(summaryOf({ merged: 1 }));
            expect(importBackup).toHaveBeenCalledTimes(2);
            expect(useLanguage).toHaveBeenCalledWith('en');
        });

        it('takes three restores back in the order they came', async () => {
            const injector = configure([m3u], [m3u]);
            const firstEnds = holdingImport(Language.ENGLISH);
            const secondEnds = holdingImport(Language.FRENCH);
            restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
            const files = () => importBackup.mock.calls.map(([json]) => json);

            const restores = ['first', 'second', 'third'].map((json) =>
                importBackupText(injector, json)
            );
            try {
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(files()).toEqual(['first']);
                firstEnds();
                await restores[0];
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(files()).toEqual(['first', 'second']);
            } finally {
                firstEnds();
                secondEnds();
            }
            await Promise.all(restores);
            expect(files()).toEqual(['first', 'second', 'third']);
        });

        /**
         * Lets the restore's promises run while fake timers hold
         * `setTimeout`: 20 turns, more than the awaits between the call to
         * importBackupText and its result, the language switch included; too
         * few would only turn the 3 s tests red.
         */
        const flushPromises = async () => {
            for (let i = 0; i < 20; i++) await Promise.resolve();
        };

        // The language may take long to load (the browser app on a stalling
        // network): the restore gives its result after 3 s, the switch going on
        // by itself.
        it('gives its result after 3 s when the language never shows', async () => {
            jest.useFakeTimers();
            let languageShows: () => void = () => undefined;
            try {
                const injector = configure([m3u], [m3u]);
                restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
                // Shown only by the finally: the restores' queue stays free.
                useLanguage.mockReturnValue(
                    new Promise<void>((resolve) => {
                        languageShows = () => resolve();
                    })
                );
                let settled = false;
                const running = importBackupText(injector, BACKUP).then(
                    (summary) => {
                        settled = true;
                        return summary;
                    }
                );
                await flushPromises();
                expect(useLanguage).toHaveBeenCalledWith('en');

                jest.advanceTimersByTime(2999);
                await flushPromises();
                expect(settled).toBe(false);
                jest.advanceTimersByTime(1);
                await flushPromises();
                expect(settled).toBe(true);
                await expect(running).resolves.toEqual(
                    summaryOf({ merged: 1 })
                );
                expect(useLanguage).toHaveBeenCalledTimes(1);
            } finally {
                languageShows();
                jest.runOnlyPendingTimers();
                await flushPromises();
                jest.useRealTimers();
            }
        });

        it('leaves no 3 s wait behind once the language shows', async () => {
            jest.useFakeTimers();
            try {
                const injector = configure([m3u], [m3u]);
                restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));

                let settled = false;
                const running = importBackupText(injector, BACKUP).then(
                    (summary) => {
                        settled = true;
                        return summary;
                    }
                );
                await flushPromises();
                expect(settled).toBe(true);
                await expect(running).resolves.toEqual(
                    summaryOf({ merged: 1 })
                );

                expect(useLanguage).toHaveBeenCalledWith('en');
                expect(useLanguage).toHaveBeenCalledTimes(1);
                expect(jest.getTimerCount()).toBe(0);
            } finally {
                jest.runOnlyPendingTimers();
                await flushPromises();
                jest.useRealTimers();
            }
        });

        it('leaves no 3 s wait behind when the language cannot switch', async () => {
            jest.useFakeTimers();
            try {
                const injector = configure([m3u], [m3u]);
                restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
                // A switch that throws. The real one resolves even when its
                // files fail to load (the texts keep the previous language):
                // this only guards the catch around it.
                useLanguage.mockRejectedValue(new Error('No locale data.'));

                let settled = false;
                const running = importBackupText(injector, BACKUP).then(
                    (summary) => {
                        settled = true;
                        return summary;
                    }
                );
                await flushPromises();
                expect(settled).toBe(true);
                await expect(running).resolves.toEqual(
                    summaryOf({ merged: 1 })
                );

                expect(useLanguage).toHaveBeenCalledWith('en');
                expect(useLanguage).toHaveBeenCalledTimes(1);
                expect(jest.getTimerCount()).toBe(0);
            } finally {
                jest.runOnlyPendingTimers();
                await flushPromises();
                jest.useRealTimers();
            }
        });

        it('gives its result once a slow language shows, its 3 s wait erased', async () => {
            jest.useFakeTimers();
            try {
                const injector = configure([m3u], [m3u]);
                restoringLanguage(Language.ENGLISH, summaryOf({ merged: 1 }));
                useLanguage.mockImplementation(
                    () =>
                        new Promise<void>((resolve) => setTimeout(resolve, 10))
                );
                let settled = false;
                const running = importBackupText(injector, BACKUP).then(
                    (summary) => {
                        settled = true;
                        return summary;
                    }
                );
                await flushPromises();
                expect(useLanguage).toHaveBeenCalledWith('en');
                expect(useLanguage).toHaveBeenCalledTimes(1);
                // Two timers: the slow language's 10 ms, and the restore's
                // 3 s bound.
                expect(jest.getTimerCount()).toBe(2);
                expect(settled).toBe(false);

                jest.advanceTimersByTime(10);
                await flushPromises();
                expect(settled).toBe(true);
                expect(jest.getTimerCount()).toBe(0);
                await expect(running).resolves.toEqual(
                    summaryOf({ merged: 1 })
                );
            } finally {
                jest.runOnlyPendingTimers();
                await flushPromises();
                jest.useRealTimers();
            }
        });
    });
});

describe('importBackupText', () => {
    it('reloads the source list only when the file changed something', async () => {
        const importBackup = jest
            .fn<
                ReturnType<PlaylistBackupService['importBackup']>,
                Parameters<PlaylistBackupService['importBackup']>
            >()
            .mockResolvedValue(summaryOf({ skipped: 1 }));
        const reconcile = jest.fn<boolean, []>(() => false);
        const useLanguage = jest.fn<Promise<void>, [string]>(() =>
            Promise.resolve()
        );
        TestBed.configureTestingModule({
            providers: [
                MockProvider(PlaylistBackupService, { importBackup }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: reconcile,
                }),
                {
                    provide: SettingsStore,
                    useValue: settingsHolding(() => Language.FRENCH),
                },
                MockProvider(AppDateLocaleService, { use: useLanguage }),
                provideMockStore(),
            ],
        });
        const store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');

        const summary = await importBackupText(
            TestBed.inject(Injector),
            BACKUP
        );

        expect(summary).toEqual(summaryOf({ skipped: 1 }));
        expect(reconcile).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
        // The file left the language as it was: nothing switches.
        expect(useLanguage).not.toHaveBeenCalled();
    });
});
