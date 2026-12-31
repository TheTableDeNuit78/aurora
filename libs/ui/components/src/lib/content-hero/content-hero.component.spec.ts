import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { HeroTrailerBackdropComponent } from '../detail-ui/hero-trailer-backdrop.component';
import { MiniPlayerObstacles } from '../mini-player-keep-clear/mini-player-keep-clear.directive';
import {
    ContentHeroComponent,
    type ContentHeroSkeleton,
} from './content-hero.component';

describe('ContentHeroComponent', () => {
    let fixture: ComponentFixture<ContentHeroComponent>;
    const originalResizeObserver = globalThis.ResizeObserver;

    afterEach(() => {
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: originalResizeObserver,
        });
        jest.restoreAllMocks();
    });

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentHeroComponent, TranslateModule.forRoot()],
        }).compileComponents();

        fixture = TestBed.createComponent(ContentHeroComponent);
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', { BACK: 'Go back' });
        translate.use('en');
    });

    it('renders description content when ResizeObserver is unavailable, unfolds it within the click, and follows another summary in its own render', () => {
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        // Taller than its place: the summary is cut, and has its toggle.
        // Only the text already drawn has a height.
        jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(
            function (this: Element) {
                return this.textContent?.includes('Plain') ? 90 : 0;
            }
        );

        fixture.componentRef.setInput('title', 'Fallback_Title');
        fixture.componentRef.setInput('description', 'Plain description');

        expect(() => fixture.detectChanges()).not.toThrow();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('Fallback Title');
        expect(host.textContent).toContain('Plain description');

        // 5-FICHES-F4: whole, and folded again, with nothing to wait for.
        const summary = () => [
            host.querySelector('.details__description--expanded') !== null,
            host
                .querySelector('.details__description-toggle')
                ?.getAttribute('aria-expanded'),
        ];
        const toggle = () => {
            host.querySelector<HTMLButtonElement>(
                '.details__description-toggle'
            )?.click();
            fixture.detectChanges();
        };
        expect(summary()).toEqual([false, 'false']);
        toggle();
        expect(summary()).toEqual([true, 'true']);
        toggle();
        expect(summary()).toEqual([false, 'false']);

        // 5-TEL-FICHE-LIRE-LA-SUITE-1RE-IMAGE-F1: TMDB's summary after the
        // provider's. One render each, and no observer to put it right.
        fixture.componentRef.setInput('description', 'Short');
        fixture.detectChanges();
        expect(summary()).toEqual([false, undefined]);
        fixture.componentRef.setInput('description', 'Plain, and longer');
        fixture.detectChanges();
        expect(summary()).toEqual([false, 'false']);
    });

    it('resets a poster failure when the poster URL changes', () => {
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        const first = (fixture.nativeElement as HTMLElement).querySelector(
            '.poster img[src="broken.jpg"]'
        ) as HTMLImageElement;
        first.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.poster img[src="broken.jpg"]'
            )
        ).toBeNull();

        fixture.componentRef.setInput('posterUrl', 'replacement.jpg');
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.poster img[src="replacement.jpg"]'
            )
        ).toBeTruthy();
    });

    it('keeps an explicit backdrop visible when the poster image fails', () => {
        fixture.componentRef.setInput('posterUrl', 'broken-poster.jpg');
        fixture.componentRef.setInput('backdropUrl', 'working-backdrop.jpg');
        fixture.detectChanges();

        const poster = (fixture.nativeElement as HTMLElement).querySelector(
            'img[src="broken-poster.jpg"]'
        ) as HTMLImageElement;
        poster.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                'img.hero__backdrop-image[src="working-backdrop.jpg"]'
            )
        ).toBeTruthy();
    });

    it('falls back the backdrop independently without hiding a valid poster', () => {
        fixture.componentRef.setInput('posterUrl', 'working-poster.jpg');
        fixture.componentRef.setInput('backdropUrl', 'broken-backdrop.jpg');
        fixture.detectChanges();

        const backdrop = (fixture.nativeElement as HTMLElement).querySelector(
            'img.hero__backdrop-image'
        ) as HTMLImageElement | null;
        expect(backdrop).toBeTruthy();
        backdrop?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.poster img[src="working-poster.jpg"]'
            )
        ).toBeTruthy();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                'img.hero__backdrop-image'
            )
        ).toBeNull();
    });
});

