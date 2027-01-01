import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { DashboardHeroPhoneComponent } from './dashboard-hero-phone.component';
import { heroPhoneIndexAt } from './dashboard-hero-phone.utils';
import { DashboardHeroComponent } from './dashboard-hero.component';
import {
    DASHBOARD_HERO_IMAGE_DECODER,
    type DashboardHeroImageDecoder,
} from './dashboard-hero-image-decoder';
import {
    HERO_THUMBNAILS_ALL_SHOWN,
    type DashboardHeroThumbnailRow,
} from './dashboard-hero-places';
import { DASHBOARD_HERO_CLOCK } from './dashboard-hero-rotation-clock';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

/** A media query list whose answer the test turns, like a phone rotated. */
class FakeMediaQueryList extends EventTarget {
    constructor(
        readonly media: string,
        public matches: boolean
    ) {
        super();
    }

    turn(matches: boolean): void {
        this.matches = matches;
        this.dispatchEvent(new Event('change'));
    }
}

const slide = (
    id: string,
    title: string,
    favorite: DashboardHeroSlide['favorite'] = null
): DashboardHeroSlide => ({
    id,
    kind: 'continue',
    contentType: 'movie',
    title,
    language: null,
    newThisWeek: false,
    technical: '4K',
    favorite,
    typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_MOVIE',
    reasonLabelKey: 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
    episodeBadge: null,
    rating: null,
    genres: [],
    year: null,
    source: 'Source',
    programmeTitle: null,
    category: null,
    timeRange: null,
    description: null,
    progress: null,
    accentHue: 200,
    backdropSource: 'fallback',
    primaryAction: {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
        icon: 'play_arrow',
        link: ['/workspace', id],
        testId: 'dashboard-hero-primary-action',
    },
    secondaryAction: null,
    detailLink: null,
    download: null,
});

const threeSlides = (): DashboardHeroSlide[] => [
    slide('a', 'First'),
    slide('b', 'Second'),
    slide('c', 'Third'),
];

