import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { PHONE_CALM } from '@iptvnator/services';
import { DashboardHeroComponent } from './dashboard-hero.component';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { HERO_THUMBNAILS_ALL_SHOWN } from './dashboard-hero-places';
import {
    DASHBOARD_HERO_CLOCK,
    HERO_CLOCK_LAG_MS,
    HeroRotationClock,
    heroClockCatchUp,
} from './dashboard-hero-rotation-clock';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import { heroSpecSlide as slide } from './dashboard-hero.spec-helpers';

describe('HeroRotationClock', () => {
    it('counts the time since the title came, its pauses left out', () => {
        let now = 1000;
        const clock = new HeroRotationClock(() => now);

        now = 3000;
        expect(clock.elapsed()).toBe(2000);
        clock.setPaused(true);
        now = 13000;
        expect(clock.elapsed()).toBe(2000);
        clock.setPaused(false);
        now = 14000;
        expect(clock.elapsed()).toBe(3000);

        clock.restart(false);
        now = 14500;
        expect(clock.elapsed()).toBe(500);
    });

    it('starts a title shown while paused at zero, and keeps it there', () => {
        let now = 0;
        const clock = new HeroRotationClock(() => now);
        clock.restart(true);
        now = 5000;
        expect(clock.elapsed()).toBe(0);
        clock.setPaused(false);
        now = 6000;
        expect(clock.elapsed()).toBe(1000);
    });

    it('ignores a pause or a resume said twice', () => {
        let now = 0;
        const clock = new HeroRotationClock(() => now);
        clock.setPaused(true);
        now = 1000;
        clock.setPaused(true);
        now = 2000;
        clock.setPaused(false);
        clock.setPaused(false);
        now = 2500;
        expect(clock.elapsed()).toBe(500);
    });
});

describe('heroClockCatchUp', () => {
    it('moves a fill that fell behind to the time really spent', () => {
        // The title measured on 18 Nov 2026: 5 912 ms of fill at 7 109 ms.
        expect(heroClockCatchUp(4000, 2500, 6000)).toBe(4000);
        expect(heroClockCatchUp(7109, 5912, 6000)).toBe(6000);
    });

    it('ends a title whose time is up, however little fill is left', () => {
        expect(heroClockCatchUp(6010, 5990, 6000)).toBe(6000);
        expect(heroClockCatchUp(6000, 6000, 6000)).toBeNull();
    });

    it('leaves a fill on time, a frame or two behind, or ahead', () => {
        expect(heroClockCatchUp(3000, 3000, 6000)).toBeNull();
        expect(
            heroClockCatchUp(3000, 3000 - HERO_CLOCK_LAG_MS, 6000)
        ).toBeNull();
        expect(heroClockCatchUp(3000, 3400, 6000)).toBeNull();
    });

    it('does nothing without a fill time or an end', () => {
        expect(heroClockCatchUp(3000, null, 6000)).toBeNull();
        expect(heroClockCatchUp(3000, 1000, null)).toBeNull();
        expect(
            heroClockCatchUp(3000, 1000, Number.POSITIVE_INFINITY)
        ).toBeNull();
    });
});

/** A watcher the page made: what it looks at, and how it is told. */
interface Watcher {
    seen: IntersectionObserverCallback;
    margin?: string;
    target?: Element;
    stopped: boolean;
}

