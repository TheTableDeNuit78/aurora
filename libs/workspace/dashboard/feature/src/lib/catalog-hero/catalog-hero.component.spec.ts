import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import type { CoverSize } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { DASHBOARD_HERO_DECODE_FIRST } from '../rails/dashboard-hero-image-decoder';
import { CatalogHeroSources } from './catalog-hero-sources';
import { CatalogHeroComponent } from './catalog-hero.component';

// The home page's showcase at the head of Films (Hugo, 17 Nov 2026 at 13:22:
// "films on garde comme l'ancien avec la vitrine").
describe('CatalogHeroComponent', () => {
    const styles = readFileSync(
        resolve(__dirname, 'catalog-hero.component.scss'),
        'utf8'
    );
    const host = /:host \{([\s\S]*?)\n\}/.exec(styles)?.[1] ?? '';

    // The card size it reads; a test that follows it gives its own. The
    // desktop app's showcase, which reads the catalogue database (the phone's
    // reads the account's store, tested in catalog-hero-sources.spec.ts).
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { coverSize: signal<CoverSize>('medium') },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsPortalActivityStorage: true },
                },
            ],
        });
    });

    // films.md § 0 ter: the old Films kept 511px under its showcase for the
    // first row of medium cards, where the home page keeps 426px for a rail.
    it("keeps the old Films' room for the first row of cards under it", () => {
        expect(host).toMatch(/--hero-below: 511px;/);
    });

    // S2-13 (films.md:187-189, series.md:193-194): the old room for each
    // size's first row — 418 very small, 445 small, 622 large; 511 stayed
    // for all four once the sizes came (783ff5ca3).
    it.each([
        ['xsmall', 418],
        ['small', 445],
        ['large', 622],
    ])('keeps the old room under it for %s cards (%ipx)', (size, room) => {
        const rule = new RegExp(
            `:host\\(\\[data-cover-size='${size}'\\]\\) \\{\\s*--hero-below: ${room}px;\\s*\\}`
        );
        expect(styles).toMatch(rule);
    });

    it("names the grid's card size on itself, medium when none is set", () => {
        const coverSize = signal<CoverSize | undefined>(undefined);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DashboardDataService,
                    useValue: {
                        getGlobalRecentlyAddedItems: jest.fn(() =>
                            Promise.resolve([])
                        ),
                    },
                },
                { provide: SettingsStore, useValue: { coverSize } },
            ],
        });
        TestBed.overrideComponent(CatalogHeroComponent, {
            set: { imports: [], template: '' },
        });
        const fixture = TestBed.createComponent(CatalogHeroComponent);
        fixture.componentRef.setInput('playlistId', 'p1');
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        expect(element.dataset['coverSize']).toBe('medium');

        coverSize.set('large');
        fixture.detectChanges();
        expect(element.dataset['coverSize']).toBe('large');

        coverSize.set('xsmall');
        fixture.detectChanges();
        expect(element.dataset['coverSize']).toBe('xsmall');
    });

    // Edge to edge from the window's top, as on the home page; 26px above
    // the title (its own margins, with no row gap here).
    it('runs edge to edge under the bar, with no gap of the home page’s rows', () => {
        expect(host).toMatch(
            /--dashboard-gutter: clamp\(24px, 4\.2vw, 100px\);/
        );
        expect(host).toMatch(/--dashboard-top-gutter: 0px;/);
        expect(host).toMatch(/--dashboard-gap: 0px;/);
        expect(host).toMatch(
            /--workspace-under-bar: var\(--workspace-bar-band, 0px\);/
        );
        expect(host).toMatch(
            /padding: var\(--workspace-under-bar\) var\(--dashboard-gutter\) 0;/
        );
    });

    // The page's inputs reach the titles' reader: the account, the type, and
    // the revision that has it read again while an account is still arriving.
    it("hands the page's account, type and revision to its titles", () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DashboardDataService,
                    useValue: {
                        getGlobalRecentlyAddedItems: jest.fn(() =>
                            Promise.resolve([])
                        ),
                    },
                },
            ],
        });
        // The showcase itself is the home page's, tested there.
        TestBed.overrideComponent(CatalogHeroComponent, {
            set: { imports: [], template: '' },
        });
        const fixture = TestBed.createComponent(CatalogHeroComponent);
        fixture.componentRef.setInput('playlistId', 'p1');
        fixture.componentRef.setInput('contentType', 'vod');
        fixture.componentRef.setInput('revision', 320);
        fixture.detectChanges();

        const sources = fixture.debugElement.injector.get(CatalogHeroSources);
        expect(sources.playlistId()).toBe('p1');
        expect(sources.contentType()).toBe('vod');
        expect(sources.revision()).toBe(320);

        fixture.componentRef.setInput('revision', 360);
        fixture.detectChanges();
        expect(sources.revision()).toBe(360);
    });

    // #11 (27 Nov 2026): the grid of Films and Series draws in the same
    // frames as the showcase; its wide images decode apart first.
    it('has its wide images decoded apart before they show, the home page not', () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DashboardDataService,
                    useValue: {
                        getGlobalRecentlyAddedItems: jest.fn(() =>
                            Promise.resolve([])
                        ),
                    },
                },
            ],
        });
        TestBed.overrideComponent(CatalogHeroComponent, {
            set: { imports: [], template: '' },
        });
        const fixture = TestBed.createComponent(CatalogHeroComponent);
        fixture.componentRef.setInput('playlistId', 'p1');

        expect(
            fixture.debugElement.injector.get(DASHBOARD_HERO_DECODE_FIRST)
        ).toBe(true);
        expect(TestBed.inject(DASHBOARD_HERO_DECODE_FIRST)).toBe(false);
    });
});
