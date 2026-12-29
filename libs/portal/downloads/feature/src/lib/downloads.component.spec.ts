import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    ActivatedRoute,
    convertToParamMap,
    type ParamMap,
    Router,
} from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    type DownloadItem,
    DownloadsService,
    PlaylistsService,
} from '@iptvnator/services';
import {
    CATALOG_LIST_SEARCH,
    type CatalogListSearch,
    PORTAL_SHELL_ACTIONS,
    PortalCollectionContextService,
} from '@iptvnator/portal/shared/util';
import type {
    PlaylistMeta,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { BehaviorSubject, NEVER, type Observable, Subject } from 'rxjs';
import { DownloadLibraryNavigationService } from './download-library-navigation.service';
import type { DownloadActionResult } from './download-actions';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadRelocationActionsService } from './download-relocation-actions.service';
import type { DownloadSeriesCardViewModel } from './download-manager.viewmodel';
import { DownloadsComponent } from './downloads.component';
import { LIBRARY_RESCAN_MIN_MS } from './library/library-rescan';
import { deferred, download } from './testing/download-item.fixture';
import { registerFilesTabCases } from './testing/downloads-files-tab.cases';
import { registerOpeningCases } from './testing/downloads-opening.cases';
import { registerRelocationCases } from './testing/downloads-relocation.cases';
import type { ThroughputPanelData } from './throughput/download-throughput-panel.component';

interface ConfirmConfig {
    readonly confirmLabel?: string;
    readonly cancelLabel?: string;
    readonly title: string;
    readonly message: string;
    readonly onConfirm: () => Promise<void> | void;
}

interface ExpectedDownloadsComponent {
    readonly categories: () => readonly XtreamCategory[];
    readonly model: () => {
        readonly active: readonly { readonly item: DownloadItem }[];
        readonly disk: readonly unknown[];
        readonly activeCount: number;
        readonly trackedBytes: number;
    };
    readonly pendingIds: () => ReadonlySet<number>;
    readonly tab: () => 'active' | 'disk';
    chooseTab(tab: 'active' | 'disk'): void;
    clearFinished(): void;
    openDownloadedSeries(group: DownloadSeriesCardViewModel): void;
    openOfflineDetail(item: DownloadItem): void;
    openInLibrary(item: DownloadItem): Promise<void>;
    runAction(action: {
        readonly type: string;
        readonly item: DownloadItem;
    }): Promise<DownloadActionResult> | void;
    setFilter(filter: string): void;
}

function playlist(id: string, title: string): PlaylistMeta {
    return { _id: id, title } as PlaylistMeta;
}

