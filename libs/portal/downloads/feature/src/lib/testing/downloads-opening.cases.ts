import type { WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { convertToParamMap, type ParamMap } from '@angular/router';
import { MockStore } from '@ngrx/store/testing';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { type DownloadItem, PlaylistsService } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { BehaviorSubject } from 'rxjs';
import { DownloadsComponent } from '../downloads.component';
import { LIBRARY_VIEW_STORAGE_KEY } from '../library/download-disk-tab.component';
import { deferred, download } from './download-item.fixture';

/** What the opening cases read from the suite's fixture, fresh per case. */
export interface DownloadsOpeningState {
    readonly fixture: ComponentFixture<DownloadsComponent>;
    readonly component: {
        openInLibrary(item: DownloadItem): Promise<void>;
        openOfflineDetail(item: DownloadItem): void;
        runAction(action: {
            readonly type: string;
            readonly item: DownloadItem;
        }): unknown;
    };
    readonly downloads: WritableSignal<DownloadItem[]>;
    readonly downloadsService: {
        readonly isLoadingDownloads: WritableSignal<boolean>;
        readonly hasAuthoritativeDownloadList: WritableSignal<boolean>;
        readonly pauseDownload: jest.Mock;
        readonly playDownload: jest.Mock;
        readonly revealFile: jest.Mock;
    };
    readonly navigation: {
        readonly canOpen: jest.Mock;
        readonly open: jest.Mock;
    };
    readonly snackBar: { readonly open: jest.Mock };
    readonly router: { url: string; readonly navigate: jest.Mock };
    readonly activatedRoute: unknown;
    readonly routeParams: BehaviorSubject<ParamMap>;
    readonly queryParams: BehaviorSubject<ParamMap>;
}

/**
 * Opening a download: its catalogue (the navigation seam), its offline
 * detail, or its file. The manager suite's own cases, moved here unchanged
 * and in the same order, on the suite's fixture: kept apart so the suite
 * stays under the file-length budget (eslint max-lines, 1200 for tests).
 */
export function registerOpeningCases(state: () => DownloadsOpeningState) {
    // 5-AUTRES-ECRANS-F1: each visit drew its skeleton until the database had
    // said again the accounts the app already holds.
    describe('the page opened again', () => {
        const account = (id: string, title: string) =>
            ({ _id: id, title }) as PlaylistMeta;

        /** A new page, on what the app's store says of the accounts. */
        function open(
            accounts: PlaylistMeta[],
            read: 'read' | 'reading' | 'failed',
            items: DownloadItem[]
        ) {
            state().fixture.destroy();
            const store = TestBed.inject(MockStore);
            const hold = (held: PlaylistMeta[]) => {
                store.overrideSelector(selectAllPlaylistsMeta, held);
                store.refreshState();
            };
            store.overrideSelector(selectPlaylistsLoadingFlag, read === 'read');
            store.overrideSelector(
                selectPlaylistsLoadFailed,
                read === 'failed'
            );
            hold(accounts);
            state().downloads.set(items);
            const page = TestBed.createComponent(DownloadsComponent);
            page.detectChanges();
            const shows = (selector: string) =>
                page.nativeElement.querySelector(selector) !== null;
            const row = (id: number) =>
                page.nativeElement.querySelector(
                    `[data-test-id="download-queue-item-${id}"]`
                ) as HTMLElement | null;
            const sources = () =>
                page.componentInstance
                    .model()
                    .active.map(({ sourceName }) => sourceName);
            return { hold, page, row, shows, sources };
        }
        const running = () => [download(26, { status: 'downloading' })];

        it('shows its rows at once with the accounts the app holds, and follows them', () => {
            const { hold, page, row, shows, sources } = open(
                [account('playlist-a', 'Alpha source')],
                'read',
                running()
            );
            expect(shows('.downloads__skeleton')).toBe(false);
            expect(row(26)).not.toBeNull();
            expect(sources()).toEqual(['Alpha source']);
            expect(
                TestBed.inject(PlaylistsService).getAllPlaylists
            ).not.toHaveBeenCalled();

            hold([account('playlist-a', 'Renamed source')]);
            expect(sources()).toEqual(['Renamed source']);
            page.destroy();
        });

        it('waits for the first read of the accounts, not for a later one', () => {
            const first = open([], 'reading', running());
            expect(first.shows('.downloads__skeleton')).toBe(true);
            first.page.destroy();

            const later = open(
                [account('playlist-a', 'Alpha source')],
                'reading',
                running()
            );
            expect(later.shows('.downloads__skeleton')).toBe(false);
            expect(later.row(26)).not.toBeNull();
            later.page.destroy();
        });

        it('opens after a failed read of the accounts, without saying there are none', () => {
            const { page, row, shows } = open([], 'failed', running());
            expect(row(26)).not.toBeNull();

            state().downloads.set([]);
            page.detectChanges();
            expect(shows('app-empty-state')).toBe(false);
            expect(shows('[data-test-id="downloads-empty"]')).toBe(true);
            page.destroy();
        });

        it('keeps saying the list is empty while it reads it again', () => {
            const { downloadsService } = state();
            downloadsService.isLoadingDownloads.set(true);
            const { page, shows } = open(
                [account('playlist-a', 'Alpha source')],
                'read',
                []
            );
            expect(shows('.downloads__skeleton')).toBe(false);
            expect(shows('[data-test-id="downloads-empty"]')).toBe(true);

            // The read before it failed: nothing is known yet.
            downloadsService.hasAuthoritativeDownloadList.set(false);
            page.detectChanges();
            expect(shows('.downloads__skeleton')).toBe(true);
            page.destroy();
        });
    });

    it('uses the isolated navigation seam and reports a rejected route', async () => {
        const { component, downloads, fixture, navigation, snackBar } = state();
        const item = download(12, { status: 'downloading' });
        const askAhead = jest.fn();
        Object.assign(navigation, { askAhead });
        navigation.open.mockResolvedValueOnce(false);
        downloads.set([item]);
        fixture.detectChanges();

        // C145 d2: its title pressed, the page asks the sheet its click opens.
        fixture.nativeElement
            .querySelector(
                '[data-test-id="download-queue-item-12"] [data-test-control="title"]'
            )
            .dispatchEvent(
                Object.assign(new Event('pointerdown'), {
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                })
            );
        expect(askAhead.mock.calls).toEqual([[item, true]]);
        expect(navigation.open).not.toHaveBeenCalled();

        await component.openInLibrary(item);

        expect(navigation.canOpen).toHaveBeenCalledWith(
            item,
            new Set(['playlist-a', 'playlist-b'])
        );
        expect(navigation.open).toHaveBeenCalledWith(item);
        expect(snackBar.open).toHaveBeenCalledWith(
            'Action failed',
            undefined,
            expect.objectContaining({ duration: 4000 })
        );
    });

    it('opens removed-source movie artwork in its offline detail while explicit Play stays local', async () => {
        const {
            activatedRoute,
            downloads,
            downloadsService,
            fixture,
            navigation,
            queryParams,
            router,
        } = state();
        const item = download(17, {
            playlistId: 'removed-playlist',
            title: 'Signal',
            filePath: '/downloads/signal.mp4',
        });
        // The old Library address: « Sur le disque », the detail without it.
        queryParams.next(convertToParamMap({ view: 'library' }));
        downloads.set([item]);
        await fixture.whenStable();

        const artworkButton = fixture.nativeElement.querySelector(
            '.download-library__artwork-button'
        ) as HTMLButtonElement;
        expect(artworkButton).toBeTruthy();

        artworkButton.click();
        await fixture.whenStable();

        expect(router.navigate).toHaveBeenCalledWith(['17'], {
            relativeTo: activatedRoute,
            state: { returnUrl: '/workspace/downloads?q=signal' },
        });
        expect(navigation.canOpen).not.toHaveBeenCalled();
        expect(navigation.open).not.toHaveBeenCalled();
        expect(downloadsService.playDownload).not.toHaveBeenCalled();

        jest.clearAllMocks();
        const menuTrigger = fixture.nativeElement.querySelector(
            '.download-library__more'
        ) as HTMLButtonElement;
        expect(menuTrigger).toBeTruthy();
        menuTrigger.click();
        await fixture.whenStable();

        const playButton = document.querySelector(
            'button[aria-label="Play: Signal"]'
        ) as HTMLButtonElement;
        expect(playButton).toBeTruthy();

        playButton.click();
        await fixture.whenStable();

        // Idea 130: the sheet, which has the app's own player, plays at once.
        expect(router.navigate).toHaveBeenCalledWith(['17'], {
            relativeTo: activatedRoute,
            state: {
                playOnArrival: true,
                returnUrl: '/workspace/downloads?q=signal',
            },
        });
        expect(downloadsService.playDownload).not.toHaveBeenCalled();
        expect(navigation.open).not.toHaveBeenCalled();

        document
            .querySelectorAll('.cdk-overlay-container')
            .forEach((element) => element.remove());
    });

    it('opens a grouped-series representative relative to the Xtream downloads route', async () => {
        const {
            activatedRoute,
            downloads,
            fixture,
            navigation,
            queryParams,
            routeParams,
            router,
        } = state();
        const older = download(18, {
            contentType: 'episode',
            createdAt: '2026-07-18T12:00:00Z',
            episodeNumber: 1,
            seasonNumber: 1,
            seriesXtreamId: 77,
            title: 'Northwind - S01E01 - Arrival',
        });
        const representative = download(19, {
            contentType: 'episode',
            createdAt: '2026-07-19T12:00:00Z',
            episodeNumber: 2,
            seasonNumber: 1,
            seriesXtreamId: 77,
            title: 'Northwind - S01E02 - Signal',
        });
        routeParams.next(convertToParamMap({ id: 'playlist-a' }));
        queryParams.next(convertToParamMap({ view: 'disk' }));
        router.url =
            '/workspace/xtreams/playlist-a/downloads?q=northwind&filter=series&view=disk';
        downloads.set([older, representative]);
        await fixture.whenStable();

        const seriesArtwork = fixture.nativeElement.querySelector(
            '[data-test-id="download-library-series-open"].download-library__artwork-button'
        ) as HTMLButtonElement;
        expect(seriesArtwork).toBeTruthy();

        seriesArtwork.click();
        await fixture.whenStable();

        // The way back keeps « Sur le disque » (its `view=disk`).
        expect(router.navigate).toHaveBeenCalledWith(['19'], {
            relativeTo: activatedRoute,
            state: { returnUrl: router.url },
        });
        expect(navigation.open).not.toHaveBeenCalled();
    });

    it('keeps offline detail navigation relative to the Stalker downloads route', () => {
        const { activatedRoute, component, routeParams, router } = state();
        routeParams.next(convertToParamMap({ id: 'playlist-a' }));
        router.url = '/workspace/stalker/playlist-a/downloads?q=signal';

        component.openOfflineDetail(download(22));

        expect(router.navigate).toHaveBeenCalledWith(['22'], {
            relativeTo: activatedRoute,
            state: {
                returnUrl: '/workspace/stalker/playlist-a/downloads?q=signal',
            },
        });
    });

    it('blocks only the exact pending download from opening offline detail', async () => {
        const { activatedRoute, component, downloadsService, router } = state();
        const operation = deferred<{ success: boolean }>();
        const pending = download(20, { status: 'downloading' });
        const ready = download(21);
        downloadsService.pauseDownload.mockReturnValueOnce(operation.promise);

        const action = component.runAction({ type: 'pause', item: pending });
        component.openOfflineDetail(pending);
        component.openOfflineDetail(ready);

        expect(router.navigate).toHaveBeenCalledTimes(1);
        expect(router.navigate).toHaveBeenCalledWith(['21'], {
            relativeTo: activatedRoute,
            state: { returnUrl: '/workspace/downloads?q=signal' },
        });

        operation.resolve({ success: true });
        await action;
    });

    it('reports a missing file path as a typed file-missing result', async () => {
        const { component, downloadsService, snackBar } = state();
        await expect(
            component.runAction({
                type: 'reveal',
                item: download(18, { filePath: undefined }),
            })
        ).resolves.toBe('file-missing');

        expect(downloadsService.revealFile).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'File not found',
            undefined,
            expect.objectContaining({ duration: 3000 })
        );
    });

    it('does not navigate an item whose source playlist is missing', async () => {
        const { component, navigation, snackBar } = state();
        const item = download(13, { playlistId: 'removed-playlist' });
        navigation.canOpen.mockReturnValueOnce(false);

        await component.openInLibrary(item);

        expect(navigation.open).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'Source playlist missing',
            undefined,
            expect.objectContaining({ duration: 3000 })
        );
    });

    it('opens a finished title in its offline detail, an unfinished one in its catalogue', async () => {
        const {
            activatedRoute,
            downloads,
            fixture,
            navigation,
            queryParams,
            router,
        } = state();
        const finished = download(23, { title: 'Finished movie' });
        const running = download(24, {
            status: 'downloading',
            title: 'Running movie',
        });
        downloads.set([finished, running]);
        // The finished one is in « Sur le disque », its poster's title.
        queryParams.next(convertToParamMap({ view: 'disk' }));
        await fixture.whenStable();
        fixture.detectChanges();
        fixture.nativeElement
            .querySelector('.download-library__title-button')
            .click();
        await fixture.whenStable();
        expect(router.navigate).toHaveBeenCalledWith(['23'], {
            relativeTo: activatedRoute,
            state: { returnUrl: '/workspace/downloads?q=signal' },
        });
        expect(navigation.open).not.toHaveBeenCalled();

        jest.clearAllMocks();
        queryParams.next(convertToParamMap({ view: 'active' }));
        await fixture.whenStable();
        fixture.detectChanges();
        const title = (id: number) =>
            fixture.nativeElement.querySelector(
                `[data-test-id="download-queue-item-${id}"] [data-test-control="title"]`
            ) as HTMLButtonElement;
        title(24).click();
        await fixture.whenStable();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(navigation.open).toHaveBeenCalledTimes(1);
    });

    it('plays a finished file from its row, like the old « Lire »', async () => {
        const { component, downloads, downloadsService, fixture, router } =
            state();
        // « Sur le disque », in its list: the row's round « Lire ».
        localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, 'list');
        // A format the app does not read (idea 130): Windows, as before.
        const item = download(25, {
            title: 'Signal',
            filePath: '/downloads/25.avi',
        });
        downloads.set([item]);
        await fixture.whenStable();
        fixture.detectChanges();

        fixture.nativeElement
            .querySelector('button[aria-label="Play: Signal"]')
            .click();
        localStorage.removeItem(LIBRARY_VIEW_STORAGE_KEY);
        await fixture.whenStable();

        expect(downloadsService.playDownload).toHaveBeenCalledWith(
            item.filePath
        );

        // A replay too; the phone has no other player, and opens its sheet (6.5).
        const replay = download(26, {
            contentType: 'catchup',
            filePath: '/downloads/26.ts',
        });
        const play = () => component.runAction({ type: 'play', item: replay });
        await play();
        expect(router.navigate).not.toHaveBeenCalled();
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        await play();
        delete app.AuroraPhone;
        expect(downloadsService.playDownload).toHaveBeenCalledTimes(2);
        expect(router.navigate).toHaveBeenCalledWith(['26'], expect.anything());
    });
}
