import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    getGlobalFavoriteNavigation,
    getRecentItemNavigation,
    PORTAL_PLACE_AHEAD,
    PORTAL_SHEET_PREFETCH,
    type SheetOpening,
} from '@iptvnator/portal/shared/util';
import { SHEET_PREFETCH_DWELL_MS } from '@iptvnator/ui/components';
import { DashboardHeroComponent } from './dashboard-hero.component';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { HERO_THUMBNAILS_ALL_SHOWN } from './dashboard-hero-places';
import { DASHBOARD_HERO_CLOCK } from './dashboard-hero-rotation-clock';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import type { DashboardHeroSlide } from './dashboard-hero.utils';
import { heroSpecSlide as slide } from './dashboard-hero.spec-helpers';

// Hugo's choice C120 1 (24 Nov 2026): « Un clic sur le titre ouvre la
// fiche ». Its own spec: dashboard-hero.component.spec.ts is at its size limit.

describe('DashboardHeroComponent title link (C120 1)', () => {
    let fixture: ComponentFixture<DashboardHeroComponent>;
    const slides = signal<DashboardHeroSlide[]>([]);
    const prefetch = jest.fn();
    const askPlace = jest.fn();

    afterEach(() => jest.useRealTimers());

    const host = () => fixture.nativeElement as HTMLElement;
    const activeTitle = () =>
        host().querySelector('[data-test-id=dashboard-hero-slide] h2')
            ?.textContent;

    function render(): void {
        // The desktop hero: no reduced motion, never the phone held upright.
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
                    useValue: jest.fn(() => Promise.resolve()),
                },
                { provide: DASHBOARD_HERO_CLOCK, useValue: () => 0 },
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
                { provide: PORTAL_PLACE_AHEAD, useValue: askPlace },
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
                            toggleFavorite: jest.fn().mockResolvedValue(true),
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

    // A real link, so the keyboard reaches it, which the old Aurora's
    // clickable h2 never let it do.
    it('makes the title a link to its page, never playing, a channel title plain', () => {
        slides.set([
            {
                ...slide('one', 'One'),
                detailLink: {
                    link: ['/workspace', 'one', 'details'],
                    state: { resume: false },
                },
            },
            slide('two', 'Two'),
        ]);
        render();
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigateByUrl')
            .mockResolvedValue(true);

        const titles = host().querySelectorAll('h2.hero__title');
        const link =
            titles[0].querySelector<HTMLAnchorElement>('a.hero__title-link');
        expect(activeTitle()).toBe('One');
        expect(link?.getAttribute('href')).toBe('/workspace/one/details');
        expect(link?.getAttribute('data-test-id')).toBe(
            'dashboard-hero-title-link'
        );
        // No page, no link: the title alone, as before.
        expect(titles[1].querySelector('a')).toBeNull();
        expect(titles[1].textContent).toBe('Two');

        link?.click();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate.mock.calls[0][1]).toMatchObject({
            state: { resume: false },
        });
    });

    // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: only a button that starts
    // its title has the places of its account asked with its sheet, and never
    // because the showcase turned under a pointer left there.
    it('asks the places of the account ahead for « Lire » and « Reprendre » alone, once for a pointer that stays', () => {
        jest.useFakeTimers();
        const opens = (
            label: string,
            opening: SheetOpening
        ): DashboardHeroSlide => {
            const made = slide(label, label);
            const link = [...opening.link];
            return {
                ...made,
                primaryAction: {
                    ...made.primaryAction,
                    labelKey: `WORKSPACE.DASHBOARD.${label}`,
                    link,
                    state: opening.state,
                },
                detailLink: { link, state: opening.state },
            };
        };
        const film = {
            id: 81,
            title: 'One',
            type: 'movie' as const,
            playlist_id: 'p1',
            category_id: 5,
            source: 'xtream' as const,
            added_at: '2026-03-01T00:00:00.000Z',
            viewed_at: '2026-03-01T00:00:00.000Z',
        };
        // As the showcase opens them: a favourite and a title to resume name
        // their film in their state alone, a title just added in its link.
        slides.set([
            opens(
                'HERO_PLAY_TITLE',
                getGlobalFavoriteNavigation({ ...film, xtream_id: 42 })
            ),
            opens(
                'HERO_CONTINUE',
                getRecentItemNavigation({ ...film, xtream_id: 43 })
            ),
            opens('HERO_EPISODES', {
                link: ['/workspace', 'xtreams', 'p2', 'series', '6', '7'],
            }),
        ]);
        render();
        const point = (type: string, button: Element | undefined) => {
            button?.dispatchEvent(
                Object.assign(new Event(type), {
                    button: 0,
                    isPrimary: true,
                    screenX: 7,
                    screenY: 5,
                })
            );
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
        };
        const [lire, reprendre, episodes] = host().querySelectorAll(
            '.hero__button--primary'
        );
        const [title] = host().querySelectorAll('a.hero__title-link');

        point('pointerdown', title);
        point('pointerdown', episodes);
        expect(prefetch.mock.calls.map(([{ id }]) => id)).toEqual([42, '7']);
        expect(askPlace).not.toHaveBeenCalled();
        point('pointerenter', lire);
        expect(askPlace.mock.calls).toEqual([
            ['p1', { id: 42, pressed: false }],
        ]);
        // The showcase turns: its next title comes under the same pointer,
        // which has its sheet prepared but asks the provider nothing.
        point('pointerleave', lire);
        point('pointerenter', reprendre);
        expect(prefetch).toHaveBeenCalledTimes(4);
        expect(askPlace).toHaveBeenCalledTimes(1);
        // Pressed, both ask, and name the film their click starts.
        point('pointerdown', reprendre);
        point('pointerdown', lire);
        expect(askPlace.mock.calls.slice(1)).toEqual([
            ['p1', { id: 43, pressed: true }],
            ['p1', { id: 42, pressed: true }],
        ]);
    });
});