describe('DownloadsComponent', () => {
    let fixture: ComponentFixture<DownloadsComponent>;
    let component: ExpectedDownloadsComponent;
    let downloads: ReturnType<typeof signal<DownloadItem[]>>;
    let routeParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let activatedRoute: {
        readonly paramMap: Observable<ParamMap>;
        readonly queryParamMap: Observable<ParamMap>;
        readonly snapshot: {
            readonly params: Record<string, string>;
            readonly paramMap: ReturnType<typeof convertToParamMap>;
            readonly queryParamMap: ReturnType<typeof convertToParamMap>;
        };
    };
    let router: { url: string; navigate: jest.Mock };
    let collectionContext: PortalCollectionContextService;
    let dialogConfigs: ConfirmConfig[];
    let dialogActionListener:
        ((action: { type: string; item: DownloadItem }) => void) | undefined;
    let dialogClosed: Subject<boolean | undefined>;
    let dialogActionUnsubscribe: jest.Mock;
    let dialogSetInput: jest.Mock;
    let dialogClose: jest.Mock;
    let downloadsService: {
        readonly downloads: typeof downloads;
        readonly downloadFolder: ReturnType<typeof signal<string>>;
        readonly isAvailable: ReturnType<typeof signal<boolean>>;
        readonly isLoadingDownloads: ReturnType<typeof signal<boolean>>;
        readonly hasLoadedDownloads: ReturnType<typeof signal<boolean>>;
        readonly hasAuthoritativeDownloadList: ReturnType<
            typeof signal<boolean>
        >;
        readonly activeCount: ReturnType<typeof computed<number>>;
        loadDownloads: jest.Mock;
        cancelDownload: jest.Mock;
        pauseDownload: jest.Mock;
        redownloadMissing: jest.Mock;
        resumeDownload: jest.Mock;
        retryDownload: jest.Mock;
        removeDownload: jest.Mock;
        playDownload: jest.Mock;
        revealFile: jest.Mock;
        selectFolder: jest.Mock;
        clearCompleted: jest.Mock;
        readonly retryTimes: ReturnType<typeof signal<Map<number, number>>>;
        readonly throughput: {
            readonly snapshot: typeof throughputSnapshot;
            readonly line: jest.Mock;
        };
    };
    let throughputSnapshot: ReturnType<typeof signal<ThroughputPanelData>>;
    let navigation: {
        canOpen: jest.Mock;
        open: jest.Mock;
    };
    let snackBar: { open: jest.Mock };
    let matDialog: { open: jest.Mock };
    /** What the shell lends a page built after it is set; none by default. */
    let listSearch: CatalogListSearch | null;

    const success = async () => ({ success: true });
    const root = () => fixture.nativeElement as HTMLElement;
    const byTestId = (id: string) =>
        root().querySelector<HTMLElement>(`[data-test-id="${id}"]`);

    beforeEach(async () => {
        listSearch = null;
        downloads = signal<DownloadItem[]>([]);
        throughputSnapshot = signal<ThroughputPanelData>({
            rate: 0,
            busy: false,
            activeCount: 0,
            history: [],
            capacity: 180,
            sessionBytes: 0,
            record: 0,
        });
        routeParams = new BehaviorSubject(convertToParamMap({}));
        queryParams = new BehaviorSubject(convertToParamMap({}));
        activatedRoute = {
            paramMap: routeParams.asObservable(),
            queryParamMap: queryParams.asObservable(),
            snapshot: {
                params: {},
                paramMap: convertToParamMap({}),
                queryParamMap: convertToParamMap({}),
            },
        };
        router = {
            url: '/workspace/downloads?q=signal',
            navigate: jest.fn(async () => true),
        };
        dialogConfigs = [];
        dialogClosed = new Subject<boolean | undefined>();
        dialogActionUnsubscribe = jest.fn();
        dialogSetInput = jest.fn();
        dialogClose = jest.fn();
        dialogActionListener = undefined;
        snackBar = { open: jest.fn() };
        navigation = {
            canOpen: jest.fn(() => true),
            open: jest.fn(async () => true),
        };
        matDialog = {
            open: jest.fn(() => ({
                componentRef: { setInput: dialogSetInput },
                componentInstance: {
                    itemAction: {
                        subscribe: jest.fn(
                            (
                                listener: (action: {
                                    type: string;
                                    item: DownloadItem;
                                }) => void
                            ) => {
                                dialogActionListener = listener;
                                return {
                                    unsubscribe: dialogActionUnsubscribe,
                                };
                            }
                        ),
                    },
                },
                close: dialogClose,
                afterClosed: () => dialogClosed.asObservable(),
            })),
        };
        downloadsService = {
            downloads,
            downloadFolder: signal('/downloads'),
            isAvailable: signal(true),
            isLoadingDownloads: signal(false),
            hasLoadedDownloads: signal(true),
            hasAuthoritativeDownloadList: signal(true),
            activeCount: computed(
                () =>
                    downloads().filter(
                        ({ status }) =>
                            status === 'queued' || status === 'downloading'
                    ).length
            ),
            loadDownloads: jest.fn(async () => undefined),
            cancelDownload: jest.fn(success),
            pauseDownload: jest.fn(success),
            redownloadMissing: jest.fn(success),
            resumeDownload: jest.fn(success),
            retryDownload: jest.fn(success),
            removeDownload: jest.fn(success),
            playDownload: jest.fn(success),
            revealFile: jest.fn(success),
            selectFolder: jest.fn(async () => '/downloads'),
            clearCompleted: jest.fn(success),
            retryTimes: signal(new Map()),
            throughput: {
                snapshot: throughputSnapshot,
                line: jest.fn(() => ({ rate: 0, remainingSeconds: null })),
            },
        };

        await TestBed.configureTestingModule({
            imports: [
                DownloadsComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: ActivatedRoute, useValue: activatedRoute },
                { provide: Router, useValue: router },
                { provide: DownloadsService, useValue: downloadsService },
                // The accounts come from the app's store: asked, the database
                // would never answer here.
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: jest.fn(() => NEVER) },
                },
                provideMockStore({
                    selectors: [
                        {
                            selector: selectAllPlaylistsMeta,
                            value: [
                                playlist('playlist-a', 'Alpha source'),
                                playlist('playlist-b', 'Beta source'),
                            ],
                        },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                        { selector: selectPlaylistsLoadFailed, value: false },
                    ],
                }),
                {
                    provide: DialogService,
                    useValue: {
                        openConfirmDialog: (config: ConfirmConfig) =>
                            dialogConfigs.push(config),
                    },
                },
                { provide: MatDialog, useValue: matDialog },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: PORTAL_SHELL_ACTIONS,
                    useValue: { openAddPlaylistDialog: jest.fn() },
                },
                PortalCollectionContextService,
            ],
        })
            .overrideComponent(DownloadsComponent, {
                set: {
                    providers: [
                        {
                            provide: DownloadLibraryNavigationService,
                            useValue: navigation,
                        },
                        { provide: MatDialog, useValue: matDialog },
                        {
                            provide: CATALOG_LIST_SEARCH,
                            useFactory: () => listSearch,
                        },
                        DownloadManagerActionsService,
                        DownloadRelocationActionsService,
                    ],
                },
            })
            .compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            CLOSE: 'Close',
            DOWNLOADS: {
                TITLE: 'Downloads',
                RECOVERY: {
                    TITLE: 'File recovery needed',
                    MESSAGE:
                        'Recover any needed content at {{path}}, remove that recovery copy, then try again.',
                    COPY_PATH: 'Copy recovery path',
                },
                CHANGE_FOLDER: 'Change folder',
                SPACE: { FREE: '{{size}} free' },
                CLEAR_FINISHED: 'Clear finished',
                FILTER: {
                    LABEL: 'Filter downloads',
                    ALL: 'All',
                    MOVIES: 'Movies',
                    SERIES: 'Series',
                    IN_PROGRESS: 'In progress',
                },
                REMOVE_COMPLETED_DIALOG: {
                    TITLE: 'Remove from the list?',
                    MESSAGE:
                        'The file is no longer on the disk: only its row leaves the list.',
                },
                REMOVE_PARTIAL_DIALOG: {
                    TITLE: 'Remove partial download?',
                    MESSAGE: 'Retained partial download data will be deleted.',
                },
                CLEAR_FINISHED_DIALOG: {
                    TITLE: 'Clear finished downloads?',
                    MESSAGE:
                        'Completed files remain; retained partial data is deleted.',
                },
                ACTION_FAILED: 'Action failed',
                FILE_NOT_FOUND: 'File not found',
                FILE_ACTION_ERROR: 'File action failed',
                DOWNLOAD_AGAIN: 'Download again',
                STATUS: {
                    FILE_MISSING: 'File missing',
                    FILE_NOT_FOUND: 'File not found',
                },
                ARIA: {
                    DOWNLOAD_AGAIN: 'Download {{title}} again',
                },
                SOURCE_PLAYLIST_MISSING: 'Source playlist missing',
                URL_COPIED: 'URL copied',
                URL_COPY_FAILED: 'URL copy failed',
                REMOVE_FROM_MANAGER: 'Remove from manager',
                PLAY: 'Play',
            },
            CHANNELS: { LOADING: 'Loading' },
            WORKSPACE: {
                SHELL: {
                    GO_TO_SOURCES: 'Go to sources',
                    GO_TO_DASHBOARD: 'Go to dashboard',
                },
            },
            HOME: { PLAYLISTS: { ADD_YOUR_FIRST: 'Add playlist' } },
        });
        translate.use('en');

        collectionContext = TestBed.inject(PortalCollectionContextService);
        fixture = TestBed.createComponent(DownloadsComponent);
        component =
            fixture.componentInstance as unknown as ExpectedDownloadsComponent;
        fixture.detectChanges();
        TestBed.flushEffects();
    });

    afterEach(() => {
        fixture?.destroy();
        dialogClosed.complete();
    });

    it('loads the authoritative global list without a playlist argument', () => {
        expect(downloadsService.loadDownloads).toHaveBeenCalledTimes(1);
        expect(downloadsService.loadDownloads).toHaveBeenCalledWith();
    });

    // Hugo, 17 Nov 2026 at 03:37: « un graphe de ta connexion […] combien de
    // Mo tu fais par seconde […] ça fait partie de l'écran téléchargement ».
    it('shows the live throughput under the title, fed by the service', () => {
        const panel = () =>
            fixture.nativeElement.querySelector(
                'app-download-throughput-panel [data-test-id="downloads-throughput"]'
            ) as HTMLElement | null;
        expect(panel()?.classList.contains('throughput--idle')).toBe(true);

        throughputSnapshot.set({
            ...throughputSnapshot(),
            rate: 2 * 1024 ** 2,
            busy: true,
            activeCount: 1,
            history: [1, 2],
        });
        fixture.detectChanges();

        expect(panel()?.classList.contains('throughput--idle')).toBe(false);
        expect(
            panel()?.querySelector('[data-test-id="throughput-sparkline-line"]')
        ).not.toBeNull();

        downloadsService.isAvailable.set(false);
        fixture.detectChanges();
        expect(panel()).toBeNull();
    });

    it('gives each running card its live rate from the service', () => {
        const running = download(61, { status: 'downloading' });
        downloadsService.throughput.line.mockReturnValue({
            rate: 3 * 1024 ** 2,
            remainingSeconds: 90,
        });
        downloads.set([running, download(62, { status: 'paused' })]);
        fixture.detectChanges();

        const card = fixture.nativeElement.querySelector(
            '[data-test-id="download-queue-item-61"]'
        ) as HTMLElement;
        expect(
            card.querySelector(
                '.download-queue__speed [data-test-id="download-rate"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '.download-queue__speed [data-test-id="download-remaining"]'
            )
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="download-queue-item-62"] .download-queue__speed'
            )
        ).toBeNull();
        expect(downloadsService.throughput.line).toHaveBeenCalledWith(
            expect.objectContaining({ id: 61 })
        );
    });

    it('says beside the folder what its disk has free, at once when opened again, and warns under 10 GB (idea 132)', async () => {
        const free = () => {
            const shown = byTestId('downloads-free-space');
            const low = shown?.classList.contains('is-low') ? ' LOW' : '';
            return shown && shown.textContent?.trim() + low;
        };
        // The web version, or an older Electron: nobody answers.
        const seen = [free()];
        const bridge = window as unknown as { electron?: unknown };
        const before = bridge.electron;
        const GB = 1024 ** 3;
        const disks: Record<string, number | null> = {
            '/films': 349.6 * GB,
            '/usb': 10 * GB - 1,
            '/unplugged': null,
        };
        bridge.electron = {
            downloadsDiskSpace: async () => ({
                freeBytes: disks[downloadsService.downloadFolder()],
            }),
        };
        // The page opened again: what its first picture says, before the disk
        // (5-TELECHARGEMENTS-PLACE-LIBRE-DES-LA-1RE-IMAGE-F4: nothing).
        const again: unknown[] = [];
        const reopen = (folder: string) => {
            fixture.destroy();
            downloadsService.downloadFolder.set(folder);
            fixture = TestBed.createComponent(DownloadsComponent);
            fixture.detectChanges();
            again.push(free());
        };
        for (const folder of Object.keys(disks)) {
            downloadsService.downloadFolder.set(folder);
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve));
            fixture.detectChanges();
            seen.push(free());
            // Never the figure of the folder last read.
            reopen('/elsewhere');
            reopen(folder);
        }
        bridge.electron = before;
        const text = (words: RegExp) => expect.stringMatching(words);
        const films = text(/^349\.6\s\S+ free$/);
        const low = text(/ free LOW$/);
        expect(seen).toEqual([null, films, low, null]);
        expect(again).toEqual([null, films, null, low, null, null]);
    });

    it('keeps the folder tail visible while exposing the complete path, and changes it within the click', () => {
        const folder = '/Users/viewer/Media/Very Long Folder/Downloads';
        downloadsService.downloadFolder.set(folder);
        fixture.detectChanges();

        const path = fixture.nativeElement.querySelector(
            '.downloads__folder-path'
        ) as HTMLElement;
        expect(path.getAttribute('aria-label')).toBe(folder);
        expect(
            path.querySelector('.downloads__folder-prefix')?.textContent?.trim()
        ).toBe('/Users/viewer/Media/Very Long Folder');
        expect(
            path.querySelector('.downloads__folder-tail')?.textContent?.trim()
        ).toBe('/Downloads');
        expect(byTestId('downloads-folder')?.title).toBe(folder);

        byTestId('downloads-change-folder')?.click();
        expect(downloadsService.selectFolder).toHaveBeenCalledTimes(1);
    });

    it('shapes the loading state as both queue rows and poster cards', () => {
        downloadsService.hasLoadedDownloads.set(false);
        downloadsService.isLoadingDownloads.set(true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelectorAll('.downloads__skeleton-row')
        ).toHaveLength(6);
        expect(
            fixture.nativeElement.querySelectorAll('.downloads__skeleton-card')
        ).toHaveLength(5);
        expect(byTestId('downloads-library-skeleton')).not.toBeNull();
    });

    it('uses the shared cover-grid sizing contract for skeleton cards', () => {
        const styles = readFileSync(
            join(__dirname, 'downloads.component.scss'),
            'utf8'
        );
        const skeletonCardsRule =
            styles.match(/\.downloads__skeleton-cards\s*\{([^}]*)\}/)?.[1] ??
            '';

        expect(skeletonCardsRule).toContain(
            'var(--cover-grid-min-width, 148px)'
        );
        expect(skeletonCardsRule).toContain('var(--cover-gap, 16px)');
        expect(skeletonCardsRule).not.toContain('150px');
    });

    it('derives route scope without mutating the global service signal', () => {
        const globalItems = [
            download(1, { status: 'downloading' }),
            download(2, {
                playlistId: 'playlist-b',
                status: 'downloading',
            }),
        ];
        downloads.set(globalItems);
        routeParams.next(convertToParamMap({ id: 'playlist-a' }));
        fixture.detectChanges();

        expect(component.model().active.map(({ item }) => item.id)).toEqual([
            1,
        ]);
        expect(component.model().activeCount).toBe(1);
        expect(downloadsService.activeCount()).toBe(2);
        expect(downloads()).toBe(globalItems);
    });

    // C125 (Hugo, 24 Nov 2026): the recordings left the app — no
    // « Enregistrements » chip, and the chips and the badge count downloads.
    it('has no Recordings chip, and counts the downloads alone', () => {
        downloads.set([
            download(1),
            download(2, { status: 'downloading' }),
            download(3, { status: 'failed' }),
        ]);
        fixture.detectChanges();

        const chip = (id: string) =>
            component
                .categories()
                .find(({ category_id }) => category_id === id);

        expect(chip('recording')).toBeUndefined();
        // « En cours » lists 2 and 3; the finished 1 is « Sur le disque ».
        expect(chip('all')?.count).toBe(2);
        expect(chip('in-progress')?.count).toBe(1);
        expect(component.model().activeCount).toBe(1);
        expect(byTestId('downloads-filter-recording')).toBeNull();
    });

    it('keeps retained offline downloads visible after the last source is removed', async () => {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, []);
        store.refreshState();
        downloads.set([
            download(4, {
                playlistId: 'removed-playlist',
                title: 'Retained offline movie',
            }),
        ]);
        await fixture.whenStable();
        fixture.detectChanges();

        // Nothing running: the page opens on « Sur le disque », the file in it.
        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('[data-test-id="downloads-disk"]')?.textContent
        ).toContain('Retained offline movie');
        expect(root.querySelector('app-empty-state')).toBeNull();
        expect(
            root.querySelector('[data-test-id="downloads-empty"]')
        ).toBeNull();
        expect(
            root.querySelector('[data-test-id="downloads-tabs"]')
        ).not.toBeNull();
    });

    /*
     * C205 b, C215 a (Hugo, 29 Nov 2026 at 20:41 and 20:48): one
     * « Téléchargements », its tabs « En cours » and « Sur le disque »; the
     * Library page is gone, its old address opens the disk tab.
     */
    describe('the two tabs', () => {
        it('opens on « En cours » while something runs, on « Sur le disque » otherwise, once', async () => {
            downloads.set([
                download(60, { status: 'downloading', title: 'Running' }),
                download(61, { title: 'On the disk' }),
            ]);
            await fixture.whenStable();
            fixture.detectChanges();
            expect(component.tab()).toBe('active');
            expect(
                byTestId('downloads-tab-active')?.getAttribute('aria-selected')
            ).toBe('true');
            expect(byTestId('downloads-tab-active')?.textContent).toContain(
                '1'
            );
            expect(byTestId('downloads-tab-disk')?.textContent).toContain('1');
            expect(byTestId('downloads-panel-active')).not.toBeNull();
            expect(byTestId('downloads-disk')).toBeNull();

            // The tab never moves by itself when the download finishes.
            downloads.set([
                download(60, { title: 'Running' }),
                download(61, { title: 'On the disk' }),
            ]);
            await fixture.whenStable();
            fixture.detectChanges();
            expect(component.tab()).toBe('active');
            expect(byTestId('downloads-active-empty')).not.toBeNull();
        });

        it('opens on « Sur le disque » when nothing runs and a file is there', async () => {
            downloads.set([download(62, { title: 'On the disk' })]);
            await fixture.whenStable();
            fixture.detectChanges();
            expect(component.tab()).toBe('disk');
            expect(
                byTestId('downloads-tab-disk')?.getAttribute('aria-selected')
            ).toBe('true');
            expect(byTestId('downloads-disk')?.textContent).toContain(
                'On the disk'
            );
        });

        it('keeps « Effacer les échoués » to « En cours »', async () => {
            queryParams.next(convertToParamMap({ view: 'disk' }));
            downloads.set([
                download(66, { status: 'failed' }),
                download(67, { title: 'On the disk' }),
            ]);
            await fixture.whenStable();
            fixture.detectChanges();
            expect(byTestId('downloads-clear-finished')).toBeNull();

            queryParams.next(convertToParamMap({ view: 'active' }));
            await fixture.whenStable();
            fixture.detectChanges();
            expect(byTestId('downloads-clear-finished')).not.toBeNull();
        });

        it('chooses a tab by the address, in the same history entry', () => {
            component.chooseTab('disk');

            expect(router.navigate).toHaveBeenCalledWith([], {
                relativeTo: activatedRoute,
                queryParams: { view: 'disk' },
                queryParamsHandling: 'merge',
                replaceUrl: true,
            });
        });

        it('sends the old Library address to « Sur le disque », never to a Library page', async () => {
            queryParams.next(convertToParamMap({ view: 'library' }));
            downloads.set([
                download(63, { status: 'downloading' }),
                download(64, { title: 'On the disk' }),
            ]);
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.tab()).toBe('disk');
            expect(byTestId('downloads-disk')).not.toBeNull();
            expect(router.navigate).toHaveBeenCalledWith([], {
                relativeTo: activatedRoute,
                queryParams: { view: 'disk' },
                queryParamsHandling: 'merge',
                replaceUrl: true,
            });
            expect(root().textContent).not.toContain('Bibliothèque');
        });

        it('lists no file on the disk under « En cours », and says where they are', async () => {
            queryParams.next(convertToParamMap({ view: 'active' }));
            downloads.set([download(65, { title: 'On the disk' })]);
            await fixture.whenStable();
            fixture.detectChanges();

            expect(root().querySelector('app-download-queue')).toBeNull();
            expect(byTestId('downloads-active-empty')).not.toBeNull();
            byTestId('downloads-active-empty-open-disk')?.click();
            expect(router.navigate).toHaveBeenCalledWith(
                [],
                expect.objectContaining({ queryParams: { view: 'disk' } })
            );
        });
    });

    it('combines the shared category and q search in the pure model', () => {
        downloads.set([
            download(1, {
                title: 'Needle movie',
                status: 'downloading',
            }),
            download(2, {
                contentType: 'episode',
                title: 'Needle series - S01E01 - Pilot',
                seriesXtreamId: 20,
                seasonNumber: 1,
                episodeNumber: 1,
                status: 'downloading',
            }),
            download(3, { title: 'Other movie', status: 'downloading' }),
        ]);
        collectionContext.setCategoryId('series');
        queryParams.next(convertToParamMap({ q: 'needle' }));
        fixture.detectChanges();

        expect(component.model().active.map(({ item }) => item.id)).toEqual([
            2,
        ]);
    });

    // The cause held here (5-TELECHARGEMENTS-CHAQUE-LETTRE-F8): the rows read
    // `q`, which the shell writes 0.3 s after the last letter.
    it('filters its rows at each letter of its field, before the address has it', () => {
        fixture.destroy();
        const typed = signal('');
        listSearch = {
            query: typed,
            input: (value) => typed.set(value),
            pageField: signal(true),
        };
        downloads.set([
            download(1, { title: 'Needle movie', status: 'downloading' }),
            download(2, { title: 'Other movie', status: 'downloading' }),
        ]);
        fixture = TestBed.createComponent(DownloadsComponent);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const shown = () =>
            [1, 2].filter((id) =>
                root.querySelector(`[data-test-id="download-queue-item-${id}"]`)
            );
        const type = (letters: string) => {
            const field = root.querySelector(
                '[data-test-id="page-list-search"]'
            ) as HTMLInputElement;
            field.value = letters;
            field.dispatchEvent(new Event('input'));
            fixture.detectChanges();
        };
        expect(shown()).toEqual([1, 2]);

        type('nee');
        expect(shown()).toEqual([1]);
        type('oth ');
        expect(shown()).toEqual([2]);
        type('');
        expect(shown()).toEqual([1, 2]);
    });

    // C125 (Hugo, 24 Nov 2026): an old « Enregistrements » address
    // (`?filter=recording`) opens « En cours » under All, its title
    // « Téléchargements », with nothing of the recordings.
    it('opens an old ?filter=recording address as the downloads under All', () => {
        downloads.set([download(5, { status: 'downloading' })]);
        queryParams.next(convertToParamMap({ filter: 'recording' }));
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;

        expect(component.model().active.map(({ item }) => item.id)).toEqual([
            5,
        ]);
        expect(
            root
                .querySelector('[data-test-id="downloads-filter-all"]')
                ?.classList.contains('is-selected')
        ).toBe(true);
        expect(root.querySelector('#downloads-title')?.textContent).toContain(
            'Downloads'
        );
        expect(root.querySelector('app-download-queue')).not.toBeNull();
        expect(
            root.querySelector(
                'app-recording-queue, app-recording-list, app-recording-library, app-recordings-empty'
            )
        ).toBeNull();
    });

    it('rescans the library: checking while the list reloads, then checked', async () => {
        // The finished files and their rescan live in « Sur le disque ».
        queryParams.next(convertToParamMap({ view: 'disk' }));
        // Open + the tab change (downloads-list-refresh.ts, seen in the exe
        // on 20 Nov 2026: Bibliothèque → Téléchargements kept a deleted
        // file « Lire ») = 2 reads; the rescan makes 3, a second ask none.
        downloads.set([download(6)]);
        fixture.detectChanges();
        const page = component as unknown as {
            rescanState(): string;
            rescanLibrary(): Promise<void>;
        };
        const rescan = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-disk-rescan"]'
            ) as HTMLButtonElement;
        const reload = deferred<undefined>();
        downloadsService.loadDownloads.mockReturnValueOnce(reload.promise);

        rescan().click();
        fixture.detectChanges();
        expect(downloadsService.loadDownloads).toHaveBeenCalledTimes(3);
        expect(page.rescanState()).toBe('busy');
        expect(rescan().getAttribute('aria-busy')).toBe('true');
        // A second ask while checking starts nothing more.
        await page.rescanLibrary();
        expect(downloadsService.loadDownloads).toHaveBeenCalledTimes(3);

        reload.resolve(undefined);
        // The list is long back, but « Checking… » stays readable: a
        // fixed 300 ms, not the constant, so a shorter floor is seen.
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(page.rescanState()).toBe('busy');

        await new Promise((resolve) =>
            setTimeout(resolve, LIBRARY_RESCAN_MIN_MS)
        );
        expect(page.rescanState()).toBe('done');
        fixture.detectChanges();
        expect(rescan().getAttribute('aria-busy')).toBe('false');
    });

    it('does not say the files were checked when the list could not be read', async () => {
        downloadsService.hasAuthoritativeDownloadList.set(false);
        const page = component as unknown as {
            rescanState(): string;
            rescanLibrary(): Promise<void>;
        };

        await page.rescanLibrary();

        expect(page.rescanState()).toBe('idle');

        // A reload that throws is no check either.
        downloadsService.hasAuthoritativeDownloadList.set(true);
        downloadsService.loadDownloads.mockRejectedValueOnce(new Error('disk'));
        await page.rescanLibrary();

        expect(page.rescanState()).toBe('idle');
    });

    it('restores the selected filter from the manager query parameters', () => {
        queryParams.next(
            convertToParamMap({ q: 'northwind', filter: 'series' })
        );
        TestBed.flushEffects();

        expect(collectionContext.selectedCategoryId()).toBe('series');
        expect(component.model().active).toEqual([]);
    });

    it('tells the shell a filter chosen in the page, and stores it in the current history entry for focused-detail Back', () => {
        component.setFilter('movie');
        expect(collectionContext.selectedCategoryId()).toBe('movie');
        TestBed.flushEffects();

        expect(router.navigate).toHaveBeenCalledWith([], {
            relativeTo: activatedRoute,
            queryParams: { filter: 'movie' },
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    });

    it('keeps tracked bytes scoped but independent from search and filter', () => {
        downloads.set([
            download(1, { bytesDownloaded: 10 }),
            download(2, {
                playlistId: 'playlist-b',
                bytesDownloaded: 100,
            }),
            download(3, { bytesDownloaded: 20 }),
        ]);
        routeParams.next(convertToParamMap({ id: 'playlist-a' }));
        collectionContext.setCategoryId('series');
        queryParams.next(convertToParamMap({ q: 'missing' }));
        fixture.detectChanges();

        expect(component.model().trackedBytes).toBe(30);
        expect(component.model().active).toEqual([]);
    });

    const PARTIAL = [
        'Remove partial download?',
        'Retained partial download data will be deleted',
    ] as const;
    it.each([
        ['completed', 'Remove from the list?', 'only its row leaves the list'],
        ['paused', ...PARTIAL],
        ['failed', ...PARTIAL],
        ['canceled', ...PARTIAL],
    ] as const)(
        'uses truthful %s removal confirmation copy',
        async (status, title, message) => {
            // A finished row here is one whose file left the disk: a file
            // still there is « Retirer du disque » (below).
            const item = download(7, {
                status,
                ...(status === 'completed'
                    ? { fileAvailability: 'missing' as const }
                    : {}),
            });

            component.runAction({ type: 'remove', item });

            expect(dialogConfigs).toHaveLength(1);
            expect(dialogConfigs[0]).toEqual(
                expect.objectContaining({ title })
            );
            expect(dialogConfigs[0].message).toContain(message);
            expect(downloadsService.removeDownload).not.toHaveBeenCalled();

            await dialogConfigs[0].onConfirm();
            expect(downloadsService.removeDownload).toHaveBeenCalledWith(7);
        }
    );

    // C214 a (Hugo, 29 Nov 2026 at 20:42): a file on the disk never leaves
    // the list alone — « Retirer » asks to delete it, the row goes with it.
    it('removes a finished file on the disk from the disk, never from the list alone', () => {
        const item = download(8, { status: 'completed' });
        downloads.set([item, download(9, { status: 'completed' })]);

        component.runAction({ type: 'remove', item });

        expect(dialogConfigs).toEqual([]);
        expect(matDialog.open.mock.calls).toMatchObject([
            [
                expect.any(Function),
                { data: { files: [{ title: 'Download 8' }] } },
            ],
        ]);
        expect(downloadsService.removeDownload).not.toHaveBeenCalled();

        // Confirmed, its row is out at once, the disk's answer not yet there
        // (5-SUR-LE-DISQUE-OTER-101MS-F8); the other one stays.
        downloadsService.isAvailable.set(false);
        dialogClosed.next(true);
        expect(component.model().disk).toHaveLength(1);
    });

    it.each(['remove', 'clear'])(
        'shows a persistent recovery dialog with a copyable path on %s',
        async (action) => {
            const recoveryPath = '/downloads/.iptvnator-cleanup-example/entry';
            const result = { success: false, recoveryPath };
            downloadsService.removeDownload.mockResolvedValueOnce(result);
            downloadsService.clearCompleted.mockResolvedValueOnce(result);
            if (action === 'remove')
                component.runAction({
                    type: 'remove',
                    item: download(7, { status: 'failed' }),
                });
            else component.clearFinished();
            await dialogConfigs[0].onConfirm();
            expect(dialogConfigs[1]).toEqual(
                expect.objectContaining({
                    title: 'File recovery needed',
                    message: expect.stringContaining(recoveryPath),
                    confirmLabel: 'Copy recovery path',
                    keepOpenOnConfirm: true,
                    cancelLabel: 'Close',
                })
            );
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(component.pendingIds().size).toBe(0);
            const original = Object.getOwnPropertyDescriptor(
                navigator,
                'clipboard'
            );
            const writeText = jest.fn().mockResolvedValue(undefined);
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText },
            });
            try {
                await dialogConfigs[1].onConfirm();
                expect(writeText).toHaveBeenCalledWith(recoveryPath);
            } finally {
                if (original)
                    Object.defineProperty(navigator, 'clipboard', original);
                else Reflect.deleteProperty(navigator, 'clipboard');
            }
        }
    );

    it('describes both finalized and retained-partial outcomes when clearing, of one source on its route', async () => {
        component.clearFinished();

        expect(dialogConfigs[0]).toEqual(
            expect.objectContaining({
                title: 'Clear finished downloads?',
                message:
                    'Completed files remain; retained partial data is deleted.',
            })
        );

        await dialogConfigs[0].onConfirm();
        expect(downloadsService.clearCompleted).toHaveBeenCalledWith(undefined);

        routeParams.next(convertToParamMap({ id: 'playlist-a' }));
        fixture.detectChanges();
        component.clearFinished();
        await dialogConfigs[1].onConfirm();
        expect(downloadsService.clearCompleted).toHaveBeenLastCalledWith(
            'playlist-a'
        );
    });

    it('holds an item pending until the authoritative operation settles, never dispatched twice', async () => {
        const operation = deferred<{ success: boolean }>();
        downloadsService.pauseDownload.mockReturnValue(operation.promise);
        const item = download(8, { status: 'downloading' });

        const first = component.runAction({ type: 'pause', item });
        expect(component.pendingIds().has(8)).toBe(true);
        const second = component.runAction({ type: 'pause', item });
        expect(downloadsService.pauseDownload).toHaveBeenCalledTimes(1);
        await expect(second).resolves.toBe('ignored');

        operation.resolve({ success: true });
        await expect(first).resolves.toBe('success');
        expect(component.pendingIds().has(8)).toBe(false);
    });

    it('reports operation failures through the existing snackbar path', async () => {
        downloadsService.retryDownload.mockResolvedValueOnce({
            success: false,
            error: 'network offline',
        });

        // « Tout réessayer » (idea 136): one refused, the next one tried.
        const failed = [10, 11].map((id) => download(id, { status: 'failed' }));
        downloads.set(failed);
        fixture.detectChanges();
        byTestId('downloads-retry-all')?.click();
        await fixture.whenStable();
        const tried = downloadsService.retryDownload.mock.calls.flat();
        expect(tried.sort()).toEqual([10, 11]);

        expect(snackBar.open).toHaveBeenCalledWith(
            'Action failed: network offline',
            undefined,
            expect.objectContaining({ duration: 4000 })
        );
    });

    it('moves a recovered missing file from the history into the active queue', async () => {
        const recovery = deferred<{ success: boolean }>();
        const item = download(16, {
            fileAvailability: 'missing',
            title: 'Missing movie',
        });
        downloadsService.redownloadMissing.mockReturnValueOnce(
            recovery.promise
        );
        downloads.set([item]);
        fixture.detectChanges();

        const attention = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLElement>(
            '[data-test-id="downloads-history-section"]'
        );
        const recover = attention?.querySelector<HTMLButtonElement>(
            '[data-test-action="redownload"]'
        );
        expect(attention?.textContent).toContain('File not found');
        expect(recover).not.toBeNull();

        recover?.click();
        fixture.detectChanges();
        expect(downloadsService.redownloadMissing).toHaveBeenCalledWith(16);
        expect(downloadsService.redownloadMissing.mock.calls[0]).toHaveLength(
            1
        );
        expect(component.pendingIds().has(16)).toBe(true);

        recovery.resolve({ success: true });
        await fixture.whenStable();
        downloads.set([
            {
                ...item,
                fileAvailability: 'not-applicable',
                status: 'queued',
            },
        ]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-history-section"]'
            )
        ).toBeNull();
        // Queued again, it waits its turn under « En cours ».
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-active-section"]'
            )?.textContent
        ).toContain('Missing movie');
        expect(component.pendingIds().has(16)).toBe(false);
    });

    it('refreshes a newly missing file before clearing pending state', async () => {
        const reload = deferred<void>();
        downloadsService.playDownload.mockResolvedValueOnce({
            error: 'File not found',
            success: false,
        });
        downloadsService.loadDownloads.mockReturnValueOnce(reload.promise);
        const item = download(17, { filePath: '/downloads/17.avi' });

        const action = component.runAction({ type: 'play', item });
        await Promise.resolve();
        await Promise.resolve();

        expect(downloadsService.loadDownloads).toHaveBeenCalled();
        expect(component.pendingIds().has(17)).toBe(true);
        expect(snackBar.open).not.toHaveBeenCalled();

        reload.resolve();
        await expect(action).resolves.toBe('file-missing');

        expect(component.pendingIds().has(17)).toBe(false);
        expect(snackBar.open).toHaveBeenCalledWith(
            'File not found',
            undefined,
            expect.objectContaining({ duration: 3000 })
        );
    });

    it('routes dialog episode actions through the shared dispatcher and cleans up', async () => {
        const item = download(11, {
            contentType: 'episode',
            episodeNumber: 1,
            seasonNumber: 1,
            seriesXtreamId: 44,
            title: 'Series - S01E01 - Pilot',
        });
        const group = {
            kind: 'series',
            key: 'series:playlist-a:44',
            newestTimestamp: 1,
            sourceName: 'Alpha source',
            trackedBytes: 10,
            representative: item,
            members: [item],
            seriesXtreamId: 44,
            title: 'Series',
        } satisfies DownloadSeriesCardViewModel;
        downloads.set([item]);

        component.openDownloadedSeries(group);
        dialogActionListener?.({ type: 'play', item });
        await fixture.whenStable();

        expect(matDialog.open).toHaveBeenCalledWith(
            expect.any(Function),
            expect.objectContaining({
                data: group,
                maxWidth: 'calc(100vw - 32px)',
                width: '760px',
            })
        );
        expect(dialogSetInput).toHaveBeenCalledWith(
            'pendingIds',
            component.pendingIds
        );
        const membersInput = dialogSetInput.mock.calls.find(
            ([name]) => name === 'members'
        )?.[1] as (() => readonly DownloadItem[]) | undefined;
        expect(membersInput?.()).toEqual([item]);
        // Idea 130: its sheet plays it, not under the dialog; Windows takes
        // what the app does not read, the dialog kept.
        expect(router.navigate).toHaveBeenCalledWith(
            ['11'],
            expect.objectContaining({
                state: expect.objectContaining({ playOnArrival: true }),
            })
        );
        expect(dialogClose).toHaveBeenCalledTimes(1);
        expect(downloadsService.playDownload).not.toHaveBeenCalled();
        const unread = { ...item, filePath: '/downloads/11.avi' };
        dialogActionListener?.({ type: 'play', item: unread });
        await fixture.whenStable();
        expect(downloadsService.playDownload).toHaveBeenCalledWith(
            unread.filePath
        );
        expect(dialogClose).toHaveBeenCalledTimes(1);

        downloads.set([]);
        expect(membersInput?.()).toEqual([]);

        dialogClosed.next(undefined);
        expect(dialogActionUnsubscribe).toHaveBeenCalledTimes(1);
    });

    const suite = () => ({
        fixture,
        component,
        downloads,
        downloadsService,
        navigation,
        snackBar,
        router,
        activatedRoute,
        routeParams,
        queryParams,
    });
    registerOpeningCases(suite);
    registerRelocationCases(suite);
    registerFilesTabCases(suite);

    it('renders one scroll owner with fixed controls and the two lists of rows', () => {
        downloads.set([download(14, { status: 'downloading' }), download(15)]);
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelectorAll('.downloads__content')).toHaveLength(1);
        // Its name, for the shell to put it back on a Back.
        const named =
            '.downloads__content[data-workspace-scroll-key="downloads-active"]';
        expect(root.querySelector(named)).not.toBeNull();
        expect(byTestId('downloads-filters')).toBeTruthy();
        expect(root.querySelector('app-download-queue')).toBeTruthy();
        // The old Aurora: « En cours (N) » then « Historique », no posters.
        const section = (name: string) =>
            root.querySelector(`[data-test-id="downloads-${name}-section"]`)
                ?.textContent;
        expect(section('active')).toContain('Download 14');
        // The finished file is in « Sur le disque », counted on its tab.
        expect(section('history') ?? '').not.toContain('Download 15');
        expect(root.querySelector('app-download-library')).toBeNull();
        expect(byTestId('downloads-tab-disk')?.textContent).toContain('1');
    });

    /*
     * C202 Qb b (Hugo, 29 Nov 2026 at 18:09: « Qb B »): a downloaded series
     * picked in the magnifier's results opens Downloads with its episodes'
     * window, by `?serie=<id>`.
     */
    describe('?serie=', () => {
        const episodes = [1, 2].map((n) =>
            download(40 + n, {
                contentType: 'episode',
                episodeNumber: n,
                seasonNumber: 1,
                seriesXtreamId: 44,
                title: `Series - S01E0${n}`,
            })
        );

        function settle(): void {
            fixture.detectChanges();
            TestBed.flushEffects();
        }

        it('opens the series window once, then drops the parameter', () => {
            downloads.set(episodes);
            queryParams.next(convertToParamMap({ serie: '44' }));
            settle();

            expect(matDialog.open).toHaveBeenCalledTimes(1);
            expect(matDialog.open).toHaveBeenCalledWith(
                expect.any(Function),
                expect.objectContaining({
                    data: expect.objectContaining({
                        kind: 'series',
                        seriesXtreamId: 44,
                    }),
                })
            );
            expect(router.navigate).toHaveBeenCalledWith(
                [],
                expect.objectContaining({
                    queryParams: { serie: null },
                    queryParamsHandling: 'merge',
                    replaceUrl: true,
                })
            );

            // The list changes before the address does: still one window.
            downloads.set([...episodes, download(50)]);
            settle();
            expect(matDialog.open).toHaveBeenCalledTimes(1);
        });

        it('waits for the series to be listed', () => {
            queryParams.next(convertToParamMap({ serie: '44' }));
            settle();
            expect(matDialog.open).not.toHaveBeenCalled();

            downloads.set(episodes);
            settle();
            expect(matDialog.open).toHaveBeenCalledTimes(1);
        });

        it('opens nothing for a series that is not downloaded, or a bad id', () => {
            downloads.set(episodes);
            for (const serie of ['45', 'abc', '0', '-3']) {
                queryParams.next(convertToParamMap({ serie }));
                settle();
            }

            expect(matDialog.open).not.toHaveBeenCalled();
            expect(router.navigate).not.toHaveBeenCalled();
        });
    });

    // C200 b: outside the shell (no list search lent), no field of its own.
    it('shows no page field without the shell', () => {
        downloads.set([download(1)]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="page-list-search"]'
            )
        ).toBeNull();
    });
});
