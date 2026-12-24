import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIcon } from '@angular/material/icon';
import { SHEET_PREFETCH_DWELL_MS } from '@iptvnator/ui/components';
import { TranslateModule } from '@ngx-translate/core';
import { CatalogFeaturedComponent } from './catalog-featured.component';

function press(): Event {
    const event = new Event('pointerdown');
    Object.defineProperty(event, 'button', { value: 0 });
    Object.defineProperty(event, 'isPrimary', { value: true });
    return event;
}

describe('CatalogFeaturedComponent', () => {
    let fixture: ComponentFixture<CatalogFeaturedComponent>;
    const item = { title: 'Zodiac', xtream_id: 7 };

    beforeEach(async () => {
        jest.useFakeTimers();
        await TestBed.configureTestingModule({
            imports: [CatalogFeaturedComponent, TranslateModule.forRoot()],
        })
            .overrideComponent(CatalogFeaturedComponent, {
                remove: { imports: [MatIcon] },
                add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(CatalogFeaturedComponent);
        fixture.componentRef.setInput('featured', {
            item,
            title: 'Zodiac',
            poster: null,
            recentlyAdded: false,
            year: null,
            rating: null,
        });
        fixture.detectChanges();
    });

    afterEach(() => jest.useRealTimers());

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): « Détails » held by the pointer for 0.15 s asks for the featured
    // title's sheet, and at once when the main button goes down on it.
    it('asks for the featured sheet when « Détails » holds the pointer, at once when pressed', () => {
        const asked: { item: unknown; urgent: boolean }[] = [];
        fixture.componentInstance.prefetch.subscribe((event) =>
            asked.push(event)
        );
        const open = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="catalog-featured-open"]'
        ) as HTMLElement;

        open.dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 1);
        expect(asked).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(asked).toEqual([{ item, urgent: false }]);

        open.dispatchEvent(new Event('pointerleave'));
        open.dispatchEvent(press());
        expect(asked).toEqual([
            { item, urgent: false },
            { item, urgent: true },
        ]);
    });

    it('opens the featured title on « Détails »', () => {
        const opened = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);
        (
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="catalog-featured-open"]'
            ) as HTMLButtonElement
        ).click();
        expect(opened).toHaveBeenCalledWith(item);
    });
});