describe('ContentHeroComponent cinematic layout', () => {
    let fixture: ComponentFixture<ContentHeroComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentHeroComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(ContentHeroComponent);
    });

    function host(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    it('renders the kind label above the title and the resume bar', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('kindLabel', 'Movie · Demo');
        fixture.componentRef.setInput('progress', 63);
        fixture.detectChanges();

        const kind = host().querySelector('[data-test-id="detail-kind"]');
        expect(kind?.textContent?.trim()).toBe('Movie · Demo');
        const title = host().querySelector('.details__title');
        expect(kind?.compareDocumentPosition(title as Node)).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING
        );
        const bar = host().querySelector('[data-test-id="detail-progress"]');
        expect(bar?.getAttribute('aria-valuenow')).toBe('63');
        expect(
            (bar?.querySelector('i') as HTMLElement | null)?.style.width
        ).toBe('63%');
    });

    // TMDB's title in the name's place (Hugo, 21 Nov 2026 at 23:00): the
    // provider's name stays one hover away, and the title text stays tight.
    it("hints the provider's name on the title only when given one", () => {
        fixture.componentRef.setInput('title', 'Le Parrain');
        fixture.detectChanges();
        const title = () =>
            host().querySelector('.details__title') as HTMLElement;
        expect(title().hasAttribute('title')).toBe(false);
        expect(title().textContent).toBe('Le Parrain');

        fixture.componentRef.setInput('titleHint', 'THE GODFATHER');
        fixture.detectChanges();
        expect(title().getAttribute('title')).toBe('THE GODFATHER');
        expect(title().textContent).toBe('Le Parrain');

        fixture.componentRef.setInput('titleHint', '');
        fixture.detectChanges();
        expect(title().hasAttribute('title')).toBe(false);
    });

    it('hides the resume bar and kind label when absent', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.detectChanges();
        expect(host().querySelector('[data-test-id="detail-kind"]')).toBeNull();
        expect(
            host().querySelector('[data-test-id="detail-progress"]')
        ).toBeNull();
    });

    // The old sheet (MovieDetailPage.tsx:274,438; SeriesDetailPage.tsx:387,
    // 717): the backdrop it is given, sharp, or no band — never the poster
    // put in its place, nor blurred.
    it('draws no backdrop band without a backdrop: the veil alone', () => {
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero__backdrop')).toBeNull();
        expect(host().querySelector('.hero__vignette')).toBeTruthy();
        expect(host().querySelector('.hero__backdrop--blurred')).toBeNull();
        expect(host().querySelectorAll('img')).toHaveLength(1);
    });

    // The old film sheet took the provider's backdrop as sent
    // (`m.backdrop[0]`, MovieDetailPage.tsx:274; xtream/client.ts:1190): a
    // poster sent as the backdrop was its band, sharp — IPTVnator blurred it.
    it('draws the backdrop it is given, sharp, even the poster sent twice', () => {
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.componentRef.setInput('backdropUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(
            host().querySelector('img.hero__backdrop-image[src="poster.jpg"]')
        ).toBeTruthy();
        expect(host().querySelector('.hero__backdrop--blurred')).toBeNull();
        expect(host().querySelector('.poster img')?.getAttribute('src')).toBe(
            'poster.jpg'
        );

        fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero__backdrop--blurred')).toBeNull();
        expect(
            host().querySelector('img.hero__backdrop-image[src="wide.jpg"]')
        ).toBeTruthy();
    });

    it('draws no band at all when the backdrop fails, nor a colour of its own', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('backdropUrl', 'broken-wide.jpg');
        fixture.detectChanges();
        host()
            .querySelector('img.hero__backdrop-image')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.hero__backdrop')).toBeNull();
        expect(host().querySelector('.hero__vignette')).toBeTruthy();
    });

    describe('the backdrop, shown once decoded (the old ImageDeFond)', () => {
        function image(): HTMLImageElement {
            return host().querySelector(
                'img.hero__backdrop-image'
            ) as HTMLImageElement;
        }

        function shown(): boolean {
            return image().classList.contains('hero__backdrop-image--shown');
        }

        /** A decode the test settles itself. */
        function controlledDecode(img: HTMLImageElement) {
            let settle!: { ok: () => void; refuse: () => void };
            const done = new Promise<void>((ok, refuse) => {
                settle = {
                    ok,
                    refuse: () => refuse(new Error('EncodingError')),
                };
            });
            Object.defineProperty(img, 'decode', {
                configurable: true,
                value: jest.fn(() => done),
            });
            return settle;
        }

        it('stays hidden while it loads and decodes, then shows at once', async () => {
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.detectChanges();
            expect(image().getAttribute('decoding')).toBe('async');
            expect(shown()).toBe(false);

            const decode = controlledDecode(image());
            image().dispatchEvent(new Event('load'));
            fixture.detectChanges();
            expect(image().decode).toHaveBeenCalledTimes(1);
            expect(shown()).toBe(false);

            decode.ok();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(shown()).toBe(true);
        });

        it('shows it all the same when the decode is refused', async () => {
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.detectChanges();
            const decode = controlledDecode(image());
            image().dispatchEvent(new Event('load'));
            decode.refuse();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(shown()).toBe(true);
        });

        it('hides a new address again until its own decode', async () => {
            fixture.componentRef.setInput('contentKey', 'xtream:1');
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.detectChanges();
            const first = controlledDecode(image());
            image().dispatchEvent(new Event('load'));
            first.ok();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(shown()).toBe(true);

            // TMDB's backdrop replaces the provider's on the same sheet.
            fixture.componentRef.setInput('backdropUrl', 'tmdb-wide.jpg');
            fixture.detectChanges();
            expect(image().getAttribute('src')).toBe('tmdb-wide.jpg');
            expect(shown()).toBe(false);

            const second = controlledDecode(image());
            image().dispatchEvent(new Event('load'));
            second.ok();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(shown()).toBe(true);
        });

        it('never shows an old address whose decode ends after the change', async () => {
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.detectChanges();
            const late = controlledDecode(image());
            image().dispatchEvent(new Event('load'));

            fixture.componentRef.setInput('backdropUrl', 'tmdb-wide.jpg');
            fixture.detectChanges();
            late.ok();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(image().getAttribute('src')).toBe('tmdb-wide.jpg');
            expect(shown()).toBe(false);
        });

        it('shows it at its load where the browser has no decode()', () => {
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.detectChanges();
            Object.defineProperty(image(), 'decode', {
                configurable: true,
                value: undefined,
            });
            image().dispatchEvent(new Event('load'));
            fixture.detectChanges();
            expect(shown()).toBe(true);
        });
    });

    it('keeps room for a real backdrop and sizes the hero by content without one', () => {
        fixture.componentRef.setInput('title', 'Poster only');
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();

        fixture.componentRef.setInput('title', 'With backdrop');
        fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeNull();

        fixture.componentRef.setInput('title', 'Poster twice');
        fixture.componentRef.setInput('backdropUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();
    });

    it('does not grow when enrichment adds a backdrop to the same title', () => {
        fixture.componentRef.setInput('title', 'Late backdrop');
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();

        fixture.componentRef.setInput('backdropUrl', 'tmdb-wide.jpg');
        fixture.componentRef.setInput('posterUrl', 'tmdb-poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();
        expect(
            host().querySelector(
                'img.hero__backdrop-image[src="tmdb-wide.jpg"]'
            )
        ).toBeTruthy();
    });

    it('renders the trailer sound toggle above the content once the trailer plays', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput(
            'trailerBackdropUrl',
            'https://www.youtube-nocookie.com/embed/abc123'
        );
        fixture.detectChanges();
        expect(host().querySelector('.hero__trailer-mute')).toBeNull();

        const trailer = fixture.debugElement.query(
            By.directive(HeroTrailerBackdropComponent)
        ).componentInstance as HeroTrailerBackdropComponent;
        trailer.playing.set(true);
        fixture.detectChanges();
        const mute = host().querySelector<HTMLButtonElement>(
            '.hero__trailer-mute'
        );
        expect(mute?.getAttribute('aria-pressed')).toBe('false');
        mute?.click();
        fixture.detectChanges();
        expect(trailer.muted()).toBe(false);
        expect(mute?.getAttribute('aria-pressed')).toBe('true');
    });

    it('keys the layout on the content identity when enrichment renames the title', () => {
        fixture.componentRef.setInput('contentKey', 'm3u:42');
        fixture.componentRef.setInput('title', 'Channel name');
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();

        // TMDB replaces the title and brings a backdrop: same content.
        fixture.componentRef.setInput('title', 'Proper Title (2021)');
        fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeTruthy();

        fixture.componentRef.setInput('contentKey', 'm3u:43');
        fixture.detectChanges();
        expect(host().querySelector('.hero--compact')).toBeNull();
    });

    it('places the actions before the credits slot', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.detectChanges();
        const actions = host().querySelector('.action-buttons');
        const meta = host().querySelector('.details__meta');
        expect(actions?.compareDocumentPosition(meta as Node)).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING
        );
    });

    it('keeps the PC mini-player clear of its buttons, one by one (« ⋯ » was under it)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.detectChanges();
        expect(TestBed.inject(MiniPlayerObstacles).rows()).toEqual([
            host().querySelector('.action-buttons'),
        ]);
    });

    it('lays the loading skeleton out like the loaded hero: stage height, the category line, one row of chips and actions', () => {
        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;

        const skeleton = root.querySelector('[data-test-id="hero-skeleton"]');
        expect(skeleton).not.toBeNull();
        // Nothing is known about a backdrop yet: keep the stage height.
        expect(root.querySelector('.hero--compact')).toBeNull();
        // Chips and buttons sit in the same flex rows as the real ones.
        expect(
            skeleton?.querySelectorAll('.details__tags > .skeleton--chip')
        ).toHaveLength(3);
        expect(
            skeleton?.querySelectorAll('.action-buttons > .skeleton')
        ).toHaveLength(3);
        expect(root.querySelector('ngx-skeleton-loader')).toBeNull();

        // What stands under the title: the category's line, then the chips —
        // the star the old series sheet had there is gone.
        const underTitle = (shape: ContentHeroSkeleton) => {
            fixture.componentRef.setInput('skeleton', shape);
            fixture.detectChanges();
            const next =
                root.querySelector('.skeleton--title')?.nextElementSibling;
            return [next?.className, next?.firstElementChild?.className];
        };
        const categoryFirst = [
            'details__tags',
            'skeleton-lines skeleton-lines--category',
        ];
        expect(underTitle('default')).toEqual(categoryFirst);
        expect(underTitle('series')).toEqual(categoryFirst);
        // A sheet that names no category keeps no place for one.
        expect(underTitle('plain')).toEqual([
            'details__tags',
            'skeleton skeleton--chip',
        ]);
    });

    // C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): the head drawn from
    // what the list knows while the detail is on its way — the summary's,
    // the credits' and a chip's places grey —, the same head filled in once
    // it arrives, and its layout decided then.
    describe('a head drawn from the list (pending)', () => {
        const pendingPlaces = () =>
            host().querySelectorAll('[data-test-id^="hero-pending"]');

        it('keeps the grey places of what the detail brings, then fills the same head', () => {
            fixture.componentRef.setInput('title', 'Dune');
            fixture.componentRef.setInput('posterUrl', 'poster.jpg');
            fixture.componentRef.setInput('pending', true);
            fixture.detectChanges();

            expect(
                host().querySelector('[data-test-id="hero-skeleton"]')
            ).toBeNull();
            expect(host().querySelector('.details__title')?.textContent).toBe(
                'Dune'
            );
            expect(
                host().querySelector(
                    '.details__tags > [data-test-id="hero-pending-chip"]'
                )
            ).not.toBeNull();
            expect(
                host()
                    .querySelector('[data-test-id="hero-pending-description"]')
                    ?.querySelectorAll('.skeleton--line')
            ).toHaveLength(2);
            expect(
                host().querySelector(
                    '.details__credits > [data-test-id="hero-pending-credits"]'
                )
            ).not.toBeNull();
            const content = host().querySelector('.hero__content');

            fixture.componentRef.setInput('description', 'A desert planet.');
            fixture.componentRef.setInput('pending', false);
            fixture.detectChanges();

            expect(pendingPlaces()).toHaveLength(0);
            expect(
                host()
                    .querySelector('.details__description')
                    ?.textContent?.trim()
            ).toBe('A desert planet.');
            // The same element: its entrance does not play again.
            expect(host().querySelector('.hero__content')).toBe(content);
        });

        it('draws no grey credits for a series, which has none', () => {
            fixture.componentRef.setInput('title', 'Kaamelott');
            fixture.componentRef.setInput('skeleton', 'series');
            fixture.componentRef.setInput('pending', true);
            fixture.detectChanges();

            expect(
                host().querySelector('[data-test-id="hero-pending-credits"]')
            ).toBeNull();
            expect(
                host().querySelector(
                    '[data-test-id="hero-pending-description"]'
                )
            ).not.toBeNull();
        });

        it('keeps the stage while pending and decides the layout once the detail is there', () => {
            fixture.componentRef.setInput('contentKey', 'xtream-series:p:7');
            fixture.componentRef.setInput('title', 'No backdrop in the list');
            fixture.componentRef.setInput('posterUrl', 'poster.jpg');
            fixture.componentRef.setInput('pending', true);
            fixture.detectChanges();
            expect(host().querySelector('.hero--compact')).toBeNull();

            // Its detail brings a backdrop: the stage stays.
            fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
            fixture.componentRef.setInput('pending', false);
            fixture.detectChanges();
            expect(host().querySelector('.hero--compact')).toBeNull();

            // Another title, whose detail has none: compact once it is there.
            fixture.componentRef.setInput('contentKey', 'xtream-series:p:8');
            fixture.componentRef.setInput('backdropUrl', undefined);
            fixture.componentRef.setInput('pending', true);
            fixture.detectChanges();
            expect(host().querySelector('.hero--compact')).toBeNull();

            fixture.componentRef.setInput('pending', false);
            fixture.detectChanges();
            expect(host().querySelector('.hero--compact')).not.toBeNull();
        });
    });
});
