import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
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
});
