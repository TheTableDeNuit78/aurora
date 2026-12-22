import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { UpNextRailComponent } from './up-next-rail.component';
import type { UpNextRailItem } from './up-next-rail.util';

function items(count: number, playingIndex: number): UpNextRailItem[] {
    return Array.from({ length: count }, (_, index) => ({
        id: 100 + index,
        label: `S01E${String(index + 1).padStart(2, '0')}`,
        title: `Episode ${index + 1}`,
        thumbnailUrl: null,
        progressPercent: null,
        isPlaying: index === playingIndex,
        episode: { id: 100 + index },
    }));
}

// S2-8 (Hugo, 28 Nov 2026 at 20:38: « quand je clique sur l'épisode 3,
// l'épisode 1 et 2 est masqué. Donc je peux pas revenir dessus »): the
// episodes before the playing one stay in the rail, above it, and the list
// opens on the playing row.
describe('UpNextRailComponent (S2-8)', () => {
    let fixture: ComponentFixture<UpNextRailComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [UpNextRailComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(UpNextRailComponent);
    });

    afterEach(() => fixture.destroy());

    const list = (): HTMLElement =>
        fixture.nativeElement.querySelector('.up-next__list');
    const rows = (): HTMLElement[] =>
        Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-testid="up-next-episode"]'
            )
        );
    /** jsdom has no layout: 80 px rows in a 240 px list. */
    function layOut(): void {
        Object.defineProperty(list(), 'clientHeight', {
            configurable: true,
            value: 240,
        });
        rows().forEach((row, index) => {
            Object.defineProperty(row, 'offsetTop', {
                configurable: true,
                value: index * 80,
            });
            Object.defineProperty(row, 'offsetHeight', {
                configurable: true,
                value: 80,
            });
        });
    }

    it('lists the episodes before the playing one above it', () => {
        fixture.componentRef.setInput('items', items(5, 2));
        fixture.detectChanges();

        expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([
            null,
            null,
            'true',
            null,
            null,
        ]);
        expect(rows()[0].textContent).toContain('S01E01');
    });

    it('opens on the playing row, centred, once per episode — a progress update never moves the list', () => {
        fixture.componentRef.setInput('items', items(12, 0));
        fixture.detectChanges();
        layOut();
        expect(list().scrollTop).toBe(0);

        // Playback moves to the 9th episode: out of the 0..240 view.
        fixture.componentRef.setInput('items', items(12, 8));
        fixture.detectChanges();
        // 8 * 80 - 240 / 2 + 80 / 2
        expect(list().scrollTop).toBe(560);

        // The user scrolls back up to the first episodes; the same episode's
        // progress rebuilds the items without dragging them back.
        list().scrollTop = 0;
        const progressed = items(12, 8).map((item) =>
            item.isPlaying ? { ...item, progressPercent: 40 } : item
        );
        fixture.componentRef.setInput('items', progressed);
        fixture.detectChanges();
        expect(list().scrollTop).toBe(0);
    });

    it('leaves the list where it is when the playing row is already in view', () => {
        fixture.componentRef.setInput('items', items(12, 0));
        fixture.detectChanges();
        layOut();

        fixture.componentRef.setInput('items', items(12, 1));
        fixture.detectChanges();

        expect(list().scrollTop).toBe(0);
    });

    it('still ignores a click on the playing row, and plays an earlier one', () => {
        const selected: UpNextRailItem[] = [];
        fixture.componentInstance.episodeSelected.subscribe((item) =>
            selected.push(item)
        );
        fixture.componentRef.setInput('items', items(4, 2));
        fixture.detectChanges();

        rows()[2].click();
        rows()[0].click();

        expect(selected.map((item) => item.label)).toEqual(['S01E01']);
    });
});
