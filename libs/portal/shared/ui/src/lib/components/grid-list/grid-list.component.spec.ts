import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { MockComponent, MockPipe } from 'ng-mocks';
import { SettingsStore } from '@iptvnator/services';
import { PicturesKept, WindowSize } from '@iptvnator/ui/components';
import { drawnIcon, iconDrawing } from '@iptvnator/ui/icons/testing';
import { formatGridRating, resolveGridRating } from './grid-card-rating';
import { GridListComponent } from './grid-list.component';
import { PlaylistErrorViewComponent } from '../playlist-error-view/playlist-error-view.component';

describe('grid list rating helpers', () => {
    it('rounds numeric ratings to a single decimal place', () => {
        expect(formatGridRating(7.243)).toBe('7.2');
        expect(formatGridRating('6.529')).toBe('6.5');
        expect(formatGridRating('6')).toBe('6.0');
    });

    it('prefers imdb ratings before generic ratings when both are present', () => {
        expect(
            resolveGridRating({
                rating: '6.529',
                rating_imdb: '7.243',
            })
        ).toBe('7.2');
    });

    it('shows no badge for a provider stand-in or an unrated zero', () => {
        for (const value of ['N/A', 'n/a', '-', '0', '0.0', 0]) {
            expect(formatGridRating(value)).toBeUndefined();
        }
    });

    it('falls back to the generic rating when imdb rating is a stand-in', () => {
        expect(
            resolveGridRating({
                rating: '6.5',
                rating_imdb: 'N/A',
            })
        ).toBe('6.5');
        expect(resolveGridRating({ rating: '0', rating_imdb: '-' })).toBe(
            undefined
        );
    });

    it('falls back to the generic rating when imdb rating is blank', () => {
        expect(
            resolveGridRating({
                rating: '5.67',
                rating_imdb: '  ',
            })
        ).toBe('5.7');
    });
});

