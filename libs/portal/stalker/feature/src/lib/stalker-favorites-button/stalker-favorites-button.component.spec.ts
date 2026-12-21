import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { PlaylistsService } from '@iptvnator/services';
import { of } from 'rxjs';
import { FavoritesButtonComponent } from './stalker-favorites-button.component';

describe('FavoritesButtonComponent', () => {
    let fixture: ComponentFixture<FavoritesButtonComponent>;
    let selectedContentType: ReturnType<typeof signal<'vod' | 'series'>>;
    let addToFavorites: jest.Mock;
    let favorites: ReturnType<typeof signal<unknown[]>>;

    beforeEach(async () => {
        selectedContentType = signal<'vod' | 'series'>('series');
        favorites = signal<unknown[]>([]);
        addToFavorites = jest.fn((_item: unknown, onDone?: () => void) => {
            onDone?.();
        });

        await TestBed.configureTestingModule({
            imports: [
                FavoritesButtonComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: StalkerStore,
                    useValue: {
                        currentPlaylist: signal({ _id: 'stalker-1' }),
                        selectedContentType,
                        addToFavorites,
                        removeFromFavorites: jest.fn(),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPortalFavorites: jest.fn(() => of(favorites())),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(FavoritesButtonComponent);
    });

    afterEach(() => {
        fixture?.destroy();
    });

    // The old sheet's `.titleFav`, as under the Xtream series title.
    it('draws the star of the title, full once the series is a favorite', async () => {
        fixture.componentRef.setInput('itemId', '30001');
        fixture.componentRef.setInput('item', {
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: { name: 'Regular Series', movie_image: 'series.jpg' },
        });
        fixture.componentRef.setInput('appearance', 'icon');
        fixture.detectChanges();
        const star = () =>
            fixture.nativeElement.querySelector(
                '[data-testid="series-favorite-toggle"]'
            ) as HTMLElement;
        const glyph = () =>
            star()
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name');

        expect(star().classList).toContain('icon-btn--title');
        expect(glyph()).toBe('star_border');
        expect(star().getAttribute('aria-pressed')).toBe('false');

        favorites.set([{ id: '30001', series_id: '30001' }]);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        fixture.detectChanges();

        expect(glyph()).toBe('star');
        expect(star().getAttribute('aria-pressed')).toBe('true');
    });

    // H26 4-5: in the row under the seasons, « ☆ Favoris » with its word,
    // its full action as its name, the star yellow once a favourite.
    it('draws « Favoris » for the row, its word shown and its action named', async () => {
        fixture.componentRef.setInput('itemId', '30001');
        fixture.componentRef.setInput('item', {
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: { name: 'Regular Series', movie_image: 'series.jpg' },
        });
        fixture.componentRef.setInput('appearance', 'bar');
        fixture.detectChanges();
        const button = () =>
            fixture.nativeElement.querySelector(
                '[data-testid="series-favorite-toggle"]'
            ) as HTMLElement;

        expect(button().classList).toContain('play-btn--secondary');
        expect(button().classList).toContain('play-btn--favorite');
        expect(button().textContent?.trim()).toBe(
            'PORTALS.DETAIL.BAR_FAVORITES'
        );
        expect(button().getAttribute('aria-label')).toBe(
            'PORTALS.ADD_TO_FAVORITES'
        );
        expect(button().getAttribute('aria-pressed')).toBe('false');
        expect(
            button()
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star_border');

        favorites.set([{ id: '30001', series_id: '30001' }]);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(button().classList).toContain('is-active');
        expect(button().getAttribute('aria-label')).toBe(
            'PORTALS.REMOVE_FROM_FAVORITES'
        );
        expect(button().getAttribute('aria-pressed')).toBe('true');
        expect(
            button()
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star');
    });

    it('preserves VOD-series favorite payload shape from the VOD series view', () => {
        selectedContentType.set('vod');
        fixture.componentRef.setInput('itemId', '1507');
        fixture.componentRef.setInput('item', {
            id: '1507',
            cmd: '/media/file_1507.mpg',
            category_id: '2001',
            is_series: '1',
            info: {
                name: 'VOD Flagged Series',
                movie_image: 'poster.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '1507',
                category_id: '2001',
                is_series: true,
                title: 'VOD Flagged Series',
                cover: 'poster.jpg',
            }),
            expect.any(Function)
        );
        expect(addToFavorites.mock.calls[0][0]).not.toHaveProperty('series_id');
    });

    it('preserves embedded VOD series arrays in favorite payloads', () => {
        selectedContentType.set('vod');
        fixture.componentRef.setInput('itemId', '20001');
        fixture.componentRef.setInput('item', {
            id: '20001',
            cmd: '/media/file_20001.mpg',
            category_id: '2001',
            series: [1, 2],
            info: {
                name: 'Embedded Series',
                movie_image: 'embedded.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '20001',
                category_id: '2001',
                series: [1, 2],
                title: 'Embedded Series',
                cover: 'embedded.jpg',
            }),
            expect.any(Function)
        );
        expect(addToFavorites.mock.calls[0][0]).not.toHaveProperty('series_id');
    });

    it('writes regular Stalker series favorites with series_id', () => {
        selectedContentType.set('series');
        fixture.componentRef.setInput('itemId', '30001');
        fixture.componentRef.setInput('item', {
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: {
                name: 'Regular Series',
                movie_image: 'series.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                series_id: '30001',
                category_id: 'series',
                title: 'Regular Series',
                cover: 'series.jpg',
            }),
            expect.any(Function)
        );
    });
});