describe('DashboardHeroPhoneComponent', () => {
    let fixture: ComponentFixture<DashboardHeroPhoneComponent>;
    let host: HTMLElement;

    function render(slides: DashboardHeroSlide[], activeIndex: number): void {
        TestBed.configureTestingModule({
            imports: [DashboardHeroPhoneComponent, TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        fixture = TestBed.createComponent(DashboardHeroPhoneComponent);
        fixture.componentRef.setInput('slides', slides);
        fixture.componentRef.setInput('activeIndex', activeIndex);
        fixture.componentRef.setInput('canRotate', true);
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
    }

    it('lays one card per title, in order, the shown one current, and one bar per title', () => {
        render(threeSlides(), 1);

        const cards = [...host.querySelectorAll('.hero-phone__card')];
        expect(cards).toHaveLength(3);
        expect(
            cards.map((card) => card.querySelector('h2')?.textContent?.trim())
        ).toEqual(['First', 'Second', 'Third']);
        expect(cards.map((card) => card.getAttribute('aria-current'))).toEqual([
            null,
            'true',
            null,
        ]);
        const points = [...host.querySelectorAll('.hero-phone__point')];
        expect(
            points.map((point) => point.classList.contains('is-active'))
        ).toEqual([false, true, false]);
    });

    // Hugo's choice C120 1: touching a title opens its page, never playing;
    // on the phone the whole card is the title's, off its buttons.
    it("opens the title's page from its card, and a channel's card stays still", () => {
        const first = slide('a', 'First');
        render(
            [
                {
                    ...first,
                    primaryAction: {
                        ...first.primaryAction,
                        state: { play: true },
                    },
                    detailLink: {
                        link: ['/workspace', 'a', 'details'],
                        state: { fav: true },
                    },
                },
                slide('b', 'Second'),
            ],
            0
        );
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigateByUrl')
            .mockResolvedValue(true);

        const cards = host.querySelectorAll('.hero-phone__card');
        const open =
            cards[0].querySelector<HTMLAnchorElement>('a.hero-phone__open');
        expect(open?.getAttribute('href')).toBe('/workspace/a/details');
        expect(open?.getAttribute('data-test-id')).toBe(
            'dashboard-hero-title-link'
        );
        expect(open?.getAttribute('aria-label')).toBe(
            'WORKSPACE.DASHBOARD.HERO_DETAILS'
        );
        expect(cards[1].querySelector('.hero-phone__open')).toBeNull();

        open?.click();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate.mock.calls[0][1]).toMatchObject({
            state: { fav: true },
        });

        // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: its button alone says
        // that it starts the title. Both hand over the state they open with:
        // a favourite names its film there alone.
        const asked = jest.fn();
        fixture.componentInstance.prefetched.subscribe(asked);
        for (const selector of ['.hero-phone__open', '.hero-phone__primary'])
            cards[0].querySelector(selector)?.dispatchEvent(
                Object.assign(new Event('pointerdown'), {
                    button: 0,
                    isPrimary: true,
                })
            );
        expect(
            asked.mock.calls.map(([{ plays, state }]) => [plays, state])
        ).toEqual([
            [undefined, { fav: true }],
            [true, { play: true }],
        ]);
    });

    it('finds the card whose left edge is nearest to where the track rests', () => {
        expect(heroPhoneIndexAt(0, [0, 345, 690])).toBe(0);
        expect(heroPhoneIndexAt(300, [0, 345, 690])).toBe(1);
        expect(heroPhoneIndexAt(700, [0, 345, 690])).toBe(2);
        expect(heroPhoneIndexAt(10000, [0, 345, 690])).toBe(2);
        expect(heroPhoneIndexAt(-50, [0, 345, 690])).toBe(0);
        expect(heroPhoneIndexAt(0, [])).toBe(0);
    });

    it('ends the title when the shown bar has filled, and answers a touched bar and the round', () => {
        render(threeSlides(), 1);
        const ended = jest.fn<void, []>();
        const selected = jest.fn<void, [number]>();
        const toggled = jest.fn<void, []>();
        fixture.componentInstance.rotationEnded.subscribe(ended);
        fixture.componentInstance.selected.subscribe(selected);
        fixture.componentInstance.pauseToggled.subscribe(toggled);

        const fill = host.querySelector(
            '.hero-phone__point.is-active i'
        ) as HTMLElement;
        fill.dispatchEvent(new Event('animationend'));
        expect(ended).toHaveBeenCalledTimes(1);

        host.querySelectorAll<HTMLElement>('.hero-phone__point')[2].click();
        expect(selected).toHaveBeenCalledTimes(1);
        expect(selected).toHaveBeenCalledWith(2);

        (host.querySelector('.hero-phone__round') as HTMLElement).click();
        expect(toggled).toHaveBeenCalledTimes(1);
    });

    // 5-TEL-ONGLETS-LENTS-F5: out of the document, the track loses its place.
    it('puts the track back on the shown card when its page comes back from aside, never otherwise', () => {
        const real = globalThis.ResizeObserver;
        let resized = (): void => undefined;
        globalThis.ResizeObserver = class {
            constructor(private readonly told: () => void) {}
            observe(box: Element): void {
                if (box.matches('.hero-phone__track')) resized = this.told;
            }
            unobserve = jest.fn();
            disconnect = jest.fn();
        } as unknown as typeof ResizeObserver;
        try {
            render(threeSlides(), 1);
            const scrollTo = jest.fn();
            let width = 360;
            Object.defineProperties(
                host.querySelector('.hero-phone__track') as HTMLElement,
                {
                    clientWidth: { get: () => width },
                    scrollTo: { value: scrollTo },
                }
            );
            Object.defineProperties(
                host.querySelectorAll('.hero-phone__card')[1],
                { offsetLeft: { value: 345 }, offsetWidth: { value: 330 } }
            );

            // Its first word, then the phone's width changed a little.
            resized();
            width = 364;
            resized();
            width = 0;
            resized();
            expect(scrollTo).not.toHaveBeenCalled();

            width = 360;
            resized();
            expect(scrollTo.mock.calls).toEqual([
                [{ left: 330, behavior: 'auto' }],
            ]);
        } finally {
            globalThis.ResizeObserver = real;
        }
    });

    // 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6: the bar waits for the others only
    // when it is about to run; standing still, it says which title is shown.
    it.each([
        ['waits empty, about to run', false, 0],
        ['stands full under reduced motion', true, 1],
    ])(
        'while the other titles are on their way, the bar %s',
        (_, reducedMotion, fills) => {
            render([slide('a', 'First')], 0);
            fixture.componentRef.setInput('canRotate', false);
            fixture.componentRef.setInput('reducedMotion', reducedMotion);
            fixture.componentRef.setInput('bars', {
                waiting: [1, 2],
                order: [0],
                ahead: [],
            });
            fixture.detectChanges();

            expect(host.querySelectorAll('.hero-phone__fill')).toHaveLength(
                fills
            );
            expect(host.querySelector('.hero-phone__fill--running')).toBeNull();
        }
    );

    it('stars only a title that can be a favorite', () => {
        render(
            [slide('a', 'First'), slide('b', 'Second', { active: false })],
            0
        );

        const cards = [...host.querySelectorAll('.hero-phone__card')];
        expect(cards[0].querySelector('.hero-phone__star')).toBeNull();
        expect(cards[1].querySelector('.hero-phone__star')).not.toBeNull();
    });

    // The mobile app, 6.7 (C631: the picture behind the phone's time).
    it("lays the shown title's picture behind the bar, none for a channel nor without one", () => {
        const pictured = (id: string): DashboardHeroSlide => ({
            ...slide(id, id),
            backdropUrl: `https://images.test/${id}.jpg`,
        });
        render(
            [
                pictured('a'),
                pictured('b'),
                { ...pictured('live'), contentType: 'live' },
                slide('none', 'None'),
            ],
            0
        );
        /** Each picture there, « * » on the one that shows. */
        const washes = () =>
            [...host.querySelectorAll('.hero-phone__wash img')].map(
                (image) =>
                    `${/(\w+)\.jpg$/.exec(image.getAttribute('src') ?? '')?.[1]}${image.classList.contains('is-shown') ? '*' : ''}`
            );
        const show = (index: number) => {
            fixture.componentRef.setInput('activeIndex', index);
            fixture.detectChanges();
        };

        // The next title's is not asked for before its turn.
        expect(washes()).toEqual(['a*']);
        show(1);
        // The one before stays, for the fade.
        expect(washes()).toEqual(['a', 'b*']);
        show(2);
        expect(washes()).toEqual(['a', 'b']);
        show(3);
        expect(washes()).toEqual(['a', 'b']);
        show(0);
        expect(washes()).toEqual(['a*', 'b']);
        expect(
            host.querySelector('.hero-phone__wash')?.getAttribute('aria-hidden')
        ).toBe('true');
    });
});

describe('DashboardHeroComponent on a phone held upright', () => {
    const realMatchMedia = globalThis.matchMedia;
    let query: FakeMediaQueryList;
    let slides: ReturnType<typeof signal<DashboardHeroSlide[]>>;
    let thumbnails: ReturnType<typeof signal<DashboardHeroThumbnailRow>>;
    let fixture: ComponentFixture<DashboardHeroComponent>;
    let host: HTMLElement;

    /** Mounted as `dashboard-hero.component.spec.ts` mounts it. */
    function render(phone: boolean, loading = false): void {
        query = new FakeMediaQueryList(TOUCH_PHONE_MEDIA, phone);
        // Each query its own answer: the phone's is the test's, reduced
        // motion is off.
        globalThis.matchMedia = ((media: string) =>
            (media === TOUCH_PHONE_MEDIA
                ? query
                : new FakeMediaQueryList(
                      media,
                      false
                  )) as unknown as MediaQueryList) as typeof globalThis.matchMedia;
        slides = signal(loading ? [] : threeSlides());
        thumbnails = signal(HERO_THUMBNAILS_ALL_SHOWN);
        const decode: DashboardHeroImageDecoder = () => Promise.resolve();
        TestBed.configureTestingModule({
            imports: [DashboardHeroComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: DASHBOARD_HERO_IMAGE_DECODER, useValue: decode },
                { provide: DASHBOARD_HERO_CLOCK, useValue: () => 0 },
            ],
        });
        TestBed.overrideComponent(DashboardHeroComponent, {
            set: {
                providers: [
                    {
                        provide: DashboardHeroSlidesPresenter,
                        useValue: {
                            slides,
                            thumbnails,
                            loading: signal(loading),
                            markImageFailed: jest.fn<void, [string]>(),
                            toggleFavorite: jest.fn().mockResolvedValue(true),
                            secondImages: signal(new Map<string, string>()),
                        },
                    },
                ],
            },
        });
        fixture = TestBed.createComponent(DashboardHeroComponent);
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
    }

    afterEach(() => {
        globalThis.matchMedia = realMatchMedia;
    });

    it('slides cards in place of the stage, and gives the PC back once turned', () => {
        render(true);

        // au téléphone
        expect(host.querySelector('lib-dashboard-hero-phone')).not.toBeNull();
        expect(host.querySelector('.hero__dots')).toBeNull();
        expect(host.querySelector('.hero__stage')).toBeNull();
        expect(host.querySelector('.hero')?.classList).toContain('hero--phone');

        // Turned to landscape: no longer a phone held upright.
        query.turn(false);
        fixture.detectChanges();
        expect(host.querySelector('lib-dashboard-hero-phone')).toBeNull();
        expect(host.querySelector('.hero__dots')).not.toBeNull();
    });

    it('keeps the PC showcase off a phone', () => {
        render(false);

        // hors du téléphone
        expect(host.querySelector('lib-dashboard-hero-phone')).toBeNull();
        expect(host.querySelector('.hero__dots')).not.toBeNull();
        expect(host.querySelector('.hero__stage')).not.toBeNull();
        expect(host.querySelector('.hero')?.classList).not.toContain(
            'hero--phone'
        );
    });

    // 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6: the row grew by one at each wide
    // image that came in, and jumped (22 Dec 2026).
    it.each([
        ['a phone', true, '.hero-phone__dots', 'hero-phone__point--waiting'],
        ['the PC', false, '.hero__dots', 'hero__dot--waiting'],
    ])(
        'keeps a place per title in the row from the first one shown, on %s',
        (_, phone, row, waiting) => {
            render(phone);
            const [first, second, third] = slides();
            slides.set([second]);
            thumbnails.set({ waiting: [0, 2], order: [1], ahead: [] });
            fixture.detectChanges();
            const places = () =>
                [...host.querySelectorAll<HTMLElement>(`${row} > *`)].map(
                    (place) => [
                        place.tagName,
                        String(place.style.order ?? ''),
                        place.classList.contains(waiting),
                    ]
                );
            const pauseShown = () =>
                !!host.querySelector(
                    '[data-test-id=dashboard-hero-pause]:not(.hero__pause--waiting)'
                );
            // Two empty places, one on each side of the title shown.
            expect(places()).toEqual([
                ['BUTTON', '1', false],
                ['SPAN', '0', true],
                ['SPAN', '2', true],
            ]);
            const button = host.querySelector(`${row} > button`);
            // Nothing to turn to yet: no full bar that would start again.
            expect(pauseShown()).toBe(false);
            expect(host.querySelector('.hero-phone__fill')).toBeNull();
            expect(host.querySelector('.hero__controls--still')).toBeNull();

            slides.set([first, second, third]);
            thumbnails.set(HERO_THUMBNAILS_ALL_SHOWN);
            fixture.detectChanges();
            expect(places()).toEqual(
                Array.from({ length: 3 }, () => ['BUTTON', '', false])
            );
            expect(host.querySelectorAll(`${row} > button`)[1]).toBe(button);
            expect(pauseShown()).toBe(true);
        }
    );

    // 5-SERIES-BOUGE-ENCORE-450MS-F8: each thumbnail came with its slide, one
    // after the other for half a second after a click (25 Dec 2026).
    it('draws on the PC each thumbnail before its slide, the same one after, and keeps a click on it until then', () => {
        render(false);
        TestBed.inject(TranslateService).setTranslation('en', {
            WORKSPACE: {
                DASHBOARD: { HERO_SLIDE_POSITION: '{{index}} / {{count}}' },
            },
        });
        TestBed.inject(TranslateService).use('en');
        const [first, second, third] = slides();
        const ahead = (place: number, { id, title }: DashboardHeroSlide) => ({
            place,
            id,
            title,
            picture: `https://image.tmdb.org/t/p/original/${id}.jpg`,
        });
        slides.set([second]);
        thumbnails.set({
            waiting: [0, 2],
            order: [1],
            ahead: [ahead(0, first), ahead(2, third)],
        });
        fixture.detectChanges();
        const row = () => [
            ...host.querySelectorAll<HTMLElement>('.hero__dots > *'),
        ];
        const buttons = row();
        const same = () =>
            row().length === 3 &&
            row().every((button, index) => button === buttons[index]);
        const current = () =>
            buttons.findIndex((button) => button.hasAttribute('aria-current'));
        const awaited = () =>
            buttons.flatMap((button, index) =>
                button.classList.contains('hero__dot--wanted') ? [index] : []
            );
        const said = () =>
            host
                .querySelector('[data-test-id=dashboard-hero-announcement]')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim();

        expect(buttons.map((button) => button.tagName)).toEqual(
            Array.from({ length: 3 }, () => 'BUTTON')
        );
        expect(
            buttons.map((button) => [
                button.querySelector('.hero__nom')?.textContent,
                button.querySelector('img')?.getAttribute('src') ?? null,
            ])
        ).toEqual([
            ['First', 'https://image.tmdb.org/t/p/w300/a.jpg'],
            ['Second', null],
            ['Third', 'https://image.tmdb.org/t/p/w300/c.jpg'],
        ]);
        expect(current()).toBe(1);
        expect(said()).toBe('2 / 3 Second');
        expect(
            host.querySelector('[data-test-id=dashboard-hero-pause]')?.classList
        ).not.toContain('hero__pause--waiting');

        // Its wide image not decoded yet: the title on screen stays, the
        // click is seen.
        expect(awaited()).toEqual([]);
        buttons[2].click();
        fixture.detectChanges();
        expect(current()).toBe(1);
        expect(awaited()).toEqual([2]);
        slides.set([second, third]);
        thumbnails.set({
            waiting: [0],
            order: [1, 2],
            ahead: [ahead(0, first)],
        });
        fixture.detectChanges();
        expect(current()).toBe(2);
        expect(said()).toBe('3 / 3 Third');
        expect(awaited()).toEqual([]);
        expect(same()).toBe(true);

        // Another click since: the one kept is forgotten.
        buttons[0].click();
        fixture.detectChanges();
        expect(awaited()).toEqual([0]);
        buttons[1].click();
        fixture.detectChanges();
        expect(awaited()).toEqual([]);
        slides.set([first, second, third]);
        thumbnails.set(HERO_THUMBNAILS_ALL_SHOWN);
        fixture.detectChanges();
        expect(current()).toBe(1);
        expect(same()).toBe(true);
    });

    // 3R-TEL-FILMS-SAUT-IMPORT-F5: while the titles load, a phone's skeleton
    // stands where its cards will come — their box, the next one at the
    // edge, the row of bars — not the PC's (360 px, then ~460 at once).
    it("waits in the cards' own box on a phone, in the PC's elsewhere", () => {
        render(true, true);

        const skeleton = host.querySelector(
            '[data-test-id="dashboard-hero-skeleton"]'
        );
        expect(skeleton?.classList).toContain('hero--phone');
        expect(
            skeleton?.querySelectorAll(
                '.hero__phone-skeleton > .hero__phone-skeleton-card'
            )
        ).toHaveLength(2);
        expect(
            skeleton?.querySelector('.hero__phone-skeleton-points')
        ).not.toBeNull();
        expect(skeleton?.querySelector('.hero__content')).toBeNull();

        query.turn(false);
        fixture.detectChanges();
        const pc = host.querySelector(
            '[data-test-id="dashboard-hero-skeleton"]'
        );
        expect(pc?.classList).not.toContain('hero--phone');
        expect(pc?.querySelector('.hero__phone-skeleton')).toBeNull();
        expect(pc?.querySelector('.hero__content')).not.toBeNull();
    });

    // The skeleton and the cards share their box (one partial): the same
    // width, ratio, ceiling, corners, and the same row of bars.
    it('draws its skeleton with the very box of its cards', () => {
        const read = (name: string) =>
            readFileSync(resolve(__dirname, name), 'utf8');
        const hero = read('dashboard-hero.component.scss');
        const cards = read('dashboard-hero-phone.component.scss');
        // The partial is shared with Films' place for the showcase too
        // (`category-showcase-phone.scss`): `libs/ui/styles`.
        const use =
            "@use '../../../../../../ui/styles/showcase-phone-geometry' as geometry;";
        const rule = (sheet: string, selector: string) =>
            sheet.slice(sheet.indexOf(`${selector} {`)).split('\n}')[0];

        expect(hero).toContain(use);
        expect(cards).toContain(use);
        expect(
            readFileSync(
                resolve(
                    __dirname,
                    '../../../../../../portal/catalog/feature/src/lib/category-content-view/category-showcase-phone.scss'
                ),
                'utf8'
            )
        ).toContain(use);
        // 3R-TEL-FILMS-SAUT-IMPORT-F5: the phone's skeleton comes in place,
        // no fade over Films' grey cards (a fade from nothing blinked them).
        expect(rule(hero, '.hero--skeleton.hero--phone')).toContain(
            'animation: none;'
        );
        for (const [mixin, skeleton, card] of [
            ['track', '.hero__phone-skeleton', '.hero-phone__track'],
            ['card', '.hero__phone-skeleton-card', '.hero-phone__card'],
            ['points', '.hero__phone-skeleton-points', '.hero-phone__points'],
        ]) {
            expect(rule(hero, skeleton)).toContain(
                `@include geometry.${mixin};`
            );
            expect(rule(cards, card)).toContain(`@include geometry.${mixin};`);
        }
        // No size of their own beside the shared box.
        for (const prop of ['flex:', 'aspect-ratio', 'max-height', 'height:']) {
            expect(rule(hero, '.hero__phone-skeleton-card')).not.toContain(
                prop
            );
        }
    });
});
