import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import { ContentHeroComponent } from '@iptvnator/ui/components';
import { SerialDetailsComponent } from './serial-details.component';
import {
    configureSerialDetailsTestBed,
    createSerialDetailsStubs,
    resetSerialDetailsStubs,
} from './serial-details.harness';

/**
 * C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): a series sheet draws at
 * once the title, the year, the rating, the poster and the backdrop the list
 * knows; the rest keeps its grey place until the provider's detail arrives,
 * and then fills the same head.
 */
describe('SerialDetailsComponent — the head drawn from the list (C141 a)', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const stubs = createSerialDetailsStubs();

    beforeEach(async () => {
        resetSerialDetailsStubs(stubs);
        stubs.selectedItem.set(null);
        stubs.serialStreams.set([
            { xtream_id: 102, title: 'Neighbour' },
            {
                xtream_id: 103,
                title: 'Series One',
                rating: '8.4',
                poster_url: 'list-poster.jpg',
                backdrop_url: 'list-wide.jpg',
                release_year: 2021,
            },
        ]);
        stubs.serialStreamsPlaylistId.set('xtream-1');
        await configureSerialDetailsTestBed(stubs);
        fixture = TestBed.createComponent(SerialDetailsComponent);
    });

    afterEach(() => fixture?.destroy());

    const host = () => fixture.nativeElement as HTMLElement;
    const hero = () =>
        fixture.debugElement.query(By.directive(ContentHeroComponent))
            .componentInstance as ContentHeroComponent;
    const loadedSeries = () => ({
        series_id: 103,
        info: {
            name: 'Series One',
            plot: 'Series plot',
            cover: 'cover.jpg',
            backdrop_path: ['list-wide.jpg'],
            releaseDate: '2021-04-01',
            rating: '8.4',
            genre: 'Drama',
        },
        episodes: {
            '1': [{ id: '1001', episode_num: 1, title: 'E1', season: 1 }],
        },
    });

    it('draws what the list knows at once, the rest grey, the episodes waiting', () => {
        fixture.detectChanges();

        expect(
            host().querySelector('[data-test-id="hero-skeleton"]')
        ).toBeNull();
        expect(hero().pending()).toBe(true);
        expect(host().querySelector('.details__title')?.textContent).toContain(
            'Series One'
        );
        expect(
            host().querySelector('[data-test-id="detail-year"]')?.textContent
        ).toContain('2021');
        expect(host().querySelector('app-meta-chip')?.textContent).toContain(
            '8.4'
        );
        expect(hero().shownPosterUrl()).toBe('list-poster.jpg');
        expect(hero().backdropUrl()).toBe('list-wide.jpg');
        expect(hero().description()).toBeFalsy();
        expect(
            host().querySelector('[data-test-id="hero-pending-description"]')
        ).not.toBeNull();
        expect(
            host().querySelector('[data-test-id="episodes-skeleton-section"]')
        ).not.toBeNull();
        expect(host().querySelector('app-season-container')).toBeNull();
    });

    it('fills the same head once the detail arrives', () => {
        fixture.detectChanges();
        const content = host().querySelector('.hero__content');
        expect(content).not.toBeNull();

        stubs.selectedItem.set(loadedSeries());
        fixture.detectChanges();

        expect(hero().pending()).toBe(false);
        expect(hero().description()).toBe('Series plot');
        expect(hero().shownPosterUrl()).toBe('cover.jpg');
        // The same head: nothing enters a second time.
        expect(host().querySelector('.hero__content')).toBe(content);
        expect(
            host().querySelector('[data-test-id="hero-pending-description"]')
        ).toBeNull();
        expect(
            host().querySelector('[data-test-id="episodes-skeleton-section"]')
        ).toBeNull();
        expect(host().querySelector('app-season-container')).not.toBeNull();
    });

    it('says, on the phone, that one of its episodes is on its PC (idea 137)', () => {
        const films = TestBed.inject(PcFilmsService)['list'];
        const episodeOf = (xtreamId: number, playlistId = 'xtream-1') => ({
            id: 41,
            playlistId,
            contentType: 'episode' as const,
            xtreamId: 1001,
            categoryId: 3,
            title: 'E1',
            series: { xtreamId, title: 'Series' },
        });
        stubs.selectedItem.set(loadedSeries());
        const chip = () => {
            fixture.detectChanges();
            return host().querySelector('[data-test-id="detail-on-pc"]');
        };

        films.set([episodeOf(104), episodeOf(103, 'xtream-2')]);
        expect(chip()).toBeNull();
        films.set([episodeOf(103)]);
        expect(chip()?.textContent).toContain('DOWNLOADS.ON_PC');
    });

    // Hugo, 27 Nov 2026 at 16:58 (« B »): a series whose poster breaks tries
    // its card's, as a film does (piste 3), before its letters.
    it('tries the card’s poster when the series’ own breaks, then the letters', () => {
        stubs.selectedItem.set(loadedSeries());
        fixture.detectChanges();
        const poster = () =>
            host().querySelector(
                'app-content-hero .poster img.poster__image'
            ) as HTMLImageElement | null;
        expect(poster()?.getAttribute('src')).toBe('cover.jpg');

        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe('list-poster.jpg');

        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()).toBeNull();
    });

    it("waits as before without a row of the open playlist's for this series", () => {
        stubs.serialStreamsPlaylistId.set('xtream-2');
        fixture.detectChanges();
        expect(
            host().querySelector('[data-test-id="hero-skeleton"]')
        ).not.toBeNull();
        expect(
            host().querySelector('[data-test-id="episodes-skeleton-section"]')
        ).not.toBeNull();

        stubs.serialStreamsPlaylistId.set('xtream-1');
        stubs.serialStreams.set([{ xtream_id: 104, title: 'Another' }]);
        fixture.detectChanges();
        expect(
            host().querySelector('[data-test-id="hero-skeleton"]')
        ).not.toBeNull();
    });

    it("keeps the list's head once the detail failed, the failure's line where the episodes go (C487 C)", () => {
        // 3R-FICHE-HORS-LIGNE-F5 (Hugo, 10 Dec 2026 at 20:54: « impossible de
        // charger cette fiche. C'est quand je n'ai pas de connexion »).
        fixture.detectChanges();
        stubs.detailsError.set('HTTP Error: Not Found');
        fixture.detectChanges();

        expect(host().querySelector('.error-title')).toBeNull();
        expect(host().querySelector('.details__title')).not.toBeNull();
        expect(
            host()
                .querySelector('[data-testid="series-detail-failure-text"]')
                ?.textContent?.trim()
        ).toBe('PORTALS.DETAIL.LOAD_FAILED');
        expect(
            host().querySelector('[data-test-id="episodes-skeleton-section"]')
        ).toBeNull();
        expect(
            host().querySelector('[data-test-id="hero-pending-chip"]')
        ).toBeNull();
    });

    it('says « Ton PC ne répond pas » when the PC was silent, and « Réessayer » asks the series again in place', () => {
        fixture.detectChanges();
        stubs.detailsError.set('Failed to fetch');
        stubs.detailsErrorStatus.set(0);
        fixture.detectChanges();

        expect(
            host()
                .querySelector('[data-testid="series-detail-failure-text"]')
                ?.textContent?.trim()
        ).toBe('PORTALS.DETAIL.FAILED_PC');
        stubs.fetchSerialDetailsWithMetadata.mockClear();
        host()
            .querySelector<HTMLButtonElement>(
                '[data-testid="series-detail-failure-retry"]'
            )
            ?.click();

        expect(stubs.fetchSerialDetailsWithMetadata).toHaveBeenCalledWith({
            serialId: '103',
            categoryId: 3,
            refresh: true,
        });
    });
});