describe('the showcase out of the window', () => {
    const slides = signal([slide('a', 'First'), slide('b', 'Second')]);
    const before = {
        observer: globalThis.IntersectionObserver,
        media: window.matchMedia,
    };
    let watchers: Watcher[];
    let now: number;
    const calm = signal(false);
    const decode = jest.fn((url: string) => Promise.resolve(url));
    let fixture: ComponentFixture<DashboardHeroComponent>;

    const section = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
    /** Its own watcher: the top bar's two have a margin. */
    const own = () => {
        const [first, ...others] = watchers.filter(({ margin }) => !margin);
        expect(others).toEqual([]);
        return first;
    };
    const inSight = (isIntersecting: boolean) => {
        own().seen(
            [{ isIntersecting } as IntersectionObserverEntry],
            {} as IntersectionObserver
        );
        fixture.detectChanges();
    };

    beforeEach(() => {
        now = 0;
        watchers = [];
        calm.set(false);
        decode.mockClear();
        slides.set([slide('a', 'First'), slide('b', 'Second')]);
        globalThis.IntersectionObserver = class {
            private readonly watcher: Watcher;
            constructor(
                seen: IntersectionObserverCallback,
                options?: IntersectionObserverInit
            ) {
                this.watcher = {
                    seen,
                    margin: options?.rootMargin,
                    stopped: false,
                };
                watchers.push(this.watcher);
            }
            observe(target: Element) {
                this.watcher.target = target;
            }
            disconnect() {
                this.watcher.stopped = true;
            }
        } as unknown as typeof IntersectionObserver;
        window.matchMedia = jest.fn(() => ({
            matches: false,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
        TestBed.configureTestingModule({
            imports: [DashboardHeroComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: DASHBOARD_HERO_IMAGE_DECODER,
                    useValue: decode,
                },
                { provide: PHONE_CALM, useValue: calm },
                { provide: DASHBOARD_HERO_CLOCK, useValue: () => now },
            ],
        });
        TestBed.overrideComponent(DashboardHeroComponent, {
            set: {
                providers: [
                    {
                        provide: DashboardHeroSlidesPresenter,
                        useValue: {
                            slides,
                            loading: signal(false),
                            markImageFailed: jest.fn(),
                            toggleFavorite: jest.fn(),
                            secondImages: signal(new Map<string, string>()),
                            thumbnails: signal(HERO_THUMBNAILS_ALL_SHOWN),
                        },
                    },
                ],
            },
        });
        fixture = TestBed.createComponent(DashboardHeroComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        globalThis.IntersectionObserver = before.observer;
        window.matchMedia = before.media;
    });

    it('holds its title, and gives it the time it had left once back', () => {
        expect(own().target).toBe(section());
        inSight(true);
        expect(section().classList).not.toContain('hero--paused');

        // jsdom has no Web Animations: the fill gets a stand-in.
        const animation = {
            currentTime: 1000,
            effect: { getComputedTiming: () => ({ endTime: 6000 }) },
        };
        Object.assign(
            section().querySelector(
                '.hero__dot--active .hero__dot-fill'
            ) as Element,
            { getAnimations: () => [animation] }
        );
        now = 1000;
        inSight(false);
        expect(section().classList).toContain('hero--paused');

        // A minute under the rows, then back: 1 s of its 6 s is spent.
        now = 61_000;
        inSight(true);
        expect(section().classList).not.toContain('hero--paused');
        fixture.componentInstance.keepRotationClock();
        expect(animation.currentTime).toBe(1000);
        expect(section().querySelector('h2')?.textContent).toBe('First');
    });

    it('holds on a phone hot or short of battery, and fetches no poster ahead', async () => {
        const poster = (id: string) => ({
            ...slide(id, id),
            backdropSource: 'poster' as const,
            backdropUrl: `https://image.test/${id}.jpg`,
        });
        const asked = async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            return decode.mock.calls.splice(0).map(([url]) => url);
        };
        calm.set(true);
        fixture.detectChanges();
        expect(section().classList).toContain('hero--paused');
        slides.set([poster('a'), poster('b'), poster('c')]);
        expect(await asked()).toEqual(['https://image.test/a.jpg']);
        // Its buttons are all there, and still change the title.
        expect(fixture.componentInstance.canRotate()).toBe(true);
        fixture.componentInstance.show(1);
        expect(await asked()).toEqual(['https://image.test/b.jpg']);

        calm.set(false);
        fixture.detectChanges();
        expect(section().classList).not.toContain('hero--paused');
        fixture.componentInstance.show(0);
        await asked();
        fixture.componentInstance.show(1);
        expect(await asked()).toEqual(['https://image.test/c.jpg']);
    });

    it('is watched only while there is one', () => {
        slides.set([]);
        fixture.detectChanges();
        expect(own().stopped).toBe(true);
    });
});
