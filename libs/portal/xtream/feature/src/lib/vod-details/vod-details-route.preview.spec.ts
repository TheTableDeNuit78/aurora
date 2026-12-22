import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ContentHeroComponent } from '@iptvnator/ui/components';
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

    it('greys Télécharger, ✓ and « ⋯ » meanwhile, the star kept', () => {
        stubs.downloadsAvailable.set(true);
        fixture.detectChanges();

        expect(byTestId('vod-primary-action')?.disabled).toBe(false);
        expect(byTestId('vod-download-start')?.disabled).toBe(true);
        expect(byTestId('vod-watched-toggle')?.disabled).toBe(true);
        expect(byTestId('vod-favorite-toggle')?.disabled).toBe(false);
        const rows = () =>
            fixture.componentInstance.menuSections().flatMap((s) => s.items);
        expect(rows().every((row) => row.disabled)).toBe(true);

        stubs.selectedItem.set(loadedFilm());
        fixture.detectChanges();

        expect(byTestId('vod-download-start')?.disabled).toBe(false);
        expect(rows().some((row) => !row.disabled)).toBe(true);
    });

    it('« Lire » pressed meanwhile reads « Ouverture… », greyed, and the film starts with the detail', async () => {
        stubs.openResolvedPlayback.mockResolvedValue(undefined);
        fixture.detectChanges();

        byTestId('vod-primary-action')?.click();
        fixture.detectChanges();

        const primary = byTestId('vod-primary-action');
        expect(primary?.textContent).toContain('XTREAM.PLAY_OPENING');
        expect(primary?.disabled).toBe(true);
        expect(stubs.openResolvedPlayback).not.toHaveBeenCalled();

        stubs.selectedItem.set(loadedFilm());
        await settle(() => stubs.openResolvedPlayback.mock.calls.length > 0);

        expect(stubs.openResolvedPlayback).toHaveBeenCalledTimes(1);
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

    it("says the failure, not the list's head, once the detail failed", () => {
        stubs.detailsError.set('HTTP Error: Not Found');
        fixture.detectChanges();

        expect(host().querySelector('.error-title')?.textContent?.trim()).toBe(
            'PORTALS.DETAIL.LOAD_FAILED'
        );
        expect(host().querySelector('.details__title')).toBeNull();
    });
});
