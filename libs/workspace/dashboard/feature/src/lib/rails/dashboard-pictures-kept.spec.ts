import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    DialogService,
    LARGE_PICTURES_KEPT,
    PICTURES_KEPT,
    PicturesKept,
    ScreenPictures,
} from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    DashboardUpcomingService,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

// 3R-ACCUEIL-SERIES-LENTEUR-HORS-VITRINE-F2 (21 Dec 2026): until 4c5603e211
// the channel checker kept the first home page's whole view by accident, and
// with it its pictures — back on the home page they drew in its first frame.
// Without that leak they waited for the disk cache, 2-3 frames (the profiles
// of notes/fenetre-2-plan-lourd/verrous-nuit21/profil-accueil/0928). The home
// page now keeps them on purpose, its pictures only, bounded; every other
// screen of posters and logos since, each its own
// (5-GRILLES-IMAGES-GARDEES-RETOUR-F8).

const POSTER = 342 * 513;
const BACKDROP = 3840 * 2160;

/** An image as the page draws it, its size once loaded. */
function picture(src: string, pixels = POSTER): HTMLImageElement {
    const image = document.createElement('img');
    image.src = src;
    Object.defineProperty(image, 'naturalWidth', { value: pixels });
    Object.defineProperty(image, 'naturalHeight', { value: 1 });
    return image;
}

describe('PicturesKept', () => {
    let all: PicturesKept;
    let kept: ScreenPictures;

    beforeEach(() => {
        TestBed.resetTestingModule();
        all = TestBed.inject(PicturesKept);
        kept = all.of('home');
    });

    it('holds a detached image of its own for each address', () => {
        kept.keep('https://cdn/a.jpg', POSTER);
        const held = (
            kept as unknown as { usual: Map<string, HTMLImageElement> }
        ).usual.get('https://cdn/a.jpg');
        expect(held?.src).toBe('https://cdn/a.jpg');
        expect(held?.decoding).toBe('async');
        expect(held?.isConnected).toBe(false);
        expect(held?.parentNode).toBeNull();
    });

    it('lets the oldest go past its count, the ones kept again stay', () => {
        for (let n = 0; n < PICTURES_KEPT; n++)
            kept.keep(`https://cdn/${n}.jpg`, POSTER);
        kept.keep('https://cdn/0.jpg', POSTER); // drawn again: the newest
        kept.keep('https://cdn/new.jpg', POSTER);
        expect(kept.size).toBe(PICTURES_KEPT);
        expect(kept.has('https://cdn/0.jpg')).toBe(true);
        expect(kept.has('https://cdn/1.jpg')).toBe(false);
        expect(kept.has('https://cdn/new.jpg')).toBe(true);
    });

    it('keeps the large pictures apart: backdrops never push out a poster', () => {
        kept.keep('https://cdn/poster.jpg', POSTER);
        for (let n = 0; n < LARGE_PICTURES_KEPT + 3; n++)
            kept.keep(`https://tmdb/original/${n}.jpg`, BACKDROP);
        expect(kept.has('https://cdn/poster.jpg')).toBe(true);
        expect(kept.size).toBe(1 + LARGE_PICTURES_KEPT);
        expect(kept.has('https://tmdb/original/0.jpg')).toBe(false);
    });

    it('keeps each screen’s apart: a long scroll in Films never empties Series’', () => {
        all.of('series').keep('https://cdn/series.jpg', POSTER);
        for (let n = 0; n <= PICTURES_KEPT; n++)
            all.of('vod').keep(`https://cdn/${n}.jpg`, POSTER);
        expect(all.of('series').has('https://cdn/series.jpg')).toBe(true);
        expect(all.of('vod').size).toBe(PICTURES_KEPT);
    });

    it('never keeps one address twice, nor an inline picture', () => {
        kept.keep('https://cdn/a.jpg', POSTER);
        kept.keep('https://cdn/a.jpg', BACKDROP);
        kept.keep('data:image/png;base64,AAAA', POSTER);
        kept.keep('', POSTER);
        expect(kept.size).toBe(1);
    });

    it('keeps each picture loaded under the page, until the listener is removed', () => {
        const page = document.createElement('div');
        const image = picture('https://cdn/b.jpg');
        page.append(image);
        const stop = all.watch(page, () => 'home');
        image.dispatchEvent(new Event('load')); // `load` does not bubble
        expect(kept.has('https://cdn/b.jpg')).toBe(true);
        stop();
        const later = picture('https://cdn/c.jpg');
        page.append(later);
        later.dispatchEvent(new Event('load'));
        expect(kept.has('https://cdn/c.jpg')).toBe(false);
    });
});

