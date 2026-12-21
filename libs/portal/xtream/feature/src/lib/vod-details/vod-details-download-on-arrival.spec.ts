import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { withDownloadOnArrival } from '@iptvnator/portal/shared/util';
import { DownloadsService } from '@iptvnator/services';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import {
    serveDownloadOnArrival,
    type VodDetailsDownloadPage,
} from './vod-details-download-on-arrival';

const film = (id: number) =>
    ({ movie_data: { stream_id: id } }) as unknown as XtreamVodDetails;

// The Films showcase's download round (the old Aurora's `.heroRond`).
describe('serveDownloadOnArrival', () => {
    const selectedVodId = signal(7);
    const playableVodItem = signal<XtreamVodDetails | null>(null);
    const listKnown = signal(false);
    const isElectron = signal(true);
    const providerOnly = signal(false);
    const isDownloaded = signal(false);
    const isDownloading = signal(false);
    let downloadVod: jest.Mock;

    @Component({ template: '' })
    class PageComponent implements VodDetailsDownloadPage {
        readonly selectedVodId = selectedVodId;
        readonly playableVodItem = playableVodItem;
        readonly isElectron = isElectron;
        readonly providerOnly = providerOnly;
        readonly isDownloaded = isDownloaded;
        readonly isDownloading = isDownloading;
        downloadVod(item: XtreamVodDetails | null) {
            return downloadVod(item);
        }
        constructor() {
            serveDownloadOnArrival(this);
        }
    }

    function open(state: Record<string, unknown> | null) {
        window.history.replaceState(state, '');
        const fixture = TestBed.createComponent(PageComponent);
        fixture.detectChanges();
        return fixture;
    }
    const settle = () => TestBed.tick();

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DownloadsService,
                    useValue: { hasAuthoritativeDownloadList: listKnown },
                },
            ],
        });
        downloadVod = jest.fn(() => Promise.resolve());
        selectedVodId.set(7);
        playableVodItem.set(null);
        listKnown.set(false);
        isElectron.set(true);
        providerOnly.set(false);
        isDownloaded.set(false);
        isDownloading.set(false);
    });
    afterEach(() => window.history.replaceState(null, ''));

    it('presses the download button once, when the film and the list are known', () => {
        open(withDownloadOnArrival({ navigationId: 3 }));
        playableVodItem.set(film(7));
        settle();
        expect(downloadVod).not.toHaveBeenCalled();

        listKnown.set(true);
        settle();
        expect(downloadVod).toHaveBeenCalledTimes(1);
        expect(downloadVod).toHaveBeenCalledWith(film(7));
        // Served: Back and Forward open the page, nothing more.
        expect(window.history.state).toEqual({ navigationId: 3 });

        playableVodItem.set({ ...film(7) });
        settle();
        expect(downloadVod).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['already downloaded', isDownloaded, true],
        ['on its way', isDownloading, true],
        ['only the provider can play', providerOnly, true],
        ['outside the desktop app', isElectron, false],
    ] as const)(
        'starts nothing for a film %s, even later',
        (_why, flag, value) => {
            flag.set(value);
            open(withDownloadOnArrival({}));
            playableVodItem.set(film(7));
            listKnown.set(true);
            settle();

            flag.set(!value);
            settle();
            expect(downloadVod).not.toHaveBeenCalled();
        }
    );

    it('starts nothing when the page was opened another way', () => {
        open({ navigationId: 3 });
        playableVodItem.set(film(7));
        listKnown.set(true);
        settle();

        expect(downloadVod).not.toHaveBeenCalled();
    });

    it('never downloads a film a Similar card opened in its place', () => {
        open(withDownloadOnArrival({}));
        settle();
        selectedVodId.set(9);
        playableVodItem.set(film(9));
        listKnown.set(true);
        settle();

        expect(downloadVod).not.toHaveBeenCalled();
    });
});
