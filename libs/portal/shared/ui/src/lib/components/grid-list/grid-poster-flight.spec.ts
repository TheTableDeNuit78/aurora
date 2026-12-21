import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { PosterFlight } from '@iptvnator/ui/components';
import { MockPipe } from 'ng-mocks';
import { GridListComponent } from './grid-list.component';
import { gridFlightKey, gridPaintedPoster } from './grid-poster-flight';

describe('gridFlightKey (D604: which cards hand their poster over)', () => {
    it('names a film card of the old Films grid by its id', () => {
        expect(gridFlightKey({ xtream_id: 12 }, true)).toBe('12');
        expect(gridFlightKey({ stream_id: '34' }, true)).toBe('34');
        expect(gridFlightKey({ id: 5 }, true)).toBe('5');
        expect(gridFlightKey({ xtream_id: 12, is_series: 0 }, true)).toBe('12');
    });

    it('lets a series open its sheet with nothing handed, as the old Series card', () => {
        expect(gridFlightKey({ series_id: 9 }, true)).toBeNull();
        expect(
            gridFlightKey({ xtream_id: 9, type: 'series' }, true)
        ).toBeNull();
        expect(
            gridFlightKey({ xtream_id: 9, is_series: '1' }, true)
        ).toBeNull();
        expect(
            gridFlightKey({ xtream_id: 9, is_series: true }, true)
        ).toBeNull();
    });

    it('leaves IPTVnator cards, and cards with no id, out', () => {
        expect(gridFlightKey({ xtream_id: 12 }, false)).toBeNull();
        expect(gridFlightKey({}, true)).toBeNull();
        expect(gridFlightKey({ xtream_id: '' }, true)).toBeNull();
    });
});

describe('GridListComponent — a film card hands its poster to its sheet (D604, C150 c)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let handOver: jest.SpyInstance;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(GridListComponent);
        handOver = jest
            .spyOn(TestBed.inject(PosterFlight), 'handOver')
            .mockImplementation(() => undefined);
    });

    const render = (aurora: boolean, items: readonly object[]) => {
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', 'vod');
        if (aurora) fixture.componentRef.setInput('auroraCards', true);
        fixture.detectChanges();
        return Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLElement>('mat-card')
        );
    };
    const FILM = {
        xtream_id: 7,
        title: 'EN - Black Harbor (2026)',
        poster_url: 'bh.jpg',
    };
    const SERIES = { series_id: 8, title: 'EN - Open Late', cover: 'ol.jpg' };

    it('marks the film cards only, by their id', () => {
        const [film, series] = render(true, [FILM, SERIES]);
        expect(film.getAttribute('data-poster-flight')).toBe('7');
        expect(series.hasAttribute('data-poster-flight')).toBe(false);
        fixture = TestBed.createComponent(GridListComponent);
        const [plain] = render(false, [FILM]);
        expect(plain.hasAttribute('data-poster-flight')).toBe(false);
    });

    it('hands the card poster over, then opens the film — by click, Enter or Space', () => {
        const opened: unknown[] = [];
        fixture.componentInstance.itemClicked.subscribe((item) => {
            expect(handOver).toHaveBeenCalledTimes(opened.length + 1);
            opened.push(item);
        });
        const [film] = render(true, [FILM]);
        film.click();
        film.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        film.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
        expect(opened).toEqual([FILM, FILM, FILM]);
        // Not painted yet: « no poster », the sheet keeps its shimmer.
        expect(handOver).toHaveBeenCalledWith(null);
    });

    it('opens a series with nothing handed', () => {
        const opened: unknown[] = [];
        fixture.componentInstance.itemClicked.subscribe((item) =>
            opened.push(item)
        );
        const [series] = render(true, [SERIES]);
        series.click();
        expect(opened).toEqual([SERIES]);
        expect(handOver).not.toHaveBeenCalled();
    });

    it('hands the painted poster over once it has loaded', () => {
        const [film] = render(true, [FILM]);
        const poster = film.querySelector(
            '.card-thumbnail-container'
        ) as HTMLElement;
        const image = poster.querySelector(
            'img.stream-icon'
        ) as HTMLImageElement;
        expect(gridPaintedPoster(poster)).toBeNull();
        image.dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(image.classList).toContain('is-loaded');
        expect(gridPaintedPoster(poster)).toBe(image.src);
        film.click();
        expect(handOver).toHaveBeenCalledWith(image.src);
    });
});
