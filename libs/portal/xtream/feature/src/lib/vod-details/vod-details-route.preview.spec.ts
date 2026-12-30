import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    ContentHeroComponent,
    TrailerDialogService,
} from '@iptvnator/ui/components';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): a film sheet draws at once
 * the title, the year, the rating and the poster the list knows; the rest
 * keeps its grey place until the provider's detail arrives, and then fills
 * the same head. « Lire » pressed meanwhile reads « Ouverture… », greyed,
 * and the film starts with the detail; Télécharger, ✓ and « ⋯ » wait greyed
 * (the old sheet's, MovieDetailPage.tsx:103-109, 510-550).
 */
describe('VodDetailsRouteComponent — the head drawn from the list (C141 a)', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        stubs.vodStreamsPlaylistId.set('playlist-1');
        stubs.vodStreams.set([
            { stream_id: 650019, name: 'Neighbour' },
            {
                xtream_id: 650020,
                title: 'The Odyssey (2026)',
                rating: '7.4',
                poster_url: 'list-poster.jpg',
            } as never,
        ]);
        await configureVodDetailsRouteTestBed(stubs);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        fixture?.destroy();
        restoreLogging?.();
    });

    const host = () => fixture.nativeElement as HTMLElement;
    const byTestId = (id: string) =>
        host().querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    const hero = () =>
        fixture.debugElement.query(By.directive(ContentHeroComponent))
            .componentInstance as ContentHeroComponent;
    const loadedFilm = () =>
        ({
            info: {
                name: 'The Odyssey',
                description: 'A long way home.',
                movie_image: 'cover.jpg',
                releasedate: '2026-07-17',
                backdrop_path: [],
            },
            movie_data: {
                stream_id: 650020,
                name: 'The Odyssey (2026)',
                container_extension: 'mp4',
            },
        }) as never;
    const settle = async (until: () => boolean) => {
        for (let attempt = 0; attempt < 30 && !until(); attempt += 1) {
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
    };

    it('draws what the list knows at once, then fills the same head', () => {
        fixture.detectChanges();

        expect(
            host().querySelector('[data-test-id="hero-skeleton"]')
        ).toBeNull();
        expect(hero().pending()).toBe(true);
        expect(host().querySelector('.details__title')?.textContent).toContain(
            'The Odyssey'
        );
        expect(
            host().querySelector('[data-test-id="detail-year"]')?.textContent
        ).toContain('2026');
        expect(host().textContent).toContain('★ 7.4');
        expect(hero().shownPosterUrl()).toBe('list-poster.jpg');
        expect(
            host().querySelector('[data-test-id="hero-pending-description"]')
        ).not.toBeNull();
        // Nothing claims the film cannot play before the detail said so.
        expect(host().textContent).not.toContain(
            'XTREAM.DETAIL_FALLBACK.PLAYBACK_UNAVAILABLE'
        );
        const content = host().querySelector('.hero__content');

        stubs.selectedItem.set(loadedFilm());
        fixture.detectChanges();

        expect(hero().pending()).toBe(false);
        expect(hero().description()).toBe('A long way home.');
        expect(hero().shownPosterUrl()).toBe('cover.jpg');
        expect(host().querySelector('.hero__content')).toBe(content);
        expect(
            host().querySelector('[data-test-id="hero-pending-description"]')
        ).toBeNull();
    });

    it('greys Télécharger, the trailer, ✓ and « ⋯ » meanwhile, the star kept', () => {
        stubs.downloadsAvailable.set(true);
        fixture.detectChanges();

        expect(byTestId('vod-primary-action')?.disabled).toBe(false);
        expect(byTestId('vod-download-start')?.disabled).toBe(true);
        // 3.57: the detail on its way may bring the trailer.
        expect(byTestId('vod-trailer')?.disabled).toBe(true);
        expect(byTestId('vod-watched-toggle')?.disabled).toBe(true);
        expect(byTestId('vod-favorite-toggle')?.disabled).toBe(false);
        const rows = () =>
            fixture.componentInstance.menuSections().flatMap((s) => s.items);
        expect(rows().every((row) => row.disabled)).toBe(true);

        stubs.selectedItem.set(loadedFilm());
        fixture.detectChanges();

        expect(byTestId('vod-download-start')?.disabled).toBe(false);
        expect(byTestId('vod-trailer')?.disabled).toBe(false);
        expect(rows().some((row) => !row.disabled)).toBe(true);
    });

    it('keeps « Autre lecteur » in its place on the phone, greyed meanwhile; none on the PC', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        fixture.detectChanges();
        expect(byTestId('vod-other-player')).toBeNull();
        fixture.destroy();

        app.AuroraPhone = { tell: jest.fn() };
        try {
            fixture = TestBed.createComponent(VodDetailsRouteComponent);
            fixture.detectChanges();
            expect(byTestId('vod-other-player')?.disabled).toBe(true);

            stubs.selectedItem.set(loadedFilm());
            fixture.detectChanges();
            const button = byTestId('vod-other-player');
            expect(button?.disabled).toBe(false);
            const open = jest
                .spyOn(fixture.componentInstance, 'openInOtherPlayer')
                .mockResolvedValue(true);
            button?.click();
            expect(open).toHaveBeenCalledWith(loadedFilm());
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('« Lire » pressed meanwhile reads « Ouverture… », greyed, and the film starts with the detail', async () => {
        fixture.detectChanges();

        byTestId('vod-primary-action')?.click();
        fixture.detectChanges();

        const primary = byTestId('vod-primary-action');
        expect(primary?.textContent).toContain('XTREAM.PLAY_OPENING');
        expect(primary?.disabled).toBe(true);
        expect(fixture.componentInstance.inlinePlayback()).toBeNull();

        stubs.selectedItem.set(loadedFilm());
        await settle(() => fixture.componentInstance.inlinePlayback() !== null);

        // In the app's own player, never MPV/VLC (3R-LECTEURS-HTML5-SEUL-F5).
        expect(fixture.componentInstance.inlinePlayback()?.streamUrl).toBe(
            'http://example.com/movie/650020.mp4'
        );
        expect(byTestId('vod-primary-action')?.textContent).not.toContain(
            'XTREAM.PLAY_OPENING'
        );
    });

    it("waits as before without a row of the open playlist's for this film", () => {
        stubs.vodStreamsPlaylistId.set('playlist-2');
        fixture.detectChanges();

        expect(
            host().querySelector('[data-test-id="hero-skeleton"]')
        ).not.toBeNull();
        expect(byTestId('vod-primary-action')).toBeNull();
    });

    // C487 C (3R-FICHE-HORS-LIGNE-F5; Hugo, 10 Dec 2026 at 20:54: « impossible
    // de charger cette fiche. C'est quand je n'ai pas de connexion »): the
    // head the list knows stays, a line under it says why.
    describe('once the detail failed (C487 C)', () => {
        let online: jest.SpyInstance<boolean, []>;
        beforeEach(() => {
            online = jest
                .spyOn(navigator, 'onLine', 'get')
                .mockReturnValue(true);
        });
        afterEach(() => online.mockRestore());

        it("keeps the list's head, no longer grey, with the failure's line under it and « Lire » greyed", () => {
            fixture.detectChanges();
            stubs.detailsError.set('HTTP Error: Not Found');
            fixture.detectChanges();

            expect(host().querySelector('.error-title')).toBeNull();
            expect(
                host().querySelector('.details__title')?.textContent
            ).toContain('The Odyssey');
            expect(hero().shownPosterUrl()).toBe('list-poster.jpg');
            expect(hero().pending()).toBe(false);
            expect(
                host().querySelector(
                    '[data-test-id="hero-pending-description"]'
                )
            ).toBeNull();
            expect(
                byTestId('vod-detail-failure-text')?.textContent?.trim()
            ).toBe('PORTALS.DETAIL.LOAD_FAILED');
            expect(byTestId('vod-primary-action')?.disabled).toBe(true);

            // 3.57: no detail will bring the trailer: YouTube looks for it,
            // by the title and the year the sheet shows.
            const show = jest
                .spyOn(TestBed.inject(TrailerDialogService), 'show')
                .mockImplementation();
            byTestId('vod-trailer')?.click();
            expect(show).toHaveBeenCalledWith({
                embedUrl: null,
                title: 'The Odyssey',
                year: '2026',
            });
        });

        it('says « Pas de connexion Internet » offline, and « Réessayer » asks the film again in place', () => {
            online.mockReturnValue(false);
            fixture.detectChanges();
            stubs.detailsError.set('Failed to fetch');
            fixture.detectChanges();

            expect(
                byTestId('vod-detail-failure-text')?.textContent?.trim()
            ).toBe('PORTALS.DETAIL.FAILED_OFFLINE');
            stubs.fetchVodDetailsWithMetadata.mockClear();
            byTestId('vod-detail-failure-retry')?.click();

            expect(stubs.fetchVodDetailsWithMetadata).toHaveBeenCalledWith({
                vodId: '650020',
                categoryId: '235',
                refresh: true,
            });
        });

        it('forgets « Lire » pressed during the wait: the film never starts alone when the detail comes later', async () => {
            fixture.detectChanges();
            byTestId('vod-primary-action')?.click();
            fixture.detectChanges();
            expect(byTestId('vod-primary-action')?.textContent).toContain(
                'XTREAM.PLAY_OPENING'
            );

            stubs.detailsError.set('Failed to fetch');
            fixture.detectChanges();
            expect(byTestId('vod-primary-action')?.textContent).not.toContain(
                'XTREAM.PLAY_OPENING'
            );

            stubs.detailsError.set(null);
            stubs.selectedItem.set(loadedFilm());
            await settle(() => false);
            expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        });

        it('lets a downloaded film play its file', () => {
            stubs.downloadsAvailable.set(true);
            stubs.isDownloaded.mockReturnValue(true);
            fixture.detectChanges();
            stubs.detailsError.set('Failed to fetch');
            fixture.detectChanges();

            expect(byTestId('vod-primary-action')?.disabled).toBe(false);
        });
    });
});
