import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SHEET_PREFETCH_DWELL_MS } from '../sheet-prefetch/sheet-prefetch.directive';
import { SimilarRailComponent } from './similar-rail.component';

describe('SimilarRailComponent', () => {
    let fixture: ComponentFixture<SimilarRailComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SimilarRailComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(SimilarRailComponent);
        fixture.componentRef.setInput('title', 'Similar');
        fixture.componentRef.setInput('items', [
            { key: 'a', title: 'Ted K', posterUrl: 'ted.jpg', year: 2021 },
            {
                key: 'b',
                title: 'Zodiac',
                posterUrl: null,
                year: null,
                tooltip: 'Backup',
            },
        ]);
        fixture.detectChanges();
    });

    it('renders the year, no source line, and a letter fallback', () => {
        const host = fixture.nativeElement as HTMLElement;
        const cards = host.querySelectorAll('.similar-card');
        expect(cards).toHaveLength(2);
        expect(cards[0].textContent).toContain('2021');
        expect(
            cards[1]
                .querySelector('.similar-card__poster--fallback')
                ?.textContent?.trim()
        ).toBe('Z');
        expect(cards[1].getAttribute('title')).toBe('Backup');
        expect(host.textContent).not.toContain('http');
    });

    it('emits the item on click and swaps a broken poster for the fallback', () => {
        const host = fixture.nativeElement as HTMLElement;
        const spy = jest.fn();
        fixture.componentInstance.selected.subscribe(spy);
        host.querySelector<HTMLButtonElement>('.similar-card')!.click();
        expect(spy).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }));

        host.querySelector<HTMLImageElement>(
            'img.similar-card__poster'
        )!.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(
            host.querySelectorAll('.similar-card__poster--fallback')
        ).toHaveLength(2);
    });

    // 5-AFFICHES-TAILLE-RANGEES-FICHE-F8: a 500px picture for a 132px card,
    // at another address than the grid's and the sheet's.
    it('asks for its posters at the size the cards ask, then as given', () => {
        const tmdb = (size: string) =>
            `https://image.tmdb.org/t/p/${size}/ted.jpg`;
        fixture.componentRef.setInput('items', [
            { key: 'a', title: 'Ted K', posterUrl: tmdb('w500'), year: 2021 },
            {
                key: 'b',
                title: 'Zodiac',
                posterUrl: tmdb('w600_and_h900_bestv2'),
                year: 2007,
            },
        ]);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const pictures = () =>
            [
                ...host.querySelectorAll<HTMLImageElement>(
                    'img.similar-card__poster'
                ),
            ].map((image) => image.getAttribute('src'));
        expect(pictures()).toEqual([tmdb('w342'), tmdb('w342')]);

        host.querySelector('img.similar-card__poster')?.dispatchEvent(
            new Event('error')
        );
        fixture.detectChanges();
        expect(pictures()).toEqual([tmdb('w600_and_h900_bestv2')]);
    });

    // 5-FICHE-PLACES-LUES-AVANT-L-IMAGE-F5: read while the sheet is being
    // built, the row's width cost one layout more.
    it('reads its width once the browser has told its size, and shows its arrows in that image', () => {
        fixture.destroy();
        const told: ResizeObserverCallback[] = [];
        const real = globalThis.ResizeObserver;
        globalThis.ResizeObserver = class {
            constructor(tell: ResizeObserverCallback) {
                told.push(tell);
            }
            observe = jest.fn();
            unobserve = jest.fn();
            disconnect = jest.fn();
        };
        const wide = jest
            .spyOn(Element.prototype, 'scrollWidth', 'get')
            .mockReturnValue(900);
        try {
            const sheet = TestBed.createComponent(SimilarRailComponent);
            sheet.componentRef.setInput('title', 'Similar');
            sheet.componentRef.setInput('items', [
                { key: 'a', title: 'Ted K', posterUrl: null, year: 2021 },
            ]);
            sheet.detectChanges();
            const arrows = () =>
                sheet.nativeElement.querySelectorAll('.rail__arrow').length;
            expect(told).toHaveLength(1);
            expect(wide).not.toHaveBeenCalled();
            expect(arrows()).toBe(0);

            told[0]([], {} as ResizeObserver);
            expect(arrows()).toBe(2);
            sheet.destroy();
        } finally {
            wide.mockRestore();
            globalThis.ResizeObserver = real;
        }
    });

    // Idea 20: the saga's row is a second rail on the same sheet; each one
    // needs its own end-to-end hook, « Similaires » keeping its old one.
    it('names its row « tmdb-similar » for the end-to-end tests, or the name its host gives', () => {
        const host = fixture.nativeElement as HTMLElement;
        const row = () => host.querySelector('app-detail-rail');
        expect(row()?.getAttribute('data-test-id')).toBe('tmdb-similar');

        fixture.componentRef.setInput('testId', 'tmdb-saga');
        fixture.detectChanges();
        expect(row()?.getAttribute('data-test-id')).toBe('tmdb-saga');
    });

    // Seen in the exe on 23 Nov 2026: « FR - Le Château de ma mère (1990) »,
    // then « 1990 », under the poster. The old row (RelatedRow.tsx:128-130,
    // notes/ecrans-ancien/fiche-film.md:172, 188-191): the title, the year
    // under it, the language framed on the poster.
    it('writes the name clean, the year once, and the language on the poster', () => {
        fixture.componentRef.setInput('items', [
            {
                key: 'c',
                title: 'FR - Le Château de ma mère (1990)',
                posterUrl: 'chateau.jpg',
                year: 1990,
            },
            {
                key: 'd',
                title: 'FR - Le temps des secrets (2022)',
                posterUrl: null,
                year: 2007,
            },
            { key: 'e', title: 'Zodiac', posterUrl: 'z.jpg', year: 2007 },
        ]);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const cards = Array.from(host.querySelectorAll('.similar-card'));
        const text = (card: Element, selector: string) =>
            card.querySelector(selector)?.textContent?.trim();

        expect(text(cards[0], '.similar-card__title')).toBe(
            'Le Château de ma mère'
        );
        expect(text(cards[0], '.similar-card__year')).toBe('1990');
        expect(text(cards[0], '.similar-card__language')).toBe('FR');
        expect(cards[0].querySelector('img')?.getAttribute('alt')).toBe(
            'Le Château de ma mère'
        );
        // The bubble keeps the provider's whole name.
        expect(cards[0].getAttribute('title')).toBe(
            'FR - Le Château de ma mère (1990)'
        );
        // The provider's year: that of the film the card opens.
        expect(text(cards[1], '.similar-card__year')).toBe('2022');
        expect(text(cards[1], '.similar-card__poster--fallback')).toBe('L');
        expect(text(cards[1], '.similar-card__language')).toBe('FR');
        // No tag: no frame, the name as it came.
        expect(text(cards[2], '.similar-card__title')).toBe('Zodiac');
        expect(cards[2].querySelector('.similar-card__language')).toBeNull();
    });

    // C145 d2: a poster the pointer rests on for 0.15 s asks for its sheet,
    // and at once when the main button goes down — its host fetches it.
    it('asks for the sheet of the poster the pointer rests on, at once when pressed', () => {
        jest.useFakeTimers();
        try {
            const host = fixture.nativeElement as HTMLElement;
            const cards = host.querySelectorAll<HTMLElement>('.similar-card');
            const asked: { key: string; urgent: boolean }[] = [];
            fixture.componentInstance.itemPrefetch.subscribe(
                ({ item, urgent }) => asked.push({ key: item.key, urgent })
            );
            cards[0].dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 1);
            expect(asked).toEqual([]);
            jest.advanceTimersByTime(1);
            expect(asked).toEqual([{ key: 'a', urgent: false }]);

            const press = new Event('pointerdown');
            Object.defineProperty(press, 'button', { value: 0 });
            Object.defineProperty(press, 'isPrimary', { value: true });
            cards[1].dispatchEvent(press);
            expect(asked).toEqual([
                { key: 'a', urgent: false },
                { key: 'b', urgent: true },
            ]);
        } finally {
            jest.useRealTimers();
        }
    });
});
