import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    PORTAL_SHEET_PREFETCH,
    type PortalSheetTarget,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import {
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';

// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a home page card asks its sheet ahead, as the Films and Series
// pages' cards do — before, nothing provided the asker outside the Xtream
// workspace, and no home page card was wired to it.
describe('DashboardRailComponent — sheets asked ahead (C145 d2)', () => {
    // jsdom has neither; the rail settles its track on the next frame, which
    // the fake timers run.
    const scrollTo = Element.prototype.scrollTo;
    beforeEach(() => {
        (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
            class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        Element.prototype.scrollTo = jest.fn();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
        Element.prototype.scrollTo = scrollTo;
    });

    const card = (
        id: string,
        contentType: DashboardRailCard['contentType'],
        link: string[]
    ): DashboardRailCard =>
        ({
            id,
            title: id,
            icon: 'movie',
            contentType,
            link,
        }) as DashboardRailCard;

    const render = async (provided: boolean) => {
        const asked: [PortalSheetTarget, boolean][] = [];
        await TestBed.configureTestingModule({
            imports: [DashboardRailComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(false) },
                },
                ...(provided
                    ? [
                          {
                              provide: PORTAL_SHEET_PREFETCH,
                              useValue: {
                                  prefetch: (
                                      target: PortalSheetTarget,
                                      urgent: boolean
                                  ) => asked.push([target, urgent]),
                              },
                          },
                      ]
                    : []),
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(DashboardRailComponent);
        fixture.componentRef.setInput('label', 'Reprendre');
        fixture.componentRef.setInput('items', [
            card('film', 'movie', [
                '/workspace',
                'xtreams',
                'p1',
                'vod',
                '5',
                '42',
            ]),
            card('show', 'series', [
                '/workspace',
                'xtreams',
                'p2',
                'series',
                '8',
                '7',
            ]),
            card('stalker', 'movie', [
                '/workspace',
                'stalker',
                's1',
                'vod',
                '5',
                '9',
            ]),
        ]);
        fixture.detectChanges();
        const links = [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll(
                '.rail__card-link'
            ),
        ] as HTMLElement[];
        return { asked, links };
    };

    const press = (element: HTMLElement) => {
        const event = new Event('pointerdown');
        Object.defineProperty(event, 'button', { value: 0 });
        Object.defineProperty(event, 'isPrimary', { value: true });
        element.dispatchEvent(event);
    };

    it("asks a film's or series' sheet with its card's playlist after 0.15 s of hover, at once when pressed", async () => {
        jest.useFakeTimers();
        const { asked, links } = await render(true);
        expect(links).toHaveLength(3);

        links[0].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(149);
        expect(asked).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(asked).toEqual([
            [
                { kind: 'vod', id: '42', categoryId: '5', playlistId: 'p1' },
                false,
            ],
        ]);

        press(links[1]);
        expect(asked[1]).toEqual([
            { kind: 'series', id: '7', categoryId: '8', playlistId: 'p2' },
            true,
        ]);
    });

    it('asks nothing for a card whose link is not an Xtream sheet, nor without an asker', async () => {
        jest.useFakeTimers();
        const { asked, links } = await render(true);
        links[2].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(500);
        press(links[2]);
        expect(asked).toEqual([]);

        TestBed.resetTestingModule();
        const without = await render(false);
        without.links[0].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(500);
        press(without.links[0]);
        expect(without.asked).toEqual([]);
    });
});
