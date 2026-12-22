import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent, type GridListItem } from './grid-list.component';

// A favourite channel gone from its provider's catalogue keeps its tile, its
// logo faded under the old round « ⚠ » (`styles.css:3380-3395`), and says
// which. What a provider does not answer is never marked on a card any more
// (3R-ENLEVER-NE-REPONDENT-PAS-F4, Hugo, 18 Dec 2026 at 23:19).
describe('GridListComponent — a channel gone from the catalogue (unavailable)', () => {
    const GONE = 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING';
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;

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
        host = fixture.nativeElement as HTMLElement;
    });

    const channels = (): GridListItem[] => [
        { xtream_id: 101, title: 'TF1', stream_icon: '' },
        { xtream_id: 102, title: 'France 2', stream_icon: '' },
        { title: 'No provider id', stream_icon: '' },
    ];
    const show = (unavailable: ReadonlyMap<string, string> | null) => {
        fixture.componentRef.setInput('items', channels());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('unavailable', unavailable);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const badge = (card: HTMLElement) =>
        card.querySelector<HTMLElement>(
            '[data-test-id="channel-tile-unavailable"]'
        );
    const faded = (card: HTMLElement) =>
        card.classList.contains('grid-card--unavailable');

    it('puts the « ⚠ » on its tile only, with the words it was given', () => {
        const [tf1, france2, unnumbered] = show(new Map([['102', GONE]]));

        expect([tf1, unnumbered].map(badge)).toEqual([null, null]);
        const mark = badge(france2);
        expect(mark?.getAttribute('title')).toBe(GONE);
        expect(mark?.querySelector('mat-icon')?.getAttribute('svgicon')).toBe(
            'warning'
        );
        // Not inside the logo, which fades: the mark stays whole.
        expect(mark?.closest('.channel-tile-logo')).toBeNull();
        expect([tf1, france2, unnumbered].map(faded)).toEqual([
            false,
            true,
            false,
        ]);
    });

    it('says it in the tile’s name', () => {
        const [tf1, france2] = show(new Map([['102', GONE]]));

        expect(tf1.getAttribute('aria-label')).not.toContain(GONE);
        expect(france2.getAttribute('aria-label')).toContain(` · ${GONE}`);
    });

    it('marks nothing without a list: no ⚠, no hourglass, no faded card', () => {
        const cards = show(null);

        expect(cards).toHaveLength(3);
        expect(cards.map(badge)).toEqual([null, null, null]);
        expect(cards.map(faded)).toEqual([false, false, false]);
        expect(host.innerHTML).not.toMatch(/muted|unchecked|hourglass/);
    });
});
