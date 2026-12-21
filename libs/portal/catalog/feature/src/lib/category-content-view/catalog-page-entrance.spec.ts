import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
    arrivesFromElsewhere,
    catalogPageOf,
    createCatalogPageEntrance,
} from './catalog-page-entrance';

// S2-13 (films.md:84-85, series.md:172-173): Films and Series come in as the
// old `.page`, once a visit — a category, « Tout » or a closed sheet stayed
// on the same page.
describe('catalogPageOf', () => {
    it('names the page up to its type, for both providers', () => {
        expect(catalogPageOf('/workspace/xtreams/p1/vod')).toBe(
            '/workspace/xtreams/p1/vod'
        );
        expect(catalogPageOf('/workspace/xtreams/p1/vod/12')).toBe(
            '/workspace/xtreams/p1/vod'
        );
        expect(catalogPageOf('/workspace/xtreams/p1/vod/12/345?x=1#f')).toBe(
            '/workspace/xtreams/p1/vod'
        );
        expect(catalogPageOf('/workspace/stalker/s1/series/7')).toBe(
            '/workspace/stalker/s1/series'
        );
    });

    it('names no page without a type of its own', () => {
        expect(catalogPageOf('/workspace/xtreams/p1/live/3')).toBeNull();
        expect(catalogPageOf('/workspace/dashboard')).toBeNull();
        // A word that only starts like one is not a type.
        expect(catalogPageOf('/workspace/xtreams/p1/vodka')).toBeNull();
    });
});

describe('arrivesFromElsewhere', () => {
    const films = '/workspace/xtreams/p1/vod';

    it('comes in at the start, from another screen, type or account', () => {
        expect(arrivesFromElsewhere(null, films)).toBe(true);
        expect(arrivesFromElsewhere('/workspace/dashboard', films)).toBe(true);
        expect(
            arrivesFromElsewhere('/workspace/xtreams/p1/series/4', films)
        ).toBe(true);
        expect(arrivesFromElsewhere('/workspace/xtreams/p2/vod', films)).toBe(
            true
        );
        expect(arrivesFromElsewhere('/workspace/xtreams/p1/live', films)).toBe(
            true
        );
    });

    it('stays still between « Tout », a category and a sheet of its page', () => {
        expect(arrivesFromElsewhere(films, `${films}/12`)).toBe(false);
        expect(arrivesFromElsewhere(`${films}/12`, films)).toBe(false);
        expect(arrivesFromElsewhere(`${films}/12/345`, `${films}/12`)).toBe(
            false
        );
    });
});

describe('createCatalogPageEntrance — read as the router builds the page', () => {
    const seen: boolean[] = [];

    @Component({ template: '' })
    class PageProbeComponent {
        constructor() {
            seen.push(createCatalogPageEntrance());
        }
    }

    @Component({ template: '' })
    class OtherScreenComponent {}

    beforeEach(() => {
        seen.length = 0;
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {
                        path: 'workspace/xtreams/:id/vod',
                        component: PageProbeComponent,
                    },
                    {
                        path: 'workspace/xtreams/:id/vod/:categoryId',
                        component: PageProbeComponent,
                    },
                    {
                        path: 'workspace/xtreams/:id/series',
                        component: PageProbeComponent,
                    },
                    { path: 'home', component: OtherScreenComponent },
                ]),
            ],
        });
    });

    it('comes in once a visit, the page built again from « Tout » to a category', async () => {
        const harness = await RouterTestingHarness.create();
        await harness.navigateByUrl('/workspace/xtreams/p1/vod');
        // « Tout » and a category are two routes: the page is built again.
        await harness.navigateByUrl('/workspace/xtreams/p1/vod/12');
        await harness.navigateByUrl('/workspace/xtreams/p1/vod');
        await harness.navigateByUrl('/workspace/xtreams/p1/series');
        await harness.navigateByUrl('/home');
        await harness.navigateByUrl('/workspace/xtreams/p1/vod/12');

        expect(seen).toEqual([true, false, false, true, true]);
    });
});

// The real stylesheet, compiled.
const ROOT = resolve(__dirname, '../../../../../../..');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const css = compile(
    resolve(__dirname, 'category-content-view.component.scss'),
    {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }
)
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

describe('CategoryContentViewComponent — its entrance', () => {
    it('rises 6px from transparent in 220ms, 16 ms in, keeping nothing after', () => {
        expect(css).toContain(
            ':host(.catalog-page-entrance) { animation: catalog-page-fade-up 220ms cubic-bezier(0.2, 0.7, 0.3, 1) -16ms backwards; }'
        );
        expect(css).toContain(
            '@keyframes catalog-page-fade-up { from { opacity: 0; transform: translateY(6px); } }'
        );
    });

    it('stays still when the system asks for less motion', () => {
        expect(css).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{ :host\(\.catalog-page-entrance\) \{ animation: none; \} \}/
        );
    });

    it('moves nothing on the page without its class', () => {
        const host = [...css.matchAll(/(?:^|\}) ?:host \{([^}]*)\}/g)].map(
            ([, body]) => body
        );
        expect(host.some((body) => body.includes('animation'))).toBe(false);
    });
});
