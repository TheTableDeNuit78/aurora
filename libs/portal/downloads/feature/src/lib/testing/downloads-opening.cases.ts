import type { WritableSignal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { convertToParamMap, type ParamMap } from '@angular/router';
import type { DownloadItem } from '@iptvnator/services';
import type { BehaviorSubject } from 'rxjs';
import type { DownloadsComponent } from '../downloads.component';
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
        readonly pauseDownload: jest.Mock;
        readonly playDownload: jest.Mock;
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
    it('uses the isolated navigation seam and reports a rejected route', async () => {
        const { component, navigation, snackBar } = state();
        const item = download(12);
        navigation.open.mockResolvedValueOnce(false);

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

        expect(downloadsService.playDownload).toHaveBeenCalledWith(
            item.filePath
        );
        expect(router.navigate).not.toHaveBeenCalled();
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
        (
            fixture.nativeElement.querySelector(
                '.download-library__title-button'
            ) as HTMLButtonElement
        ).click();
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
        const { downloads, downloadsService, fixture, router } = state();
        // « Sur le disque », in its list: the row's round « Lire ».
        localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, 'list');
        const item = download(25, { title: 'Signal' });
        downloads.set([item]);
        await fixture.whenStable();
        fixture.detectChanges();

        (
            fixture.nativeElement.querySelector(
                'button[aria-label="Play: Signal"]'
            ) as HTMLButtonElement
        ).click();
        localStorage.removeItem(LIBRARY_VIEW_STORAGE_KEY);
        await fixture.whenStable();

        expect(downloadsService.playDownload).toHaveBeenCalledWith(
            item.filePath
        );
        expect(router.navigate).not.toHaveBeenCalled();
    });
}
