import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    keepXtreamNewTitles,
    SettingsStore,
    XTREAM_NEW_TITLES_LIST_EVENT,
} from '@iptvnator/services';
import { injectNewTitlesLink } from './dashboard-new-titles-link';
import { DashboardRailComponent } from './dashboard-rail.component';

/**
 * 3R-NOUVEAUTES-ECRAN (C371 2 b): « Nouveautés › » on the dashboard's new
 * films and series rows, only while the last update's titles are kept.
 */
describe("the dashboard's « Nouveautés » link", () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
    });

    it('appears with the first update that brings new titles, and follows the list', () => {
        const link = TestBed.runInInjectionContext(() => injectNewTitlesLink());
        expect(link()).toBeNull();

        keepXtreamNewTitles(
            localStorage,
            [{ playlistId: 'a', movies: [1], series: [] }],
            false
        );
        expect(link()).toBe('/workspace/new-titles');

        // A list that cannot be read: no link to an empty promise.
        localStorage.setItem('xtream-new-titles-list', '{');
        globalThis.dispatchEvent(new Event(XTREAM_NEW_TITLES_LIST_EVENT));
        expect(link()).toBeNull();
    });

    it('stops listening once the dashboard is gone', () => {
        const remove = jest.spyOn(globalThis, 'removeEventListener');
        TestBed.runInInjectionContext(() => injectNewTitlesLink());
        TestBed.resetTestingModule();

        expect(remove).toHaveBeenCalledWith(
            XTREAM_NEW_TITLES_LIST_EVENT,
            expect.any(Function)
        );
        remove.mockRestore();
    });

    describe('on a row', () => {
        beforeEach(() => {
            (
                globalThis as unknown as { ResizeObserver: unknown }
            ).ResizeObserver = class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        });

        async function renderRail(inputs: Record<string, unknown>) {
            await TestBed.configureTestingModule({
                imports: [DashboardRailComponent, TranslateModule.forRoot()],
                providers: [
                    provideRouter([]),
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(false) },
                    },
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(DashboardRailComponent);
            fixture.componentRef.setInput('label', 'Nouveaux films');
            fixture.componentRef.setInput('items', []);
            fixture.componentRef.setInput(
                'testId',
                'dashboard-xtream-recently-added-rail'
            );
            for (const [name, value] of Object.entries(inputs))
                fixture.componentRef.setInput(name, value);
            fixture.detectChanges();
            return fixture.nativeElement as HTMLElement;
        }

        it('says « Nouveautés › » before « Tout voir », linked to the page', async () => {
            const element = await renderRail({
                newTitlesLink: '/workspace/new-titles',
                seeAllLink: ['/workspace', 'xtreams', 'a', 'vod'],
            });
            const link = element.querySelector<HTMLAnchorElement>(
                '[data-test-id="dashboard-xtream-recently-added-rail-new-titles"]'
            );
            expect(link?.textContent).toContain('WORKSPACE.NEW_TITLES.TITLE');
            expect(link?.getAttribute('href')).toBe('/workspace/new-titles');
            const links = Array.from(
                element.querySelectorAll('.rail__see-all')
            );
            expect(links).toHaveLength(2);
            expect(links[0]).toBe(link);
            expect(links[1].textContent).toContain(
                'WORKSPACE.DASHBOARD.SEE_ALL'
            );
        });

        it('says nothing more without a list', async () => {
            const element = await renderRail({
                seeAllLink: ['/workspace', 'xtreams', 'a', 'vod'],
            });
            expect(element.querySelector('.rail__new-titles')).toBeNull();
            expect(element.querySelectorAll('.rail__see-all')).toHaveLength(1);
        });
    });
});
