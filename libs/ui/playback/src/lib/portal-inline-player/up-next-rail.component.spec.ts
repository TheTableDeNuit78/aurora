import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { UpNextRailComponent } from './up-next-rail.component';
import type { UpNextRailItem } from './up-next-rail.util';

function items(
    count: number,
    playingIndex: number,
    firstId = 100
): UpNextRailItem[] {
    return Array.from({ length: count }, (_, index) => ({
        id: firstId + index,
        label: `S01E${String(index + 1).padStart(2, '0')}`,
        episodeNumber: index + 1,
        title: `Some Show - Episode ${index + 1}`,
        name: `Episode ${index + 1}`,
        thumbnailUrl: null,
        progressPercent: null,
        watched: false,
        isPlaying: index === playingIndex,
        episode: { id: firstId + index },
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

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
    });

    const list = (): HTMLElement =>
        fixture.nativeElement.querySelector('.up-next__list');
    const rows = (): HTMLElement[] =>
        Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-testid="up-next-episode"]'
            )
        );
    /** The room of the rows still to build, in px; 80 for a row. */
    const tall = (child: Element): number =>
        child.classList.contains('up-next__room')
            ? parseFloat((child as HTMLElement).style.height)
            : 80;
    /** jsdom has no layout: 80 px rows, under what is above them. */
    function layOut(listHeight = 240): void {
        jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(
            listHeight
        );
        jest.spyOn(
            HTMLElement.prototype,
            'offsetHeight',
            'get'
        ).mockReturnValue(80);
        jest.spyOn(
            HTMLElement.prototype,
            'offsetTop',
            'get'
        ).mockImplementation(function (this: HTMLElement) {
            const all = Array.from(this.parentElement?.children ?? []);
            return all
                .slice(0, all.indexOf(this))
                .reduce((top, child) => top + tall(child), 0);
        });
    }

    // 5-EPISODE-SUIVANTS-SOUS-L-ECRAN-F7 — the lock of the cause: a click on
    // an episode built the rows of its whole season before its first image.
    // jsdom's window is 768 px high: 70% of it shows 7 rows.
    // First in this file, on purpose: Angular's own frame is number 1 there.
    describe('the rows it builds first', () => {
        let frames: Map<number, FrameRequestCallback>;

        beforeEach(() => {
            // Angular asks for a frame before these are faked and calls it off
            // in the first change detection: ours must never have its number.
            let asked = 1_000_000;
            frames = new Map();
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => {
                    frames.set(++asked, callback);
                    return asked;
                }
            );
            jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
                (frame) => {
                    frames.delete(frame);
                }
            );
            layOut(537);
        });

        afterEach(() => document.documentElement.classList.remove('tv-shell'));

        /** A rail just docked beside the episode that starts. */
        function open(count: number, playing: number): void {
            fixture.destroy();
            fixture = TestBed.createComponent(UpNextRailComponent);
            show(items(count, playing));
        }
        function show(season: UpNextRailItem[]): void {
            fixture.componentRef.setInput('items', season);
            fixture.detectChanges();
        }

        /** The first and the last episode built; the others keep their room. */
        function built(): [number, number] {
            fixture.detectChanges();
            const all = Array.from(list().children);
            const numbers = rows().map((row) =>
                Number(/E(\d+)/.exec(row.textContent ?? '')?.[1])
            );
            const first = numbers[0];
            expect(numbers).toEqual(numbers.map((_, index) => first + index));
            expect(rows()[0].offsetTop).toBe((first - 1) * 80);
            expect(all.reduce((height, child) => height + tall(child), 0)).toBe(
                fixture.componentInstance.items().length * 80
            );
            return [first, numbers[numbers.length - 1]];
        }

        /** The frame's callbacks, which run before the image is drawn. */
        function runFrame(): void {
            const due = [...frames.values()];
            frames.clear();
            due.forEach((frame) => frame(0));
        }
        const settle = () => new Promise((done) => setTimeout(done, 0));
        async function drawImage(): Promise<void> {
            runFrame();
            await settle();
            fixture.detectChanges();
        }

        it('those in sight around the one that plays, then the others a few at a time, each lot after an image', async () => {
            open(300, 149);
            expect(built()).toEqual([147, 153]);
            // Centred at once, on the room of the rows above.
            const centred = 149 * 80 - 537 / 2 + 80 / 2;
            expect(list().scrollTop).toBe(centred);
            const inSight = rows();

            runFrame();
            expect(built()).toEqual([147, 153]);
            // The film moves on before the others come: nothing starts again.
            show(
                items(300, 149).map((item) =>
                    item.isPlaying ? { ...item, progressPercent: 40 } : item
                )
            );
            await settle();
            expect(built()).toEqual([123, 177]);
            await drawImage();
            expect(built()).toEqual([99, 201]);

            for (let lot = 0; lot < 5; lot++) await drawImage();
            expect(built()).toEqual([1, 300]);
            expect(list().children).toHaveLength(300);
            // The rows in sight are still the ones first drawn, where they were.
            const kept = rows().slice(146, 153);
            expect(kept.map((row, index) => row === inSight[index])).toEqual(
                Array(7).fill(true)
            );
            expect(list().scrollTop).toBe(centred);
            await drawImage();
            expect(frames.size).toBe(0);
        });

        it('leaves no hole at either end of the season, nor when another episode or season plays', async () => {
            // In sight from the top, where the list stays.
            open(300, 4);
            expect(list().scrollTop).toBe(0);
            expect(built()).toEqual([1, 8]);
            open(300, 299);
            expect(built()).toEqual([294, 300]);

            open(300, 149);
            await drawImage();
            show(items(300, 150));
            // The same season keeps the rows it has.
            expect(built()).toEqual([123, 177]);
            // Another one: a screenful on each side, since the list stays where
            // it is when the row is in sight there.
            show(items(40, 19, 900));
            expect(built()).toEqual([13, 27]);

            // The player closed: nothing left on its way.
            fixture.destroy();
            await settle();
            expect(frames.size).toBe(0);
        });

        // A phone lays the whole page out to tell its window's size: a size no
        // resize told of is a question asked.
        it('asks for the window’s size at a resize alone, never as it is built', () => {
            const { innerHeight } = window;
            Object.assign(window, { innerHeight: 2 * innerHeight });
            try {
                open(300, 149);
                expect(built()).toEqual([147, 153]);
                window.dispatchEvent(new Event('resize'));
                open(300, 149);
                // The list is 720 px at the most.
                expect(built()).toEqual([146, 154]);
            } finally {
                Object.assign(window, { innerHeight });
            }
        });

        it('the TV draws them all at once', () => {
            document.documentElement.classList.add('tv-shell');
            open(300, 149);
            expect(built()).toEqual([1, 300]);
        });
    });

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