describe('GridListComponent', () => {
    let fixture: ComponentFixture<GridListComponent>;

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
    });

    // The old `Skeleton`'s 18 cards (communs.md C9, `common.tsx:652`; S2-13).
    it('draws 18 ghost cards while loading, none once loaded', () => {
        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();
        const ghosts = () =>
            fixture.nativeElement.querySelectorAll('.grid-skeleton-card')
                .length;
        expect(ghosts()).toBe(18);
        fixture.componentRef.setInput('items', [{ id: '1', name: 'News' }]);
        fixture.componentRef.setInput('isLoading', false);
        fixture.detectChanges();
        expect(ghosts()).toBe(0);

        // Nor did it ask for the window's size, which a phone lays the whole
        // page out to tell: the first to ask is told the size of now.
        const { innerHeight } = window;
        Object.assign(window, { innerHeight: innerHeight + 1 });
        try {
            expect(TestBed.inject(WindowSize).innerHeight).toBe(
                innerHeight + 1
            );
        } finally {
            Object.assign(window, { innerHeight });
        }
    });

    // C514 A (Hugo, 11 Dec 2026): IPTVnator's hidden "open on double-click"
    // is gone — one click opens a card everywhere, a double-click adds
    // nothing, and the keyboard still opens at once.
    it('opens a card on one click, nothing more on a double-click, at once on Enter', () => {
        const activate = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(activate);
        fixture.componentRef.setInput('items', [{ id: '1', name: 'News' }]);
        fixture.detectChanges();
        expect(
            Object.keys(fixture.componentInstance).includes(
                'activateOnDoubleClick'
            )
        ).toBe(false);
        const card = fixture.nativeElement.querySelector(
            'mat-card'
        ) as HTMLElement;
        card.dispatchEvent(new MouseEvent('click', { detail: 1 }));
        expect(activate).toHaveBeenCalledTimes(1);
        card.dispatchEvent(new MouseEvent('dblclick'));
        expect(activate).toHaveBeenCalledTimes(1);
        card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(activate).toHaveBeenCalledTimes(2);
    });

    // Hugo, 28 Dec 2026 (#3070): a rating never names the site it comes from.
    it.each([
        { rating: '7.5', rating_imdb: '8.2' },
        { rating: '7.5' },
        { rating: '7.5', rating_imdb: '  ' },
    ])('labels a rating without naming its source: %j', (item) => {
        fixture.componentRef.setInput('items', [{ name: 'Movie', ...item }]);
        fixture.detectChanges();

        const rating = fixture.debugElement.query(By.css('.rating'));
        expect(rating.injector.get(MatTooltip).message).toBe('XTREAM.RATING');
    });

    // #5 (20 Nov 2026): the rating star is a plain span, as the veil chevron
    // (R1, 18 Nov 2026) — a MatIcon per rated card cost DOM mutations before
    // the first page of Films. Same classes as MatIcon gives it, hidden from
    // screen readers as MatIcon hides it; since C99 A it holds the registry's
    // full star, not the Material Icons font's ligature.
    it('draws the rating star in a plain span, not a MatIcon per card', () => {
        fixture.componentRef.setInput('items', [
            { name: 'Movie', rating: '7.5' },
            { name: 'Other', rating_imdb: '6.1' },
        ]);
        fixture.detectChanges();

        const ratings = fixture.debugElement.queryAll(By.css('.rating'));
        expect(ratings).toHaveLength(2);
        for (const rating of ratings) {
            const element = rating.nativeElement as HTMLElement;
            const star = element.querySelector('.mat-icon') as HTMLElement;
            expect(star.tagName).toBe('SPAN');
            expect(star.textContent).toBe('');
            expect(drawnIcon(star)).toEqual(iconDrawing('star'));
            expect(star.getAttribute('aria-hidden')).toBe('true');
            expect([...star.classList]).toEqual([
                'mat-icon',
                'notranslate',
                'mat-icon-no-color',
            ]);
            expect(element.querySelector('mat-icon')).toBeNull();
        }
        expect(ratings.map((r) => r.nativeElement.textContent.trim())).toEqual([
            '7.5',
            '6.1',
        ]);
    });

    it('renders live logo cards with stream icons', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel',
                stream_icon: 'channel-logo.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const card = fixture.debugElement.query(By.css('mat-card'));
        const image = fixture.debugElement.query(By.css('.stream-icon'));

        expect(card.nativeElement.classList).toContain('grid-card--logo');
        expect(image.nativeElement.getAttribute('src')).toBe(
            'channel-logo.png'
        );
    });

    it.each(['live', 'vod', 'series'] as const)(
        'does not render a redundant %s type badge in homogeneous grids',
        (type) => {
            fixture.componentRef.setInput('items', [
                { name: 'Catalog item', stream_icon: 'catalog-item.png' },
            ]);
            fixture.componentRef.setInput('type', type);
            fixture.detectChanges();
            expect(
                fixture.debugElement.query(By.css('.type-badge'))
            ).toBeNull();
        }
    );

    it('renders the live placeholder for logo cards without artwork', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel Without Logo',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));
        const placeholder = fixture.debugElement.query(
            By.css('.stream-icon-placeholder')
        );
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(image).toBeNull();
        expect(placeholder).not.toBeNull();
        expect(drawnIcon(placeholderIcon.nativeElement)).toEqual(
            iconDrawing('live_tv')
        );
    });

    it('treats Xtream blank icon URLs as missing live artwork', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel With Blank Icon',
                stream_icon: 'http://example.test/cs/etc/blank-icon.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(image).toBeNull();
        expect(drawnIcon(placeholderIcon.nativeElement)).toEqual(
            iconDrawing('live_tv')
        );
    });

    it('renders the live placeholder when logo artwork fails to load', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel',
                stream_icon: 'broken-channel-logo.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));

        image.nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        const imageAfterError = fixture.debugElement.query(
            By.css('.stream-icon')
        );
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(imageAfterError).toBeNull();
        expect(drawnIcon(placeholderIcon.nativeElement)).toEqual(
            iconDrawing('live_tv')
        );
    });

    // 5-GRILLES-IMAGES-GARDEES-RETOUR-F8: a picture nothing holds goes with
    // the next garbage collection; back here, it came from the disk again.
    it('keeps the posters it drew once the grid is gone, for its own screen', () => {
        const url = 'https://posters.example/dark.jpg';
        fixture.componentRef.setInput('type', 'series');
        fixture.componentRef.setInput('items', [
            { xtream_id: 1, title: 'Dark', poster_url: url },
        ]);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement)
            .querySelector(`img[src="${url}"]`)
            ?.dispatchEvent(new Event('load'));
        const kept = TestBed.inject(PicturesKept);
        fixture.destroy();

        expect(kept.of('series').has(url)).toBe(true);
        expect(kept.of('vod').size).toBe(0);
    });

    it('shows the catch-up badge on live cards with a playable archive', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Archive Channel',
                stream_icon: 'channel-logo.png',
                tv_archive: 1,
                tv_archive_duration: 7,
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const badge = fixture.debugElement.query(
            By.css('[data-test-id="grid-catchup-badge"]')
        );
        expect(badge).not.toBeNull();
        expect(
            drawnIcon(badge.nativeElement.querySelector('mat-icon'))
        ).toEqual(iconDrawing('history'));

        // The icon is aria-hidden — the status must also exist as
        // visually-hidden text for assistive technology.
        const srText = badge.query(By.css('.visually-hidden'));
        expect(srText.nativeElement.textContent).toContain('CATCHUP_AVAILABLE');
    });

    it('hides the catch-up badge for live cards without a playable archive', () => {
        fixture.componentRef.setInput('items', [
            { name: 'Flag Only', tv_archive: 1, tv_archive_duration: 0 },
            { name: 'No Archive', tv_archive: 0, tv_archive_duration: 7 },
            { name: 'Legacy Row' },
        ]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        expect(
            fixture.debugElement.queryAll(
                By.css('[data-test-id="grid-catchup-badge"]')
            )
        ).toHaveLength(0);
    });

    it('never shows the catch-up badge on VOD grids', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Some Movie',
                tv_archive: 1,
                tv_archive_duration: 7,
            },
        ]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="grid-catchup-badge"]')
            )
        ).toBeNull();
    });

    it('renders raw titles while prefix stripping is disabled', () => {
        fixture.componentRef.setInput('items', [{ name: 'US | CNN' }]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const title = fixture.debugElement.query(By.css('.title'));
        expect(title.nativeElement.textContent.trim()).toBe('US | CNN');
    });

    it('falls back to a placeholder title for items without a name', () => {
        fixture.componentRef.setInput('items', [{}]);

        fixture.detectChanges();

        const title = fixture.debugElement.query(By.css('.title'));
        expect(title.nativeElement.textContent.trim()).toBe('PORTALS.UNTITLED');
    });
});

