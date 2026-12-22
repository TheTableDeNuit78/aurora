import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { UpNextRailComponent } from './up-next-rail.component';
import type { UpNextRailItem } from './up-next-rail.util';

function items(count: number, playingIndex: number): UpNextRailItem[] {
    return Array.from({ length: count }, (_, index) => ({
        id: 100 + index,
        label: `S01E${String(index + 1).padStart(2, '0')}`,
        episodeNumber: index + 1,
        title: `Some Show - Episode ${index + 1}`,
        name: `Episode ${index + 1}`,
        thumbnailUrl: null,
        progressPercent: null,
        watched: false,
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

    // 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the rows of the
    // fullscreen list, on the series sheet's own.
    describe('a row is the fullscreen list’s', () => {
        const text = (row: HTMLElement, part: string): string | undefined =>
            row
                .querySelector(`.up-next__${part}`)
                ?.textContent?.replace(/\s+/g, ' ')
                .trim();

        function show(...changes: Partial<UpNextRailItem>[]): HTMLElement[] {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('fr', {
                PORTALS: {
                    NOW_PLAYING: 'En cours de lecture',
                    DETAIL: { EPISODE_NUMBER: 'Épisode {{episode}}' },
                },
                XTREAM: { WATCHED: 'Vu' },
            });
            translate.use('fr');
            fixture.componentRef.setInput(
                'items',
                items(changes.length, 0).map((item, index) => ({
                    ...item,
                    ...changes[index],
                }))
            );
            fixture.detectChanges();
            return rows();
        }

        it('says the code, then the episode’s own name, never the series’', () => {
            const [playing, named, unnamed] = show(
                { name: 'Pilote' },
                { name: 'Matière grise' },
                { name: '' }
            );

            expect(text(playing, 'label')).toBe('S01E01 En cours de lecture');
            // The e2e reads the code as the label's first text.
            expect(
                playing
                    .querySelector('.up-next__label')
                    ?.firstChild?.textContent?.trim()
            ).toBe('S01E01');
            expect(text(named, 'label')).toBe('S01E02');
            expect(text(named, 'title')).toBe('Matière grise');
            expect(text(unnamed, 'title')).toBe('Épisode 3');
            expect(fixture.nativeElement.textContent).not.toContain(
                'Some Show'
            );
        });

        it('writes the number where there is no picture, or one that fails', () => {
            const [none, broken] = show(
                {},
                { thumbnailUrl: 'https://img.test/2.jpg' }
            );
            expect(text(none, 'number')).toBe('01');
            expect(text(broken, 'number')).toBeUndefined();

            broken.querySelector('img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();

            expect(broken.querySelector('img')).toBeNull();
            expect(text(broken, 'number')).toBe('02');
        });

        it('ticks a watched episode, out loud too, but not the one that plays', () => {
            const [playing, watched, fresh] = show(
                { watched: true, progressPercent: 95 },
                { watched: true, progressPercent: 100 },
                {}
            );
            const ticked = (row: HTMLElement): boolean[] => [
                !!row.querySelector('.up-next__watched'),
                !!row.querySelector('.cdk-visually-hidden'),
            ];

            expect(ticked(playing)).toEqual([false, false]);
            expect(ticked(watched)).toEqual([true, true]);
            expect(watched.textContent).toContain('Vu');
            expect(ticked(fresh)).toEqual([false, false]);
        });

        it('shows the ▶ on every row but the one that plays, which has the equalizer', () => {
            const [playing, next] = show({}, {});

            expect(playing.querySelector('.up-next__play mat-icon')).not.toBe(
                null
            );
            expect(playing.querySelector('.up-next__play-glyph')).toBeNull();
            expect(next.querySelector('.up-next__play mat-icon')).toBeNull();
            expect(next.querySelector('.up-next__play-glyph')).not.toBeNull();
        });
    });
});
