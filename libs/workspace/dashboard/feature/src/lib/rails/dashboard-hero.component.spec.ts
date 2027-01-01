import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    provideStartupIntro,
    WorkspaceBarOverlayService,
} from '@iptvnator/workspace/shell/util';
import { DashboardHeroComponent } from './dashboard-hero.component';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { HERO_THUMBNAILS_ALL_SHOWN } from './dashboard-hero-places';
import {
    DASHBOARD_HERO_CLOCK,
    HERO_CLOCK_CHECK_MS,
} from './dashboard-hero-rotation-clock';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import type { DashboardHeroSlide } from './dashboard-hero.utils';
import { heroSpecSlide as slide } from './dashboard-hero.spec-helpers';

describe('DashboardHeroComponent', () => {
    let fixture: ComponentFixture<DashboardHeroComponent>;
    let slides: ReturnType<typeof signal<DashboardHeroSlide[]>>;
    let reducedMotion: boolean;
    let decode: jest.Mock<Promise<void>, [string]>;
    let toggleFavorite: jest.Mock;
    let markImageFailed: jest.Mock<void, [string]>;
    /** The wall clock the rotation guard reads. */
    let now: number;
    /** The startup intro over the page, when a test plays one. */
    let introFinished: Promise<void> | null;

    const host = () => fixture.nativeElement as HTMLElement;
    const activeTitle = () =>
        host().querySelector('[data-test-id=dashboard-hero-slide] h2')
            ?.textContent;
    const dots = () =>
        Array.from(
            host().querySelectorAll<HTMLButtonElement>(
                '[data-test-id=dashboard-hero-dot]'
            )
        );
    const finishActiveDot = () => {
        const fill = host().querySelector(
            '.hero__dot--active .hero__dot-fill'
        ) as HTMLElement;
        fill.dispatchEvent(new Event('animationend'));
        fixture.detectChanges();
    };
    /** jsdom has no Web Animations: the active fill gets a stand-in whose
     * end, like a real one, sends `animationend`. */
    const fakeActiveFill = (currentTime: number, endTime = 6000) => {
        const fill = host().querySelector(
            '.hero__dot--active .hero__dot-fill'
        ) as HTMLElement;
        let time = currentTime;
        const animation = {
            get currentTime() {
                return time;
            },
            set currentTime(value: number) {
                time = value;
                if (value >= endTime) {
                    fill.dispatchEvent(new Event('animationend'));
                }
            },
            effect: { getComputedTiming: () => ({ endTime }) },
        };
        Object.assign(fill, { getAnimations: () => [animation] });
        return animation;
    };
    const keepClock = () => {
        fixture.componentInstance.keepRotationClock();
        fixture.detectChanges();
    };

    function render(): void {
        // Per query: reduced motion only — never the phone held upright,
        // whose cards (`lib-dashboard-hero-phone`) have their own spec.
        window.matchMedia = jest.fn((media: string) => ({
            matches:
                media === '(prefers-reduced-motion: reduce)' && reducedMotion,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
        TestBed.configureTestingModule({
            imports: [DashboardHeroComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: DASHBOARD_HERO_IMAGE_DECODER, useValue: decode },
                { provide: DASHBOARD_HERO_CLOCK, useValue: () => now },
                ...(introFinished ? [provideStartupIntro(introFinished)] : []),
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
                            markImageFailed,
                            toggleFavorite,
                            secondImages: signal(new Map<string, string>()),
                            thumbnails: signal(HERO_THUMBNAILS_ALL_SHOWN),
                        },
                    },
                ],
            },
        });
        fixture = TestBed.createComponent(DashboardHeroComponent);
        fixture.detectChanges();
    }

    beforeEach(() => {
        now = 0;
        introFinished = null;
        reducedMotion = false;
        decode = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
        toggleFavorite = jest.fn().mockResolvedValue(true);
        markImageFailed = jest.fn<void, [string]>();
        slides = signal([
            slide('a', 'First'),
            slide('b', 'Second'),
            slide('c', 'Third'),
        ]);
    });

    it('advances when the active dot finishes its rotation interval', () => {
        render();
        expect(activeTitle()).toBe('First');

        finishActiveDot();
        expect(activeTitle()).toBe('Second');

        finishActiveDot();
        finishActiveDot();
        expect(activeTitle()).toBe('First');
    });

    it('does not advance while keyboard focus is inside the hero', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        section.dispatchEvent(new FocusEvent('focusin'));
        fixture.detectChanges();
        expect(section.classList).toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('First');

        section.dispatchEvent(new FocusEvent('focusout'));
        fixture.detectChanges();
        finishActiveDot();
        expect(activeTitle()).toBe('Second');
    });

    // Hugo, 18 Nov 2026 at 00:01: « il ne dure pas 6s mais plus car la barre
    // s'arrete quelques secondes puis repart ».
    it('keeps rotating with the pointer on it, and after a click inside', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;

        section.dispatchEvent(new Event('mouseenter'));
        section.dispatchEvent(new Event('pointerenter'));
        fixture.detectChanges();
        expect(section.classList).not.toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('Second');

        // A click focuses the dot it lands on: not a reason to stop.
        document.dispatchEvent(new Event('pointerdown'));
        dots()[2].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        dots()[2].click();
        fixture.detectChanges();
        expect(activeTitle()).toBe('Third');
        expect(section.classList).not.toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('First');
    });

    // D2 (Hugo, 18 Nov 2026 at 14:17): « quand l'app est en arriere plan ou
    // autre la barre dans la vitrine se bloque ». The window leaves (its
    // focused dot loses the focus) and comes back (it gives it back).
    const leaveAndComeBack = (focused: HTMLElement) => {
        focused.dispatchEvent(
            new FocusEvent('focusout', { bubbles: true, relatedTarget: null })
        );
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
        focused.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        fixture.detectChanges();
    };
    const clickDot = (index: number) => {
        document.dispatchEvent(new Event('pointerdown'));
        dots()[index].dispatchEvent(
            new FocusEvent('focusin', { bubbles: true })
        );
        dots()[index].click();
        fixture.detectChanges();
    };

    it('keeps rotating when Alt+Tab gives the focus back to a clicked dot', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        clickDot(1);

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Alt', altKey: true })
        );
        leaveAndComeBack(dots()[1]);

        expect(section.classList).not.toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('Third');
    });

    // A modifier key alone (MODIFIER_KEYS: the CDK InputModalityDetector's
    // own, AltGraph and OS) is not a keyboard user moving the focus.
    it('does not take a modifier key alone for keyboard navigation', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        const keys = ['Alt', 'Control', 'Meta', 'Shift', 'AltGraph', 'OS'];
        for (const key of keys) {
            document.dispatchEvent(new Event('pointerdown'));
            document.dispatchEvent(new KeyboardEvent('keydown', { key }));
            section.dispatchEvent(new FocusEvent('focusin'));
            fixture.detectChanges();
            expect(section.classList).not.toContain('hero--paused');
        }
    });

    // As the CDK's FocusMonitor: the focus a returning window gives back
    // keeps the origin it had, whatever key came last.
    it('gives a returning window the pause it had, not the last key', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        clickDot(1);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

        leaveAndComeBack(dots()[1]);

        expect(section.classList).not.toContain('hero--paused');
        // Only that one focus is given back: a Tab right after is a move.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        dots()[2].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        fixture.detectChanges();
        expect(section.classList).toContain('hero--paused');
    });

    it('keeps a keyboard pause across a window switch', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        dots()[0].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        fixture.detectChanges();
        expect(section.classList).toContain('hero--paused');

        leaveAndComeBack(dots()[0]);

        expect(section.classList).toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('First');
    });

    // 5-TEL-ONGLETS-LENTS-F5: a phone keeps the page out of the document and
    // puts it back; the browser then starts the fill anew, from nothing.
    it('leaves the title its whole time when its page comes back from aside', () => {
        render();
        fakeActiveFill(0);
        keepClock();

        now = 60_000;
        const fill = fakeActiveFill(0);
        keepClock();
        expect(fill.currentTime).toBe(0);
        expect(activeTitle()).toBe('First');

        // By the clock again, from there.
        now = 63_000;
        keepClock();
        expect(fill.currentTime).toBe(3000);
        now = 66_000;
        keepClock();
        expect(activeTitle()).toBe('Second');
    });

    // The second cause, measured on 18 Nov 2026 at 00:16: no frame drawn for
    // 1.3 s, the fill stood still and the title lasted 7.2 s.
    it('moves a fill that fell behind the clock, and ends the title on time', () => {
        render();
        const fill = fakeActiveFill(2000);

        now = 4000;
        keepClock();
        expect(fill.currentTime).toBe(4000);

        now = 7100;
        fill.currentTime = 4500;
        keepClock();
        expect(activeTitle()).toBe('Second');

        // The next title starts its own time: on time, its fill is left alone.
        const next = fakeActiveFill(1000);
        now = 8100;
        keepClock();
        expect(next.currentTime).toBe(1000);
        expect(activeTitle()).toBe('Second');
    });

    // Hugo, 18 Nov 2026 at 02:13: « il attend pas que l'intro se fini ou que
    // j'atteris sur accueil des que je lance l'app les 6sec demarre direct ».
    describe('under the startup intro', () => {
        let endIntro: () => void;
        const settle = () => new Promise<void>((done) => setTimeout(done, 0));

        beforeEach(() => {
            introFinished = new Promise<void>((done) => (endIntro = done));
        });

        it('holds its first title while the intro covers it, then gives it its full 6 s', async () => {
            render();
            const section = host().querySelector(
                '[data-test-id=dashboard-hero]'
            ) as HTMLElement;
            expect(section.classList).toContain('hero--paused');
            finishActiveDot();
            expect(activeTitle()).toBe('First');

            const fill = fakeActiveFill(0);
            now = 2600;
            endIntro();
            await settle();
            fixture.detectChanges();
            expect(section.classList).not.toContain('hero--paused');

            // 3 s after the intro: the fill is at 3 s, not at 5.6.
            now = 5600;
            keepClock();
            expect(fill.currentTime).toBe(3000);
            expect(activeTitle()).toBe('First');
            finishActiveDot();
            expect(activeTitle()).toBe('Second');
        });

        it('opens on the first title even when one arrived ahead of it under the intro', async () => {
            render();
            expect(activeTitle()).toBe('First');

            // The live slide waits for its EPG: it comes in first, unseen.
            slides.update((all) => [slide('live', 'On air'), ...all]);
            fixture.detectChanges();
            expect(activeTitle()).toBe('On air');

            endIntro();
            await settle();
            fixture.detectChanges();
            expect(activeTitle()).toBe('On air');
            expect(dots()[0].classList).toContain('hero__dot--active');

            // Once seen, a late slide no longer yanks the title on screen.
            slides.update((all) => [slide('late', 'Late'), ...all]);
            fixture.detectChanges();
            expect(activeTitle()).toBe('On air');
        });
    });

    it('never counts a pause against the title, nor moves a paused fill', () => {
        render();
        const pause = host().querySelector(
            '[data-test-id=dashboard-hero-pause]'
        ) as HTMLButtonElement;
        const fill = fakeActiveFill(1000);

        now = 1000;
        pause.click();
        fixture.detectChanges();
        now = 20000;
        keepClock();
        expect(fill.currentTime).toBe(1000);

        // 1 s before the pause and 1 s after it: 2 s, not 21.
        pause.click();
        fixture.detectChanges();
        now = 21000;
        fill.currentTime = 2000;
        keepClock();
        expect(fill.currentTime).toBe(2000);
        expect(activeTitle()).toBe('First');

        fill.currentTime = 1500;
        keepClock();
        expect(fill.currentTime).toBe(2000);
    });

    it('checks the clock only while the fill runs', () => {
        const setTimer = jest.spyOn(window, 'setInterval');
        const clearTimer = jest.spyOn(window, 'clearInterval');
        const guardTimers = () =>
            setTimer.mock.calls.filter(
                ([, delay]) => delay === HERO_CLOCK_CHECK_MS
            ).length;
        try {
            render();
            expect(guardTimers()).toBe(1);

            const pause = host().querySelector(
                '[data-test-id=dashboard-hero-pause]'
            ) as HTMLButtonElement;
            const cleared = clearTimer.mock.calls.length;
            pause.click();
            fixture.detectChanges();
            expect(clearTimer.mock.calls.length).toBe(cleared + 1);
            expect(guardTimers()).toBe(1);

            pause.click();
            fixture.detectChanges();
            expect(guardTimers()).toBe(2);
        } finally {
            setTimer.mockRestore();
            clearTimer.mockRestore();
        }
    });

    it('sets no clock timer when motion is reduced', () => {
        reducedMotion = true;
        const setTimer = jest.spyOn(window, 'setInterval');
        try {
            render();
            expect(
                setTimer.mock.calls.filter(
                    ([, delay]) => delay === HERO_CLOCK_CHECK_MS
                )
            ).toHaveLength(0);
        } finally {
            setTimer.mockRestore();
        }
    });

    it('lets the user pause and resume the rotation', () => {
        render();
        const pause = host().querySelector(
            '[data-test-id=dashboard-hero-pause]'
        ) as HTMLButtonElement;

        pause.click();
        fixture.detectChanges();
        expect(pause.getAttribute('aria-pressed')).toBe('true');
        finishActiveDot();
        expect(activeTitle()).toBe('First');

        pause.click();
        fixture.detectChanges();
        finishActiveDot();
        expect(activeTitle()).toBe('Second');
    });

    it('resumes on Play even while the button keeps the keyboard focus', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        const pause = host().querySelector(
            '[data-test-id=dashboard-hero-pause]'
        ) as HTMLButtonElement;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        section.dispatchEvent(new FocusEvent('focusin'));
        fixture.detectChanges();
        expect(section.classList).toContain('hero--paused');

        pause.click();
        fixture.detectChanges();
        pause.click();
        fixture.detectChanges();

        expect(section.classList).not.toContain('hero--paused');
        finishActiveDot();
        expect(activeTitle()).toBe('Second');
    });

    it('switches slides from the dots, with roving arrow keys', () => {
        render();

        dots()[2].click();
        fixture.detectChanges();
        expect(activeTitle()).toBe('Third');
        expect(dots()[2].getAttribute('aria-current')).toBe('true');
        expect(dots()[2].tabIndex).toBe(0);
        expect(dots()[0].tabIndex).toBe(-1);

        dots()[2].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight' })
        );
        fixture.detectChanges();
        expect(activeTitle()).toBe('First');
    });

    it('keeps the current slide when a slide arrives late', () => {
        render();
        dots()[1].click();
        fixture.detectChanges();

        slides.set([
            slide('a', 'First'),
            slide('live', 'Live channel'),
            slide('b', 'Second'),
            slide('c', 'Third'),
        ]);
        fixture.detectChanges();

        expect(activeTitle()).toBe('Second');
        expect(dots()).toHaveLength(4);
    });

    it('keeps the first slide when a slide arrives ahead of it untouched', () => {
        slides.set([slide('fav', 'Favourite'), slide('added', 'Import')]);
        render();
        expect(activeTitle()).toBe('Favourite');

        slides.set([
            slide('live', 'Live channel'),
            slide('fav', 'Favourite'),
            slide('added', 'Import'),
        ]);
        fixture.detectChanges();

        expect(activeTitle()).toBe('Favourite');
    });

    it('shows the slide now at the same position when the active one goes', () => {
        render();
        dots()[1].click();
        fixture.detectChanges();

        slides.set([slide('a', 'First'), slide('c', 'Third')]);
        fixture.detectChanges();

        expect(activeTitle()).toBe('Third');
    });

    // Starred from the showcase (Hugo's choice C51 A, 17 Nov 2026), the added
    // film comes back as a favorite, ahead of the others: it stays on screen.
    it('keeps the same title on screen when only its kind changes', () => {
        slides.set([
            slide('added:xtream:p1:movie:1', 'First'),
            slide('added:xtream:p1:movie:2', 'Second'),
        ]);
        render();
        dots()[1].click();
        fixture.detectChanges();

        slides.set([
            slide('favorite:xtream:p1:movie:2', 'Second'),
            slide('added:xtream:p1:movie:1', 'First'),
        ]);
        fixture.detectChanges();

        expect(activeTitle()).toBe('Second');
    });

    it('never auto-rotates under reduced motion, but the dots still work', () => {
        reducedMotion = true;
        render();

        expect(
            host().querySelector('[data-test-id=dashboard-hero-pause]')
        ).toBeNull();
        finishActiveDot();
        expect(activeTitle()).toBe('First');

        dots()[1].click();
        fixture.detectChanges();
        expect(activeTitle()).toBe('Second');
    });

    it('renders a single slide without rotation controls', () => {
        slides.set([slide('a', 'Only')]);
        render();

        expect(activeTitle()).toBe('Only');
        expect(dots()).toHaveLength(0);
        expect(
            host()
                .querySelector('[data-test-id=dashboard-hero-primary-action]')
                ?.getAttribute('href')
        ).toBe('/workspace/a');
    });

    it('lays out every slide but shows and exposes only the active one', () => {
        // The hero is as tall as its tallest slide only while every slide
        // stays in flow; re-creating one slide per change resized it.
        render();
        const contents = () =>
            Array.from(host().querySelectorAll<HTMLElement>('.hero__content'));
        const inert = () => contents().map((el) => el.hasAttribute('inert'));
        const [first, second] = contents();
        expect(inert()).toEqual([false, true, true]);
        const hooks = (testId: string) =>
            Array.from(host().querySelectorAll(`[data-test-id=${testId}]`));
        for (const testId of [
            'dashboard-hero-slide',
            'dashboard-hero-badges',
            'dashboard-hero-primary-action',
        ]) {
            expect(hooks(testId)).toHaveLength(1);
            expect(first.contains(hooks(testId)[0])).toBe(true);
        }

        finishActiveDot();

        expect(contents()).toHaveLength(3);
        expect(contents()[0]).toBe(first);
        expect(contents()[1]).toBe(second);
        expect(inert()).toEqual([true, false, true]);
        expect(second.getAttribute('data-test-id')).toBe(
            'dashboard-hero-slide'
        );
        expect(first.hasAttribute('data-test-id')).toBe(false);
    });

    it('follows Enter to the primary action of the slide on screen', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        const followed: (string | null)[] = [];
        host()
            .querySelectorAll<HTMLElement>('.hero__button--primary')
            .forEach((button) =>
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    followed.push(button.getAttribute('href'));
                })
            );

        dots()[1].click();
        fixture.detectChanges();
        section.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );

        expect(followed).toEqual(['/workspace/b']);
    });

    it('titles each slide with an h2 and leaves the h1 to the page', () => {
        render();

        expect(host().querySelector('h1')).toBeNull();
        expect(activeTitle()).toBe('First');
    });

    it('announces slide changes through one live region that outlives the slides', () => {
        // A live region inserted together with its text is not announced (a
        // slide can arrive late) and the slides not on screen are inert, so
        // it must not belong to a slide.
        render();
        const announcement = () =>
            host().querySelector<HTMLElement>(
                '[data-test-id=dashboard-hero-announcement]'
            );
        const region = announcement();
        expect(region).not.toBeNull();
        expect(
            region?.closest('[data-test-id=dashboard-hero-slide]')
        ).toBeNull();
        expect(
            host()
                .querySelector('[data-test-id=dashboard-hero-slide]')
                ?.hasAttribute('aria-live')
        ).toBe(false);
        // Rotating on its own: silent.
        expect(region?.getAttribute('aria-live')).toBe('off');
        expect(region?.textContent).toContain('First');

        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        // Keyboard focus holds the rotation: the switch is announced.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        section.dispatchEvent(new Event('focusin'));
        dots()[1].click();
        fixture.detectChanges();

        expect(announcement()).toBe(region);
        expect(region?.getAttribute('aria-live')).toBe('polite');
        expect(region?.getAttribute('aria-atomic')).toBe('true');
        expect(region?.textContent).toContain('Second');
    });

    it('names the progress bar after what is progressing', () => {
        slides.set([
            { ...slide('a', 'Movie'), progress: 42 },
            {
                ...slide('b', 'Channel'),
                contentType: 'live',
                programmeTitle: 'Evening programme',
                progress: 10,
            },
        ]);
        render();
        const bar = () =>
            host().querySelector(
                '[data-test-id=dashboard-hero-slide] [role=progressbar]'
            );

        expect(bar()?.getAttribute('aria-label')).toBe('Movie');
        // The translate pipe echoes the key in this test bed.
        expect(bar()?.getAttribute('aria-valuetext')).toBe(
            'WORKSPACE.DASHBOARD.PERCENT_WATCHED'
        );

        dots()[1].click();
        fixture.detectChanges();
        expect(bar()?.getAttribute('aria-label')).toBe('Evening programme');
        // Elapsed share of a live programme: the plain percentage.
        expect(bar()?.hasAttribute('aria-valuetext')).toBe(false);
        expect(bar()?.getAttribute('aria-valuenow')).toBe('10');
    });

    it('positions the progress fill through a custom property, never its width', () => {
        // Animating width re-lays out the page on every live-EPG tick; the
        // stylesheet slides the fill with a transform driven by this property.
        slides.set([
            { ...slide('a', 'Live'), contentType: 'live', progress: 42 },
        ]);
        render();

        const fill = host().querySelector<HTMLElement>('.hero__progress i');
        expect(fill?.style.getPropertyValue('--hero-progress')).toBe('42');
        expect(fill?.style.width).toBe('');
    });

    it('renders nothing when there is nothing to feature', () => {
        slides.set([]);
        render();

        expect(
            host().querySelector('[data-test-id=dashboard-hero]')
        ).toBeNull();
    });

    it('tells the top bar where the showcase and its top pixel are, until it goes', () => {
        const stop = jest.fn();
        const watch = jest
            .spyOn(WorkspaceBarOverlayService.prototype, 'watch')
            .mockReturnValue(stop);
        try {
            render();
            fixture.detectChanges();
            const section = host().querySelector(
                '[data-test-id=dashboard-hero]'
            );
            const mark = section?.querySelector('.hero__top-mark');
            expect(mark?.getAttribute('aria-hidden')).toBe('true');
            expect(watch).toHaveBeenCalledTimes(1);
            expect(watch.mock.calls[0][1]).toBe(section);
            expect(watch.mock.calls[0][2]).toBe(mark);

            slides.set([]);
            fixture.detectChanges();
            expect(stop).toHaveBeenCalledTimes(1);
        } finally {
            watch.mockRestore();
        }
    });

    it('switches slides with the arrow keys and follows Enter on the hero itself', () => {
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        expect(section.getAttribute('tabindex')).toBe('0');

        section.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        fixture.detectChanges();
        expect(activeTitle()).toBe('Second');

        section.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
        );
        fixture.detectChanges();
        expect(activeTitle()).toBe('First');

        const primary = host().querySelector<HTMLElement>(
            '[data-test-id=dashboard-hero-primary-action]'
        ) as HTMLElement;
        const clicked = jest.fn();
        primary.addEventListener('click', (event) => {
            event.preventDefault();
            clicked();
        });
        section.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        expect(clicked).toHaveBeenCalledTimes(1);

        // Keys pressed inside a control belong to that control.
        const dot = dots()[0];
        dot.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        expect(clicked).toHaveBeenCalledTimes(1);
    });

    it('pauses the rotation while the document is hidden', () => {
        const visibility = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('visible');
        render();
        const section = host().querySelector(
            '[data-test-id=dashboard-hero]'
        ) as HTMLElement;
        expect(section.classList).not.toContain('hero--paused');

        visibility.mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        fixture.detectChanges();
        expect(section.classList).toContain('hero--paused');

        visibility.mockReturnValue('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        fixture.detectChanges();
        expect(section.classList).not.toContain('hero--paused');
        visibility.mockRestore();
    });

    // Launch journey, settled shift 0.013 (fenêtre 1, 17 Nov 2026): an <img>
    // laid out before its file arrived grew from 0×0 into place.
    it('puts a poster on the page only once it is decoded', async () => {
        const finish = new Map<string, () => void>();
        decode.mockImplementation(
            (url) => new Promise<void>((done) => finish.set(url, done))
        );
        slides.set([
            {
                ...slide('poster', 'Poster only'),
                backdropUrl: 'https://img.test/poster.jpg',
                backdropSource: 'poster',
            },
            {
                ...slide('later', 'Later poster'),
                backdropUrl: 'https://img.test/later.jpg',
                backdropSource: 'poster',
            },
        ]);
        render();
        const posters = () =>
            host().querySelectorAll('[data-test-id=dashboard-hero-poster]');
        expect(posters()).toHaveLength(0);
        // The slide on screen first: the next never competes with it.
        expect(decode.mock.calls).toEqual([['https://img.test/poster.jpg']]);

        finish.get('https://img.test/poster.jpg')?.();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(posters()).toHaveLength(1);
        // Then the next one, ahead of its turn.
        expect(decode.mock.calls.map(([url]) => url)).toEqual([
            'https://img.test/poster.jpg',
            'https://img.test/later.jpg',
        ]);

        finish.get('https://img.test/later.jpg')?.();
        await fixture.whenStable();
        fixture.detectChanges();
        // Decoded, but not on the page before its slide comes.
        expect(posters()).toHaveLength(1);

        dots()[1].click();
        fixture.detectChanges();
        // On the page in the same change as its slide, active, and never
        // decoded twice.
        expect(posters()).toHaveLength(2);
        expect(posters()[1].classList.contains('hero__poster--active')).toBe(
            true
        );
        expect(decode).toHaveBeenCalledTimes(2);
    });

    it('puts the next poster on the page within the slide change, never in a change of its own', async () => {
        decode.mockImplementation(() => Promise.resolve());
        slides.set([
            {
                ...slide('poster', 'Poster only'),
                backdropUrl: 'https://img.test/poster.jpg',
                backdropSource: 'poster',
            },
            {
                ...slide('later', 'Later poster'),
                backdropUrl: 'https://img.test/later.jpg',
                backdropSource: 'poster',
            },
        ]);
        render();
        await fixture.whenStable();
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const writes: string[][] = [];
        const ready = component.readyPosters;
        const update = ready.update.bind(ready);
        jest.spyOn(ready, 'update').mockImplementation((fn) => {
            update(fn);
            writes.push([...ready()]);
        });

        component.show(1);
        // Published synchronously by show(), before any await.
        expect(writes).toEqual([
            ['https://img.test/poster.jpg', 'https://img.test/later.jpg'],
        ]);
        await fixture.whenStable();
        fixture.detectChanges();
        // Nothing published afterwards, once the decode promise settles.
        expect(writes).toHaveLength(1);
    });

    it('never puts a poster that fails to decode on the page', async () => {
        decode.mockImplementation(() => Promise.reject(new Error('404')));
        slides.set([
            {
                ...slide('poster', 'Broken poster'),
                backdropUrl: 'https://img.test/broken.jpg',
                backdropSource: 'poster',
            },
        ]);
        render();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(
            host().querySelectorAll('[data-test-id=dashboard-hero-poster]')
        ).toHaveLength(0);
    });

    it("stands a title's poster, sharp, over its blurred wash when it has no 16:9 backdrop", async () => {
        slides.set([
            {
                ...slide('poster', 'Poster only'),
                backdropUrl: 'https://img.test/poster.jpg',
                backdropSource: 'poster',
                posterUrl: 'https://img.test/poster.jpg',
            },
            {
                ...slide('wide', 'Wide backdrop'),
                backdropUrl: 'https://img.test/wide.jpg',
                backdropSource: 'backdrop',
                posterUrl: 'https://img.test/poster-2.jpg',
            },
            {
                ...slide('live', 'Channel'),
                contentType: 'live',
                backdropUrl: 'https://img.test/logo.png',
                backdropSource: 'poster',
                posterUrl: 'https://img.test/logo.png',
            },
            slide('none', 'No artwork'),
        ]);
        render();
        await fixture.whenStable();
        fixture.detectChanges();

        // Only the title without a wide backdrop gets the sharp poster: a
        // channel keeps its logo key art, the others have no poster to show.
        const posters = Array.from(
            host().querySelectorAll<HTMLElement>(
                '[data-test-id=dashboard-hero-poster]'
            )
        );
        expect(posters).toHaveLength(1);
        expect(posters[0].querySelector('img')?.getAttribute('src')).toBe(
            'https://img.test/poster.jpg'
        );
        expect(posters[0].classList).toContain('hero__poster--active');
        // It stands in its own stage-sized layer, the one that zooms with
        // the backdrop (the old poster lived inside its backdrop).
        const layer = posters[0].parentElement;
        expect(layer?.classList).toContain('hero__poster-layer');
        expect(layer?.parentElement?.classList).toContain('hero__stage');
        expect(layer?.classList).toContain('hero__poster-layer--active');
        // Its blurred copy still washes the stage beneath it.
        expect(
            host()
                .querySelector('.hero__backdrop--poster .hero__backdrop-image')
                ?.getAttribute('src')
        ).toBe('https://img.test/poster.jpg');

        dots()[1].click();
        fixture.detectChanges();
        expect(posters[0].classList).not.toContain('hero__poster--active');
        // Its zoom holds where it is while another slide is shown.
        expect(layer?.classList).not.toContain('hero__poster-layer--active');
    });

    // The old showcase's plate (`.heroLigneHaut`; Hugo's choice C51 A): a
    // title's badge "Nouveau cette semaine", then its language and technical
    // line; its kind, note, genres, year and account stay off it. A title
    // with no image at all is marked so.
    it('writes a title’s plate as the old showcase: the new badge, the language, the technical line', () => {
        slides.set([
            {
                ...slide('none', 'No artwork'),
                kind: 'added',
                newThisWeek: true,
                language: 'FR',
                technical: '4K · 1 h 52',
                rating: '8.1',
                genres: ['Drama'],
                year: 2021,
            },
            {
                ...slide('wide', 'Wide backdrop'),
                backdropUrl: 'https://img.test/wide.jpg',
                backdropSource: 'backdrop',
            },
        ]);
        render();

        const eyebrow = host().querySelector(
            '[data-test-id=dashboard-hero-slide] .hero__eyebrow'
        );
        expect(
            Array.from(eyebrow?.children ?? [], (child) => child.className)
        ).toEqual(['hero__reason', 'hero__meta']);
        expect(eyebrow?.classList).toContain('hero__eyebrow--badged');
        expect(
            host()
                .querySelector('[data-test-id=dashboard-hero-new]')
                ?.textContent?.trim()
        ).toBe('WORKSPACE.DASHBOARD.HERO_NEW_THIS_WEEK');
        const facts = host().querySelector(
            '[data-test-id=dashboard-hero-badges]'
        );
        expect(
            Array.from(facts?.children ?? [], (child) => [
                child.className,
                child.textContent?.trim(),
            ])
        ).toEqual([
            ['hero__language', 'FR'],
            ['hero__technical', '4K · 1 h 52'],
        ]);
        // The kind, why it is here, the note, genres, year and account: off.
        const plate = eyebrow?.textContent ?? '';
        for (const gone of [
            'WORKSPACE.DASHBOARD.TYPE_MOVIE',
            'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
            '8.1',
            'Drama',
            '2021',
            'Source',
        ]) {
            expect(plate).not.toContain(gone);
        }
        const stages = host().querySelectorAll('.hero__backdrop');
        expect(stages[0].classList).toContain('hero__backdrop--fallback');
        expect(stages[1].classList).not.toContain('hero__backdrop--fallback');
    });

    it('leaves a title with nothing to say without a plate, and its edge at 10px when unbadged', () => {
        slides.set([
            { ...slide('bare', 'Bare'), technical: null },
            { ...slide('fr', 'Tagged'), language: 'FR', technical: null },
        ]);
        render();

        expect(
            host().querySelector(
                '[data-test-id=dashboard-hero-slide] .hero__eyebrow'
            )
        ).toBeNull();
        dots()[1].click();
        fixture.detectChanges();
        const eyebrow = host().querySelector(
            '[data-test-id=dashboard-hero-slide] .hero__eyebrow'
        );
        expect(eyebrow?.classList).not.toContain('hero__eyebrow--badged');
        expect(eyebrow?.querySelector('.hero__reason')).toBeNull();
    });

    // The presenter no longer features a channel (Hugo, 17 Nov 2026 at
    // 20:22); the component still draws one's plate if handed it.
    it('keeps a channel’s plate: why it is here, "Live", its programme and account', () => {
        slides.set([
            {
                ...slide('live', 'Sports'),
                kind: 'recent',
                contentType: 'live',
                technical: null,
                typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_LIVE',
                reasonLabelKey: 'WORKSPACE.DASHBOARD.HERO_FAVORITE_CHANNEL',
                category: 'Sport',
                timeRange: '18:50 – 20:55',
            },
        ]);
        render();

        const eyebrow = host().querySelector(
            '[data-test-id=dashboard-hero-slide] .hero__eyebrow'
        );
        expect(
            Array.from(eyebrow?.children ?? [], (child) => child.className)
        ).toEqual([
            'hero__reason',
            'hero__type hero__type--live',
            'hero__meta',
        ]);
        expect(
            host().querySelector('[data-test-id=dashboard-hero-badges]')
                ?.textContent
        ).toEqual(expect.stringMatching(/Sport.*18:50 – 20:55.*Source/s));
    });

    // The old showcase's star (`.heroFav`)
    it('stars the title on screen beside its button, lit when it is a favorite', () => {
        slides.set([
            {
                ...slide('a', 'Starred'),
                kind: 'added',
                favorite: { active: true },
            },
            {
                ...slide('b', 'Plain'),
                kind: 'added',
                favorite: { active: false },
            },
            slide('c', 'No star'),
        ]);
        render();
        const star = () =>
            host().querySelector<HTMLButtonElement>(
                '[data-test-id=dashboard-hero-favorite]'
            );

        expect(star()?.getAttribute('aria-pressed')).toBe('true');
        expect(star()?.getAttribute('aria-label')).toBe(
            'WORKSPACE.DASHBOARD.HERO_REMOVE_FAVORITE'
        );
        expect(star()?.classList).toContain('hero__favorite--active');
        expect(
            star()
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star');
        // After the primary button, as the old round sat after « Lire ».
        expect(star()?.previousElementSibling?.classList).toContain(
            'hero__button--primary'
        );
        // The star only adds or removes the favorite: it sits in no link and
        // opens nothing, plays nothing (Hugo, 18 Nov 2026 at 02:13: « quand
        // je fais favoris il ne demarre pas tout seul et heuresement »).
        expect(star()?.closest('a')).toBeNull();
        const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl');
        star()?.click();
        expect(toggleFavorite).toHaveBeenCalledWith('a');
        expect(toggleFavorite).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();

        dots()[1].click();
        fixture.detectChanges();
        expect(star()?.getAttribute('aria-pressed')).toBe('false');
        expect(star()?.getAttribute('aria-label')).toBe(
            'WORKSPACE.DASHBOARD.HERO_ADD_FAVORITE'
        );
        expect(
            star()
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star_border');

        dots()[2].click();
        fixture.detectChanges();
        expect(star()).toBeNull();
    });

    // Hugo's capture 125142.png: "Trance" under a framed "FR".
    it('frames the language first among the facts, only when the name had one', () => {
        slides.set([
            { ...slide('fr', 'Trance'), language: 'FR' },
            slide('none', 'Untagged'),
        ]);
        render();

        const facts = host().querySelector(
            '[data-test-id=dashboard-hero-badges]'
        );
        expect(facts?.firstElementChild?.className).toBe('hero__language');
        expect(facts?.firstElementChild?.textContent?.trim()).toBe('FR');
        expect(
            host().querySelectorAll('[data-test-id=dashboard-hero-language]')
        ).toHaveLength(1);
        expect(activeTitle()).toBe('Trance');

        dots()[1].click();
        fixture.detectChanges();
        expect(activeTitle()).toBe('Untagged');
        expect(
            host().querySelector('[data-test-id=dashboard-hero-language]')
        ).toBeNull();
    });

    // Hugo, 17 Nov 2026: the Home screen as the old app's, its look at
    // 100 %. Its showcase names each title under a thumbnail of its picture.
    it('shows a named thumbnail per title in place of the dots', () => {
        slides.set([
            slide('none', 'No artwork'),
            {
                ...slide('wide', 'Wide backdrop'),
                backdropUrl: 'https://img.test/wide.jpg',
                backdropSource: 'backdrop',
            },
            {
                ...slide('chan', 'A channel'),
                contentType: 'live',
                backdropUrl: 'https://img.test/logo.png',
                backdropSource: 'poster',
            },
        ]);
        render();

        expect(
            dots().map((dot) => dot.querySelector('.hero__nom')?.textContent)
        ).toEqual(['No artwork', 'Wide backdrop', 'A channel']);
        expect(
            dots().map(
                (dot) =>
                    dot
                        .querySelector('.hero__vignette img')
                        ?.getAttribute('src') ?? null
            )
        ).toEqual([
            null,
            'https://img.test/wide.jpg',
            'https://img.test/logo.png',
        ]);
        // A channel's logo is shown whole, not cropped.
        expect(
            dots()[2]
                .querySelector('.hero__vignette')
                ?.classList.contains('hero__vignette--logo')
        ).toBe(true);
        // The rotation still runs off each thumbnail's rail.
        expect(
            dots().every(
                (dot) => !!dot.querySelector('.hero__trait .hero__dot-fill')
            )
        ).toBe(true);
        finishActiveDot();
        expect(activeTitle()).toBe('Wide backdrop');
    });

    // The hero's thumbnails drew TMDB's 2880- to 3840-px originals at 116 px
    // at most (`notes/fenetre-5-travail/s2-14/sonde-2.json`, 29 Nov 2026).
    it("asks TMDB for a wide thumbnail's small rendition, a poster and the backdrop kept whole, the picture reported once it fails too", () => {
        slides.set([
            {
                ...slide('wide', 'Wide backdrop'),
                backdropUrl: 'https://image.tmdb.org/t/p/original/abc.jpg',
                backdropSource: 'backdrop',
            },
            {
                ...slide('poster', 'Poster only'),
                backdropUrl: 'https://image.tmdb.org/t/p/w500/poster.jpg',
                backdropSource: 'poster',
            },
        ]);
        render();

        expect(
            dots()[0].querySelector('.hero__vignette img')?.getAttribute('src')
        ).toBe('https://image.tmdb.org/t/p/w300/abc.jpg');
        expect(
            dots()[1].querySelector('.hero__vignette img')?.getAttribute('src')
        ).toBe('https://image.tmdb.org/t/p/w500/poster.jpg');
        expect(
            host()
                .querySelector('img.hero__backdrop-image')
                ?.getAttribute('src')
        ).toBe('https://image.tmdb.org/t/p/original/abc.jpg');
        const vignette = dots()[0].querySelector('.hero__vignette img');
        vignette?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(markImageFailed).not.toHaveBeenCalled();
        vignette?.dispatchEvent(new Event('error'));
        expect(markImageFailed).toHaveBeenCalledWith(
            'https://image.tmdb.org/t/p/original/abc.jpg'
        );
        expect(markImageFailed).toHaveBeenCalledTimes(1);

        // Drawn by the last visit (dashboard-hero-still.ts): in the image's
        // place and framing, no `<img>` left to decode; then let go, or it
        // would hold the whole page it leaves.
        const still = document.createElement('canvas');
        slides.update(([wide, poster]) => [{ ...wide, still }, poster]);
        fixture.detectChanges();
        expect(still.parentElement?.className).toBe('hero__backdrop-image');
        expect(still.style.objectPosition).toBe('center 30%');
        expect(host().querySelector('.hero__backdrop--active img')).toBeNull();
        fixture.destroy();
        expect(still.parentElement).toBeNull();
    });

    it('shades the text over a picture, not over a poster wash', () => {
        slides.set([
            {
                ...slide('wide', 'Wide backdrop'),
                backdropUrl: 'https://img.test/wide.jpg',
                backdropSource: 'backdrop',
            },
            {
                ...slide('tall', 'Poster only'),
                backdropUrl: 'https://img.test/tall.jpg',
                backdropSource: 'poster',
            },
            slide('none', 'No artwork'),
            { ...slide('chan', 'A channel'), contentType: 'live' },
        ]);
        render();

        expect(
            Array.from(
                host().querySelectorAll<HTMLElement>('.hero__content'),
                (content) => content.classList.contains('hero__content--on-art')
            )
        ).toEqual([true, false, false, true]);
    });

    it('makes the secondary action a round with its label for screen readers', () => {
        slides.set([
            {
                ...slide('one', 'One'),
                secondaryAction: {
                    labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                    icon: 'info',
                    link: ['/workspace', 'one', 'details'],
                    testId: 'dashboard-hero-secondary-action',
                },
            },
        ]);
        render();

        const secondary = host().querySelector(
            '[data-test-id=dashboard-hero-secondary-action]'
        );
        expect(secondary?.getAttribute('aria-label')).toBe(
            'WORKSPACE.DASHBOARD.HERO_DETAILS'
        );
        expect(secondary?.getAttribute('title')).toBe(
            'WORKSPACE.DASHBOARD.HERO_DETAILS'
        );
        expect(secondary?.querySelector('span')).toBeNull();
        expect(
            secondary
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('info');
    });

    // The old Films showcase's third round (`.heroRond`): after the star, the
    // icon alone, « Télécharger ce film » read out, the hint on hover.
    it("shows a film's download round after the star, only where offered", () => {
        slides.set([
            {
                ...slide('one', 'One'),
                favorite: { active: false },
                download: {
                    labelKey: 'WORKSPACE.DASHBOARD.HERO_DOWNLOAD',
                    icon: 'download',
                    link: ['/workspace', 'one'],
                    testId: 'dashboard-hero-download',
                },
            },
            slide('two', 'Two'),
        ]);
        render();

        const round = host().querySelector<HTMLElement>(
            '[data-test-id=dashboard-hero-download]'
        );
        expect(round?.classList).toContain('hero__button--secondary');
        expect(round?.getAttribute('aria-label')).toBe(
            'WORKSPACE.DASHBOARD.HERO_DOWNLOAD'
        );
        expect(round?.getAttribute('title')).toBe(
            'WORKSPACE.DASHBOARD.HERO_DOWNLOAD_HINT'
        );
        expect(
            round?.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')
        ).toBe('download');
        expect(round?.previousElementSibling?.classList).toContain(
            'hero__favorite'
        );
        // One round per film that offers it: the second slide has none.
        expect(host().querySelectorAll('.hero__download')).toHaveLength(1);
    });
});