describe('GridListComponent with strip country prefix enabled', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(true) },
                },
            ],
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
    });

    const renderedTitle = () =>
        fixture.debugElement
            .query(By.css('.title'))
            .nativeElement.textContent.trim();

    it('strips prefixes from live grid titles', () => {
        fixture.componentRef.setInput('items', [{ name: 'US | CNN' }]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        expect(renderedTitle()).toBe('CNN');
    });

    it('keeps VOD titles untouched', () => {
        fixture.componentRef.setInput('items', [{ title: 'US | Some Movie' }]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(renderedTitle()).toBe('US | Some Movie');
    });

    it('no longer treats a radio grid as a channel grid — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): 'radio' is no
        // longer a section, so it gets no channel-title rule either.
        fixture.componentRef.setInput('items', [{ name: 'US | Jazz FM' }]);
        fixture.componentRef.setInput('type', 'radio');

        fixture.detectChanges();

        expect(renderedTitle()).toBe('US | Jazz FM');
    });
});

describe('GridListComponent posters-only wall', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let showCoverTitles: ReturnType<typeof signal<boolean>>;

    beforeEach(async () => {
        showCoverTitles = signal(false);
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles },
                },
            ],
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
    });

    const overlay = () =>
        fixture.debugElement.query(By.css('.cover-title-overlay'));

    it('replaces the title row with a hover overlay on VOD covers', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).toContain(
            'grid-list--posters-only'
        );
        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();
        expect(overlay().nativeElement.textContent.trim()).toBe('Blade Runner');
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('pins the overlay open when the item has no cover to identify it', () => {
        fixture.componentRef.setInput('items', [{ title: 'No Poster Film' }]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('pins the overlay once the cover fails to load', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Broken Poster Film', poster_url: 'broken.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );

        fixture.debugElement
            .query(By.css('.stream-icon'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        // The template re-renders the default poster, and the overlay
        // stays open because that poster identifies nothing.
        expect(
            fixture.debugElement
                .query(By.css('.stream-icon'))
                .nativeElement.getAttribute('src')
        ).toContain('default-poster.png');
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('keeps the title row on live channel grids regardless of the setting', () => {
        fixture.componentRef.setInput('items', [
            { name: 'CNN', stream_icon: 'cnn.png' },
        ]);
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'grid-list--posters-only'
        );
        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('CNN');
        expect(overlay()).toBeNull();
    });

    it('keeps the title row while an in-section search filters the grid', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('searchTerm', 'blade');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'grid-list--posters-only'
        );
        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('Blade Runner');
        expect(overlay()).toBeNull();

        fixture.componentRef.setInput('searchTerm', '   ');
        fixture.detectChanges();

        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();
        expect(overlay()).not.toBeNull();
    });

    it('restores the title row as soon as the setting is switched back on', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();

        showCoverTitles.set(true);
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });
});

describe('GridListComponent keyboard access', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [{ provide: SettingsStore, useValue: {} }],
        })
            .overrideComponent(GridListComponent, {
                remove: {
                    imports: [TranslatePipe, PlaylistErrorViewComponent],
                },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                        MockComponent(PlaylistErrorViewComponent),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
    });

    it('exposes each card as a focusable button named after the item', () => {
        const card = fixture.debugElement.query(By.css('mat-card'))
            .nativeElement as HTMLElement;

        expect(card.getAttribute('role')).toBe('button');
        expect(card.getAttribute('tabindex')).toBe('0');
        expect(card.getAttribute('aria-label')).toBe('Blade Runner');
        expect(
            fixture.debugElement
                .query(By.css('.stream-icon'))
                .nativeElement.getAttribute('alt')
        ).toBe('Blade Runner');
    });

    it('activates a card with Enter and Space without scrolling the grid', () => {
        const clicked = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(clicked);
        const card = fixture.debugElement.query(By.css('mat-card'));

        card.triggerEventHandler('keydown.enter', new KeyboardEvent('keydown'));
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            cancelable: true,
        });
        card.triggerEventHandler('keydown.space', space);

        expect(clicked).toHaveBeenCalledTimes(2);
        expect(space.defaultPrevented).toBe(true);
    });
});
