import { ComponentFixture } from '@angular/core/testing';
import { StalkerSeriesViewComponent } from './stalker-series-view.component';
import { createStalkerSeriesViewHarness } from './stalker-series-view.test-harness';

/**
 * The old Aurora's series sheet (fiche-serie.md, § 0), as the Xtream one
 * draws it; the revue of 23 Nov 2026: the Stalker series kept IPTVnator's
 * own places.
 */
describe('StalkerSeriesViewComponent, the old sheet', () => {
    let fixture: ComponentFixture<StalkerSeriesViewComponent>;
    const {
        selectedContentType,
        selectedItem,
        serialSeasonsResource,
        vodSeriesSeasonsResource,
        isSerialSeasonsLoading,
        createFixture,
    } = createStalkerSeriesViewHarness(() => jest.fn());

    const host = () => fixture.nativeElement as HTMLElement;
    const text = (element: Element | null): string =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const chips = (): string[] =>
        Array.from(host().querySelectorAll('.details__tags app-meta-chip')).map(
            text
        );
    const row = (): (string | null)[] =>
        Array.from(
            host().querySelectorAll(
                '[data-testid="season-container"] [data-testid]'
            )
        ).map((element) => element.getAttribute('data-testid'));

    async function stabilize(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    beforeEach(async () => {
        fixture = await createFixture();
        selectedItem.set({
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: {
                name: 'FR - Regular Series (2024)',
                description: 'Series description',
                movie_image: 'poster.jpg',
                actors: 'Mara Venn, Elias Shore',
                director: 'Nadia Rook',
                releasedate: '2024-01-02',
                genre: 'Drama, Thriller',
                rating_imdb: '7.455',
                rating_kinopoisk: '7.128',
                tmdb_id: 777,
                tmdb_status: 'ended',
                tmdb_trailer: 'dQw4w9WgXcQ',
                tmdb_media_type: 'tv',
            },
        } as never);
        await stabilize();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('puts the language in its chip and the year beside the title', () => {
        expect(text(host().querySelector('.details__title'))).toBe(
            'Regular Series'
        );
        expect(text(host().querySelector('.details__heading'))).toBe(
            'Regular Series (2024)'
        );
        expect(
            text(host().querySelector('[data-test-id="detail-language"]'))
        ).toBe('FR');
    });

    it('reads the chips in the old order, without the year', () => {
        // The harness translates a key to itself.
        expect(chips()).toEqual([
            'FR',
            'Drama, Thriller',
            '★ 7.5',
            'PORTALS.DETAIL.SEASON_COUNT_ONE',
            'XTREAM.SERIES_STATUS_ENDED',
            'KP 7.1',
        ]);
    });

    // H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre en favoris je le trouve
    // pas »): the title star left the head for « ☆ Favoris » in the row.
    it('puts « Favoris » in the row under the seasons, not under the title', () => {
        expect(
            host().querySelector('.details__title-after app-favorites-button')
        ).toBeNull();
        expect(
            host().querySelector(
                '[data-testid="season-container"] app-favorites-button'
            )
        ).not.toBeNull();
        expect(host().querySelectorAll('app-favorites-button')).toHaveLength(1);
    });

    it('credits nobody in the head: the cast row keeps every name', () => {
        expect(host().querySelector('app-detail-credits')).toBeNull();
        expect(text(host().querySelector('app-cast-crew-row'))).toContain(
            'Mara Venn'
        );
    });

    it('lines its buttons up under the seasons, none in the head', async () => {
        expect(
            host().querySelector('app-content-hero app-detail-action-button')
        ).toBeNull();
        expect(row()).toEqual([
            'series-quick-start',
            'series-trailer',
            'series-more-menu',
        ]);
        const play = host().querySelector('[data-testid="series-quick-start"]');
        expect(text(play?.querySelector('.play-btn__label') ?? null)).toBe(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        // « ▶ Lire S01E01 », on one line.
        expect(play?.querySelector('.play-btn__meta')).toBeNull();

        // 3.57: a series without a trailer keeps the button, YouTube looks
        // for it.
        selectedItem.update(
            (item) =>
                ({
                    ...item,
                    info: {
                        ...(item as unknown as { info: object }).info,
                        tmdb_trailer: '',
                    },
                }) as never
        );
        await stabilize();
        expect(fixture.componentInstance.heroPresenter.trailerEmbedUrl()).toBe(
            null
        );
        expect(row()).toContain('series-trailer');
    });

    it('drops its buttons while an episode plays inline', async () => {
        (
            host().querySelector(
                '[data-testid="series-quick-start"]'
            ) as HTMLButtonElement
        ).click();
        await stabilize();
        await new Promise((resolve) => setTimeout(resolve));
        await stabilize();

        expect(fixture.componentInstance.inlinePlayback()).not.toBeNull();
        expect(row()).toEqual([]);
    });

    it('keeps the place of « Lire » while the seasons are on their way', async () => {
        serialSeasonsResource.set([]);
        isSerialSeasonsLoading.set(true);
        await stabilize();

        expect(
            host().querySelector(
                '[data-testid="season-container"] app-detail-action-skeleton'
            )
        ).not.toBeNull();
        // No count for seasons not there yet.
        expect(
            host().querySelector('[data-test-id="series-season-count"]')
        ).toBeNull();
    });

    it('counts the seasons, those of a lazy series still to load too', async () => {
        selectedContentType.set('vod');
        selectedItem.update((item) => ({ ...item, is_series: '1' }) as never);
        vodSeriesSeasonsResource.set([
            { id: '1', season_number: '1', name: 'Season 1' },
            { id: '2', season_number: '2', name: 'Season 2' },
            { id: '3', season_number: '3', name: 'Season 3' },
        ]);
        await stabilize();

        expect(fixture.componentInstance.unloadedVodSeasonKeys()).toHaveLength(
            3
        );
        expect(fixture.componentInstance.heroPresenter.seasonCount()).toBe(3);
        expect(chips()).toContain('PORTALS.DETAIL.SEASON_COUNT_OTHER');
    });
});
