import { EnvironmentProviders, Injector, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    type FirebaseBackupFileConnection,
    Language,
    Playlist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MockProvider } from 'ng-mocks';
import { AppDateLocaleService } from '../app-date-locales';
import { PhoneFirebaseService } from '../phone-firebase/phone-firebase.service';
import { restoreBackupText } from './backup-file-import';
import { SettingsBackupFacade } from './settings-backup.facade';
import { SettingsSnackbarService } from './settings-snackbar.service';
import {
    BACKUP_EXPORT_RESULT,
    createElectronStub,
    MatSnackBarStub,
} from './test-stubs/settings-test-harness.stub';
import { settingsHolding } from './test-stubs/settings-store-holding.stub';

describe('SettingsBackupFacade', () => {
    let facade: SettingsBackupFacade;
    let playlistBackupService: PlaylistBackupService;
    const originalElectron = window.electron;
    const scope = globalThis as { AuroraPhone?: unknown };

    /** The component normally supplies a paint frame; tests skip the wait */
    const noWait = () => Promise.resolve();

    function configure(extra: (Provider | EnvironmentProviders)[] = []): void {
        TestBed.configureTestingModule({
            providers: [
                ...extra,
                SettingsBackupFacade,
                SettingsSnackbarService,
                { provide: MatSnackBar, useClass: MatSnackBarStub },
                MockProvider(PlaylistBackupService, {
                    exportBackup: jest
                        .fn()
                        .mockResolvedValue(BACKUP_EXPORT_RESULT),
                    importBackup: jest.fn(),
                }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: jest.fn(),
                }),
                // A restore reads the stored language and may switch it:
                // never the real settings store or language service here.
                {
                    provide: SettingsStore,
                    useValue: settingsHolding(() => Language.FRENCH),
                },
                MockProvider(AppDateLocaleService, {
                    use: jest.fn<Promise<void>, [string]>(() =>
                        Promise.resolve()
                    ),
                }),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [] },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                    ],
                }),
            ],
            imports: [TranslateModule.forRoot()],
        });

        facade = TestBed.inject(SettingsBackupFacade);
        playlistBackupService = TestBed.inject(PlaylistBackupService);
    }

    beforeEach(() => {
        window.electron = createElectronStub();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('in the TV app, neither writes a backup nor says it did', async () => {
        document.documentElement.classList.add('tv-shell');
        try {
            configure();
            expect(facade.supportsExport).toBe(false);
            const notice = jest.spyOn(
                TestBed.inject(SettingsSnackbarService),
                'open'
            );
            await facade.exportData(noWait);
            expect(playlistBackupService.exportBackup).not.toHaveBeenCalled();
            expect(window.electron.saveFileDialog).not.toHaveBeenCalled();
            expect(notice).not.toHaveBeenCalled();
            expect(facade.isExportingData()).toBe(false);
        } finally {
            document.documentElement.classList.remove('tv-shell');
        }
    });

    describe('in the phone app (4.36: SaveFile.java writes the file)', () => {
        type Args = readonly unknown[];
        let told: [order: string, ...args: unknown[]][];
        /** What the app answers to « saveFile », one after the other. */
        let answers: [order: string, ...args: unknown[]][];

        const say = (order: string, ...args: Args) =>
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order, args } })
            );
        const notices = () =>
            (
                TestBed.inject(MatSnackBar) as unknown as MatSnackBarStub
            ).open.mock.calls.map(([words]) => words);

        beforeEach(() => {
            told = [];
            answers = [
                ['fileAsked', true],
                ['fileSaved', true],
            ];
            scope.AuroraPhone = {
                tell: (order: string, ...args: Args) => {
                    told.push([order, ...args]);
                    const said: typeof answers =
                        order === 'filePart' ? [['fileHeard']] : answers;
                    said.forEach((answer, turn) =>
                        setTimeout(() => say(...answer), turn)
                    );
                },
            };
            configure();
        });

        afterEach(() => {
            jest.useRealTimers();
            delete scope.AuroraPhone;
        });

        it('gives the whole backup in pieces the app takes, then says it is done', async () => {
            // Quotes only: each one counts twice in a message.
            const json = `${'"'.repeat(2_400_000)}é😀`;
            (playlistBackupService.exportBackup as jest.Mock).mockResolvedValue(
                { ...BACKUP_EXPORT_RESULT, json }
            );
            expect(facade.supportsExport).toBe(true);

            for (let time = 0; time < 2; time++) {
                told = [];
                await facade.exportData(noWait);
                const pieces = told.slice(0, -1);
                expect(
                    pieces.map(([order, , first]) => [order, first])
                ).toEqual([
                    ['filePart', true],
                    ['filePart', false],
                    ['filePart', false],
                ]);
                expect(pieces.map(([, piece]) => piece).join('') === json).toBe(
                    true
                );
                for (const message of pieces) {
                    expect(JSON.stringify(message).length).toBeLessThan(
                        4 * 1024 * 1024
                    );
                }
                expect(told.at(-1)).toEqual([
                    'saveFile',
                    BACKUP_EXPORT_RESULT.defaultFileName,
                ]);
            }
            expect(notices()).toEqual([
                'SETTINGS.BACKUP_EXPORTED',
                'SETTINGS.BACKUP_EXPORTED',
            ]);
            expect(window.electron.saveFileDialog).not.toHaveBeenCalled();

            // Its Firebase connection is this phone's own, not Electron's.
            const own = {} as FirebaseBackupFileConnection;
            jest.spyOn(
                TestBed.inject(PhoneFirebaseService),
                'connectionForFile'
            ).mockResolvedValue(own);
            const [, , connection] = (
                playlistBackupService.exportBackup as jest.Mock<
                    ReturnType<PlaylistBackupService['exportBackup']>,
                    Parameters<PlaylistBackupService['exportBackup']>
                >
            ).mock.calls[0];
            expect(await connection?.()).toBe(own);
        });

        it('stays busy while the window is open, and says nothing when it is closed', async () => {
            // Simulated time: a slow machine ended a real wait before the page
            // listened for the window, and what it said was lost.
            jest.useFakeTimers();
            answers = [['fileAsked', true]];
            const running = facade.exportData(noWait);
            await jest.advanceTimersByTimeAsync(20);
            expect(told.at(-1)?.[0]).toBe('saveFile');
            expect(facade.isBusy()).toBe(true);
            say('fileSaved', null);
            await running;
            expect(facade.isBusy()).toBe(false);
            expect(notices()).toEqual([]);
        });

        it.each<[string, typeof answers]>([
            ['has no window to save a file', [['fileAsked', false]]],
            [
                'could not write it',
                [
                    ['fileAsked', true],
                    ['fileSaved', false],
                ],
            ],
        ])('says it failed when the phone %s', async (_, said) => {
            answers = said;
            await facade.exportData(noWait);
            expect(notices()).toEqual(['SETTINGS.BACKUP_EXPORT_FAILED']);
            expect(facade.isBusy()).toBe(false);
        });

        it('says it failed in an app older than the page, which never answers', async () => {
            jest.useFakeTimers();
            scope.AuroraPhone = { tell: jest.fn() };
            const running = facade.exportData(noWait);
            await jest.advanceTimersByTimeAsync(3000);
            await running;
            expect(notices()).toEqual(['SETTINGS.BACKUP_EXPORT_FAILED']);
            expect(facade.isBusy()).toBe(false);
        });
    });

    it('shows an export busy state until the backup file has been written', async () => {
        configure();
        let resolveExport: (value: typeof BACKUP_EXPORT_RESULT) => void = () =>
            undefined;
        (playlistBackupService.exportBackup as jest.Mock).mockReturnValueOnce(
            new Promise((resolve) => {
                resolveExport = resolve;
            })
        );

        const exportPromise = facade.exportData(noWait);

        expect(facade.isExportingData()).toBe(true);

        resolveExport(BACKUP_EXPORT_RESULT);
        await exportPromise;

        expect(window.electron.saveFileDialog).toHaveBeenCalledWith(
            BACKUP_EXPORT_RESULT.defaultFileName,
            [
                {
                    extensions: ['json'],
                    name: 'JSON',
                },
            ]
        );
        expect(window.electron.writeFile).toHaveBeenCalledWith(
            '/tmp/backup.json',
            '{}'
        );
        expect(facade.isExportingData()).toBe(false);
    });

    it('blocks import while the save dialog is open and treats cancellation as a no-op', async () => {
        configure();
        let cancelSave!: (path: string | null) => void;
        jest.spyOn(window.electron, 'saveFileDialog').mockImplementation(
            () =>
                new Promise((resolve) => {
                    cancelSave = resolve;
                })
        );
        const create = jest.spyOn(document, 'createElement');
        const running = facade.exportData(noWait);
        // Wait for the asynchronous backup read to reach the native dialog.
        while (!cancelSave) await Promise.resolve();
        facade.importData(jest.fn());
        expect(create).not.toHaveBeenCalled();
        cancelSave(null);
        await running;
        expect(facade.isBusy()).toBe(false);
        expect(window.electron.writeFile).not.toHaveBeenCalled();
        expect(
            (TestBed.inject(MatSnackBar) as unknown as MatSnackBarStub).open
        ).not.toHaveBeenCalled();
        create.mockRestore();
    });

    it('falls back to browser backup download when desktop file-save preload is incomplete', async () => {
        const saveFileDialog = jest.fn().mockResolvedValue('/tmp/backup.json');
        window.electron = {
            platform: 'linux',
            saveFileDialog,
        } as unknown as typeof window.electron;
        configure();

        const createObjectURL = jest.fn().mockReturnValue('blob:backup');
        const revokeObjectURL = jest.fn();
        const originalCreateObjectURL = window.URL.createObjectURL;
        const originalRevokeObjectURL = window.URL.revokeObjectURL;
        Object.defineProperty(window.URL, 'createObjectURL', {
            configurable: true,
            value: createObjectURL,
        });
        Object.defineProperty(window.URL, 'revokeObjectURL', {
            configurable: true,
            value: revokeObjectURL,
        });
        const clickSpy = jest
            .spyOn(HTMLAnchorElement.prototype, 'click')
            .mockImplementation();

        try {
            await facade.exportData(noWait);

            expect(saveFileDialog).not.toHaveBeenCalled();
            expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
            expect(clickSpy).toHaveBeenCalled();
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:backup');
        } finally {
            clickSpy.mockRestore();
            Object.defineProperty(window.URL, 'createObjectURL', {
                configurable: true,
                value: originalCreateObjectURL,
            });
            Object.defineProperty(window.URL, 'revokeObjectURL', {
                configurable: true,
                value: originalRevokeObjectURL,
            });
        }
    });

    it('reports a failed export and clears the busy state', async () => {
        configure();
        (playlistBackupService.exportBackup as jest.Mock).mockRejectedValueOnce(
            new Error('disk full')
        );
        jest.spyOn(console, 'error').mockImplementation();
        const snackBar = TestBed.inject(
            MatSnackBar
        ) as unknown as MatSnackBarStub;

        await facade.exportData(noWait);

        expect(facade.isExportingData()).toBe(false);
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.BACKUP_EXPORT_FAILED',
            'CLOSE',
            expect.objectContaining({
                duration: 10000,
                panelClass: ['settings-snackbar', 'settings-snackbar--error'],
            })
        );
    });

    it('reconciles a pending Xtream restore before completing an import', async () => {
        configure();
        const input = document.createElement('input');
        const file = {
            text: jest.fn().mockResolvedValue('{}'),
        } as unknown as File;
        Object.defineProperty(input, 'files', { value: [file] });
        const addEventListener = jest.spyOn(input, 'addEventListener');
        jest.spyOn(input, 'click').mockImplementation();
        const summary: PlaylistBackupImportSummary = {
            imported: 0,
            merged: 0,
            skipped: 0,
            failed: 1,
            errors: ['pending restore state could not be consumed'],
        };
        (playlistBackupService.importBackup as jest.Mock).mockResolvedValue(
            summary
        );
        const onImported = jest.fn();
        const xtreamStore = TestBed.inject(XtreamStore);
        const getSettings = jest.spyOn(
            TestBed.inject(SettingsStore),
            'getSettings'
        );
        const createElement = jest
            .spyOn(document, 'createElement')
            .mockReturnValue(input);

        try {
            facade.importData(onImported);
            const changeListener = addEventListener.mock.calls.find(
                ([type]) => type === 'change'
            )?.[1] as (event: Event) => Promise<void>;
            await changeListener({ target: input } as unknown as Event);

            expect(facade.importSummary()).toEqual(summary);
            expect(
                xtreamStore.reconcilePendingRestoreBlock
            ).toHaveBeenCalledTimes(1);
            expect(onImported).toHaveBeenCalledTimes(1);
            expect(
                (xtreamStore.reconcilePendingRestoreBlock as jest.Mock).mock
                    .invocationCallOrder[0]
            ).toBeLessThan(onImported.mock.invocationCallOrder[0]);
            // The restore went through the two fakes: never the real language
            // service or settings store.
            expect(
                TestBed.inject(AppDateLocaleService).use
            ).not.toHaveBeenCalled();
            expect(Object.keys(TestBed.inject(SettingsStore))).toEqual([
                'getSettings',
            ]);
            // Read before the import and after it, for the language switch.
            expect(getSettings).toHaveBeenCalledTimes(2);
        } finally {
            createElement.mockRestore();
        }
    });

    // Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma save il remet mon
    // compte mais je n'ai pas les vitrines ect […] alors quil doit se faire
    // direct quand je met ma save ».
    describe('after every account was deleted', () => {
        const xtream = {
            _id: 'restored-xtream',
            title: 'Mon compte',
            serverUrl: 'http://provider.test',
        } as Playlist;
        const m3u = { _id: 'kept-m3u', title: 'Ma liste' } as Playlist;
        /** What PlaylistsService.getAllData gives: the saved sources. */
        type SavedSources = ReturnType<PlaylistsService['getAllData']>;

        async function importWith(
            saved: Playlist[],
            {
                pc = true,
                // The reloaded list: the M3U first, the Xtream account after it.
                listed = [m3u, xtream],
            }: { pc?: boolean; listed?: PlaylistMeta[] } = {}
        ) {
            configure([
                provideRouter([]),
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllData: jest.fn<SavedSources, []>(() => of(saved)),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: pc },
                },
            ]);
            const store = TestBed.inject(MockStore);
            store.overrideSelector(selectAllPlaylistsMeta, listed);
            store.refreshState();
            const navigate = jest
                .spyOn(TestBed.inject(Router), 'navigate')
                .mockResolvedValue(true);
            const input = document.createElement('input');
            const file = {
                text: jest.fn().mockResolvedValue('{}'),
            } as unknown as File;
            Object.defineProperty(input, 'files', { value: [file] });
            const addEventListener = jest.spyOn(input, 'addEventListener');
            const createElement = jest
                .spyOn(document, 'createElement')
                .mockReturnValue(input);
            jest.spyOn(input, 'click').mockImplementation();
            (playlistBackupService.importBackup as jest.Mock).mockResolvedValue(
                {
                    imported: 2,
                    merged: 0,
                    skipped: 0,
                    failed: 0,
                    errors: [],
                }
            );

            try {
                facade.importData(jest.fn());
                const changeListener = addEventListener.mock.calls.find(
                    ([type]) => type === 'change'
                )?.[1] as (event: Event) => Promise<void>;
                await changeListener({ target: input } as unknown as Event);
                for (let i = 0; i < 10; i++) await Promise.resolve();
            } finally {
                createElement.mockRestore();
            }
            return navigate;
        }

        it('opens the restored Xtream account at once, so its catalog imports with the restore', async () => {
            const navigate = await importWith([]);

            expect(facade.importSummary()?.imported).toBe(2);
            expect(navigate).toHaveBeenCalledTimes(1);
            expect(navigate).toHaveBeenCalledWith([
                '/workspace',
                'xtreams',
                'restored-xtream',
                'vod',
            ]);
        });

        it('stays in Settings when sources were already saved', async () => {
            const navigate = await importWith([m3u]);

            expect(facade.importSummary()?.imported).toBe(2);
            expect(navigate).not.toHaveBeenCalled();
        });

        it('stays in Settings in the browser, where no catalog is stored to prepare', async () => {
            const navigate = await importWith([], { pc: false });

            expect(facade.importSummary()?.imported).toBe(2);
            expect(navigate).not.toHaveBeenCalled();
        });

        it('stays in Settings when only an M3U list came back', async () => {
            const navigate = await importWith([], { listed: [m3u] });

            expect(facade.importSummary()?.imported).toBe(2);
            expect(navigate).not.toHaveBeenCalled();
        });

        it('opens no source when a Settings restore follows one still running on an empty app', async () => {
            let restored = false;
            configure([
                provideRouter([]),
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllData: jest.fn<SavedSources, []>(() =>
                            of(restored ? [xtream] : [])
                        ),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
            ]);
            const store = TestBed.inject(MockStore);
            store.overrideSelector(selectAllPlaylistsMeta, [m3u, xtream]);
            store.refreshState();
            const navigate = jest
                .spyOn(TestBed.inject(Router), 'navigate')
                .mockResolvedValue(true);
            const input = document.createElement('input');
            const file = {
                text: jest.fn().mockResolvedValue('{}'),
            } as unknown as File;
            Object.defineProperty(input, 'files', { value: [file] });
            const addEventListener = jest.spyOn(input, 'addEventListener');
            const createElement = jest
                .spyOn(document, 'createElement')
                .mockReturnValue(input);
            jest.spyOn(input, 'click').mockImplementation();
            const summary: PlaylistBackupImportSummary = {
                imported: 1,
                merged: 0,
                skipped: 0,
                failed: 0,
                errors: [],
            };
            // The drop's import, held until the test ends it; it brings back
            // another summary than Settings' restore, to tell them apart.
            let release: () => void = () => undefined;
            const held = new Promise<typeof summary>((resolve) => {
                release = () => {
                    restored = true;
                    resolve({ ...summary, imported: 2 });
                };
            });
            (playlistBackupService.importBackup as jest.Mock)
                .mockReturnValueOnce(held)
                .mockResolvedValue(summary);
            try {
                // A restore already running: a file dropped on the workspace.
                const first = restoreBackupText(TestBed.inject(Injector), '{}');
                await new Promise((done) => setTimeout(done, 0));
                expect(
                    playlistBackupService.importBackup
                ).toHaveBeenCalledTimes(1);

                facade.importData(jest.fn());
                const changeListener = addEventListener.mock.calls.find(
                    ([type]) => type === 'change'
                )?.[1] as (event: Event) => Promise<void>;
                // A summary left from an earlier import: Settings' restore
                // clears it when it starts, then shows nothing until its turn.
                facade.importSummary.set({ ...summary, imported: 9 });
                const importing = changeListener({
                    target: input,
                } as unknown as Event);
                await new Promise((done) => setTimeout(done, 0));
                // Settings' restore waits its turn: no second import yet.
                expect(
                    playlistBackupService.importBackup
                ).toHaveBeenCalledTimes(1);
                expect(facade.importSummary()).toBeNull();
                release();
                await Promise.all([first, importing]);
                for (let i = 0; i < 10; i++) await Promise.resolve();

                expect((await first).freshInstall).toBe(true);
                expect((await first).summary.imported).toBe(2);
                expect(
                    playlistBackupService.importBackup
                ).toHaveBeenCalledTimes(2);
                expect(facade.importSummary()?.imported).toBe(1);
                expect(navigate).not.toHaveBeenCalled();
            } finally {
                release();
                createElement.mockRestore();
            }
        });
    });

    it('keeps import busy through file reading and blocks another import or export', async () => {
        configure();
        const input = document.createElement('input');
        let finishRead!: (text: string) => void;
        const file = {
            text: () =>
                new Promise<string>((resolve) => {
                    finishRead = resolve;
                }),
        };
        Object.defineProperty(input, 'files', { value: [file] });
        const listeners = jest.spyOn(input, 'addEventListener');
        const create = jest
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        jest.spyOn(input, 'click').mockImplementation();
        (playlistBackupService.importBackup as jest.Mock).mockResolvedValue({
            imported: 1,
            merged: 0,
            skipped: 0,
            failed: 0,
            errors: [],
        });
        try {
            facade.importData(jest.fn());
            const change = listeners.mock.calls.find(
                ([name]) => name === 'change'
            )?.[1] as (event: Event) => Promise<void>;
            const running = change({ target: input } as unknown as Event);
            facade.importData(jest.fn());
            await facade.exportData(noWait);
            expect(create).toHaveBeenCalledTimes(1);
            expect(playlistBackupService.exportBackup).not.toHaveBeenCalled();
            expect(
                (
                    facade as unknown as { isImportingData: () => boolean }
                ).isImportingData()
            ).toBe(true);
            finishRead('{}');
            await running;
            expect(
                (
                    facade as unknown as { isImportingData: () => boolean }
                ).isImportingData()
            ).toBe(false);
        } finally {
            create.mockRestore();
        }
    });

    it.each([false, true])(
        'waits for source loading and rendering before returning focus (focus moved: %s)',
        async (moved) => {
            configure();
            const store = TestBed.inject(MockStore);
            const ready = store.overrideSelector(
                selectPlaylistsLoadingFlag,
                false
            );
            const trigger = document.createElement('button');
            const other = document.createElement('button');
            document.body.append(trigger, other);
            trigger.focus();
            const input = document.createElement('input');
            Object.defineProperty(input, 'files', {
                value: [{ text: () => Promise.resolve('{}') }],
            });
            const listeners = jest.spyOn(input, 'addEventListener');
            const create = jest
                .spyOn(document, 'createElement')
                .mockReturnValue(input);
            jest.spyOn(input, 'click').mockImplementation();
            (playlistBackupService.importBackup as jest.Mock).mockResolvedValue(
                { imported: 1, merged: 0, skipped: 0, failed: 0, errors: [] }
            );
            try {
                facade.importData(jest.fn());
                trigger.disabled = true;
                other.focus();
                other.blur();
                const change = listeners.mock.calls.find(
                    ([name]) => name === 'change'
                )?.[1] as (event: Event) => Promise<void>;
                await change({ target: input } as unknown as Event);
                await new Promise<void>((done) =>
                    requestAnimationFrame(() => done())
                );
                expect(document.activeElement).not.toBe(trigger);
                trigger.disabled = false;
                if (moved) other.focus();
                ready.setResult(true);
                store.refreshState();
                TestBed.tick();
                expect(document.activeElement).toBe(moved ? other : trigger);
            } finally {
                create.mockRestore();
                trigger.remove();
                other.remove();
            }
        }
    );

    it('does not disclose file or storage contents when an import fails', async () => {
        configure();
        const input = document.createElement('input');
        Object.defineProperty(input, 'files', {
            value: [
                {
                    text: () =>
                        Promise.reject(new Error('private-fixture-value')),
                },
            ],
        });
        const listeners = jest.spyOn(input, 'addEventListener');
        const create = jest
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        jest.spyOn(input, 'click').mockImplementation();
        const log = jest.spyOn(console, 'error').mockImplementation();
        try {
            facade.importData(jest.fn());
            const change = listeners.mock.calls.find(
                ([name]) => name === 'change'
            )?.[1] as (event: Event) => Promise<void>;
            await change({ target: input } as unknown as Event);
            const snack = TestBed.inject(
                MatSnackBar
            ) as unknown as MatSnackBarStub;
            expect(JSON.stringify(snack.open.mock.calls)).not.toContain(
                'private-fixture-value'
            );
            expect(JSON.stringify(log.mock.calls)).not.toContain(
                'private-fixture-value'
            );
        } finally {
            create.mockRestore();
            log.mockRestore();
        }
    });
});