describe('the home page keeps its pictures once he leaves it', () => {
    /** The home page made in the test module's injector: gone with it. */
    function homePage(
        host: HTMLElement | null
    ): WorkspaceDashboardRailsComponent {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                ...[
                    MatSnackBar,
                    Router,
                    DialogService,
                    WORKSPACE_SHELL_ACTIONS,
                    RuntimeCapabilitiesService,
                    SettingsStore,
                    DashboardTrendingService,
                    DashboardRecommendationsService,
                    DashboardUpcomingService,
                ].map((provide) => ({ provide, useValue: {} })),
                ...(host
                    ? [{ provide: ElementRef, useValue: new ElementRef(host) }]
                    : []),
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        instant: (key: string) => key,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalFavoriteItems: signal([]),
                        globalFavoriteLiveItems: signal([]),
                        globalRecentLiveItems: signal([]),
                        continueWatchingItems: signal([]),
                        playlists: signal([]),
                        reloadGlobalRecentItems: jest.fn(),
                        reloadGlobalFavorites: jest.fn(),
                        reloadPlaybackPositions: jest.fn(),
                    },
                },
                {
                    provide: DashboardLiveEpgPresenter,
                    useValue: { connect: jest.fn() },
                },
            ],
        });
        return TestBed.runInInjectionContext(
            () => new WorkspaceDashboardRailsComponent()
        );
    }

    // 5-TEL-ONGLETS-LENTS-F5: a phone keeps the page itself (`KeptTabPages`).
    it('kept whole and back, asks again what was watched, how far, and the favorites', () => {
        const home = homePage(null);
        const data = TestBed.inject(DashboardDataService);
        const asked = [
            data.reloadGlobalRecentItems,
            data.reloadGlobalFavorites,
            data.reloadPlaybackPositions,
        ].map((ask) => ask as unknown as jest.Mock);
        asked.forEach((ask) => ask.mockClear());

        home.routeBack();
        expect(asked.map((ask) => ask.mock.calls.length)).toEqual([1, 1, 1]);
    });

    it('keeps a poster it drew, as an image of its own, after the page is gone', () => {
        const host = document.createElement('div');
        const poster = picture('https://cdn/poster-1.jpg');
        host.append(poster);
        homePage(host);
        const kept = TestBed.inject(PicturesKept).of('home');
        poster.dispatchEvent(new Event('load'));
        TestBed.resetTestingModule(); // the page destroyed
        host.remove();

        expect(kept.has('https://cdn/poster-1.jpg')).toBe(true);
        const held = (
            kept as unknown as { usual: Map<string, HTMLImageElement> }
        ).usual.get('https://cdn/poster-1.jpg');
        expect(held).not.toBe(poster); // never the page's own element
        // gone, the page hears nothing more
        const later = picture('https://cdn/poster-2.jpg');
        host.append(later);
        later.dispatchEvent(new Event('load'));
        expect(kept.has('https://cdn/poster-2.jpg')).toBe(false);
    });

    it('made bare (no host), keeps nothing and still builds', () => {
        expect(() => homePage(null)).not.toThrow();
        expect(TestBed.inject(PicturesKept).of('home').size).toBe(0);
    });
});
