import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import {
    CatalogShowcaseLayoutService,
    type PortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import {
    GridListComponent,
    type GridListItem,
} from '../components/grid-list/grid-list.component';
import { LiveShowcaseToolbarComponent } from './live-showcase-toolbar.component';
import { LiveTilesPageComponent } from './live-tiles-page.component';
import { LIVE_TILES_VIEW_STORAGE_KEY } from './live-tiles-view';

// Hugo, 19 Dec 2026 at 01:12: « Poir tout les écrans que IPTVnator a soit fait
// les supprimer, ou e les refaire ect ». Direct of a Stalker portal is the page
// an Xtream account's Direct shows: its header, its toolbar, its tiles.

interface Row {
    readonly id: string;
    readonly name: string;
}

const rows = (count: number, from = 0): Row[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `ch-${from + index}`,
        name: `Channel ${from + index}`,
    }));

@Component({
    imports: [LiveTilesPageComponent],
    template: `<app-live-tiles-page
        [channels]="channels()"
        [rows]="rows()"
        [tileOf]="tileOf()"
        [searchTerm]="term()"
        [searchField]="false"
        [loading]="loading()"
        [favorites]="2"
        [sortMode]="sort()"
        (sortModeChange)="sort.set($event)"
        [railFolded]="folded()"
        [panelsHidden]="hidden()"
        [columnless]="columnless()"
        (channelActivated)="played.push($event)"
        (favoriteToggled)="favorited.push($event)"
        (drawnRowsChange)="drawn.push($event)"
        (visibleRowsChange)="visible.push($event)"
        [rowsPassing]="passing"
    >
        <p liveTilesNotice>120/400</p>
    </app-live-tiles-page>`,
})
class HostComponent {
    readonly channels = signal<readonly Row[]>(rows(120));
    readonly rows = signal<readonly Row[]>(this.channels());
    readonly made: Row[] = [];
    readonly tileOf = signal((row: Row): GridListItem => {
        this.made.push(row);
        return { xtream_id: row.id, title: row.name };
    });
    readonly term = signal('');
    readonly loading = signal(false);
    readonly sort = signal<PortalChannelSortMode>('server');
    readonly folded = signal(false);
    readonly hidden = signal(false);
    readonly columnless = signal(false);
    readonly played: Row[] = [];
    readonly favorited: Row[] = [];
    readonly visible: (readonly Row[])[] = [];
    readonly passed: (readonly Row[])[] = [];
    readonly passing = (rows: readonly Row[]) => this.passed.push(rows);
    readonly drawn: (readonly Row[])[] = [];
}

describe('LiveTilesPageComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;

    const element = <T extends HTMLElement = HTMLElement>(selector: string) =>
        (fixture.nativeElement as HTMLElement).querySelector<T>(selector);
    const page = (): LiveTilesPageComponent<Row> =>
        fixture.debugElement.query(By.directive(LiveTilesPageComponent))
            .componentInstance;
    const grid = (): GridListComponent =>
        fixture.debugElement.query(By.directive(GridListComponent))
            .componentInstance;
    const toolbar = (): LiveShowcaseToolbarComponent | undefined =>
        fixture.debugElement.query(By.directive(LiveShowcaseToolbarComponent))
            ?.componentInstance;

    beforeEach(() => {
        localStorage.removeItem(LIVE_TILES_VIEW_STORAGE_KEY);
        TestBed.configureTestingModule({
            imports: [HostComponent, TranslateModule.forRoot()],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHELL: { BAR: { LIVE: 'Direct' } },
                LIVE_HEADER: {
                    CHANNELS: '{{total}} chaînes · {{guide}} avec programme',
                    TOTAL: '{{total}} chaînes',
                    FAVORITES: '· {{count}} dans tes favoris',
                },
            },
        });
        translate.use('fr');
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => localStorage.removeItem(LIVE_TILES_VIEW_STORAGE_KEY));

    it('shows Direct’s header, its toolbar, then the tiles', () => {
        const order = Array.from(
            element('.live-all-items-content')?.children ?? []
        ).map((child) => child.tagName.toLowerCase());
        expect(order).toEqual([
            'div',
            'p',
            'app-live-showcase-toolbar',
            'app-grid-list',
        ]);
        expect(
            element('[data-test-id="live-page-title"]')?.textContent
        ).toMatch(/Direct/);
        // A portal names no guide channel: nothing says « 0 avec programme ».
        expect(
            element('[data-test-id="live-page-counts"]')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('120 chaînes · 2 dans tes favoris');
        expect(grid().auroraTiles()).toBe(true);
        expect(toolbar()?.count()).toBe(120);
    });

    it('draws fifty tiles, then fifty more each time the grid nears its end', () => {
        expect(page().items()).toHaveLength(50);
        // Twenty thousand channels are never all made into tiles.
        expect(host.made).toHaveLength(50);
        const first = page().items();

        page().loadMore();
        fixture.detectChanges();
        expect(page().items()).toHaveLength(100);
        // The same tiles at the head: a next page, not a new list.
        expect(page().items().slice(0, 50)).toEqual(first);
        expect(page().items()[0]).toBe(first[0]);

        page().loadMore();
        fixture.detectChanges();
        expect(page().items()).toHaveLength(120);
        expect(page().hasMore()).toBe(false);
        page().loadMore();
        expect(page().items()).toHaveLength(120);
    });

    // The lock of 5-DIRECT-F5's cause: fifty tiles were built before Direct's
    // first picture, fifteen of them on screen.
    describe('its first picture', () => {
        const { innerWidth, innerHeight } = window;
        let frames: FrameRequestCallback[];
        const tiles = () =>
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                'app-grid-list mat-card'
            ).length;
        /** Runs the frame's callbacks, the page's own and the grid's. */
        const frame = () => {
            for (const callback of frames.splice(0)) callback(0);
            fixture.detectChanges();
        };
        const quiet = async () => {
            await new Promise((resolve) => setTimeout(resolve));
            fixture.detectChanges();
        };
        const open = (loading = false) => {
            fixture.destroy();
            frames = [];
            fixture = TestBed.createComponent(HostComponent);
            host = fixture.componentInstance;
            host.loading.set(loading);
            // A page waits only while it has no channel at all.
            if (loading) host.rows.set([]);
            fixture.detectChanges();
        };

        beforeEach(() => {
            frames = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => frames.push(callback)
            );
            // The app's startup window.
            Object.assign(window, { innerWidth: 1264, innerHeight: 681 });
            window.dispatchEvent(new Event('resize'));
        });
        afterEach(() => {
            jest.restoreAllMocks();
            Object.assign(window, { innerWidth, innerHeight });
        });

        it('draws what the window holds, then the rest, without asking for a next page meanwhile', async () => {
            open();
            expect(tiles()).toBe(24);
            expect(page().items()).toHaveLength(50);
            // In jsdom the grid's bottom is always near: only the wait for
            // the rest keeps the next page from being asked for.
            frame();
            expect(tiles()).toBe(24);
            expect(page().items()).toHaveLength(50);

            await quiet();
            expect(tiles()).toBe(50);
            expect(page().items()).toHaveLength(50);
            // The grid's end is its own again.
            frame();
            expect(page().items()).toHaveLength(100);
            expect(tiles()).toBe(100);
        });

        it('waits for the channels, then draws them the same way', async () => {
            open(true);
            frame();
            await quiet();
            expect(tiles()).toBe(0);

            host.rows.set(rows(120));
            host.loading.set(false);
            fixture.detectChanges();
            expect(tiles()).toBe(24);
            frame();
            await quiet();
            expect(tiles()).toBe(50);
        });

        // A phone lays the whole page out to tell its window's size: a size no
        // resize told of is a question asked.
        it('asks for the window’s size at a resize alone, never as it is built', () => {
            Object.assign(window, { innerWidth: 1264, innerHeight: 300 });
            open();
            expect(tiles()).toBe(24);
            window.dispatchEvent(new Event('resize'));
            open();
            expect(tiles()).toBe(12);
        });

        it('draws every later list whole', async () => {
            open();
            frame();
            await quiet();
            host.sort.set('name-asc');
            fixture.detectChanges();
            expect(tiles()).toBe(50);
            toolbar()?.viewChange.emit('list');
            fixture.detectChanges();
            expect(tiles()).toBe(50);
        });

        it('draws nothing more once left', async () => {
            open();
            const cancelled = jest.spyOn(window, 'cancelAnimationFrame');
            fixture.destroy();
            expect(cancelled).toHaveBeenCalled();
        });
    });

    it('tells the channels it draws, a page at a time, before any is scrolled to', () => {
        expect(host.drawn.at(-1)).toEqual(host.rows().slice(0, 50));
        expect(host.visible).toEqual([]);
        page().loadMore();
        fixture.detectChanges();
        expect(host.drawn.at(-1)).toEqual(host.rows().slice(0, 100));
    });

    it.each([
        ['a search', () => host.term.set('news')],
        ['a sort', () => host.sort.set('name-asc')],
        ['the list view', () => page().liveView.set('list')],
    ])('opens the tiles at their top again after %s', (_, change) => {
        const tiles = element('app-grid-list') as HTMLElement;
        const scrollTo = jest.fn();
        tiles.scrollTo = scrollTo;
        page().loadMore();
        fixture.detectChanges();
        expect(scrollTo).not.toHaveBeenCalled();

        change();
        fixture.detectChanges();
        expect(page().items()).toHaveLength(50);
        expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    });

    it('keeps the tiles where they are when the channels are read again', () => {
        const tiles = element('app-grid-list') as HTMLElement;
        const scrollTo = jest.fn();
        tiles.scrollTo = scrollTo;
        page().loadMore();
        fixture.detectChanges();

        host.channels.set(rows(130));
        host.rows.set(host.channels());
        fixture.detectChanges();
        expect(page().items()).toHaveLength(100);
        expect(scrollTo).not.toHaveBeenCalled();
    });

    it('hands back the channel of a tile, for its click and its star', () => {
        grid().itemClicked.emit(page().items()[3]);
        expect(host.played).toEqual([host.rows()[3]]);
        expect(host.played[0]).toBe(host.rows()[3]);

        grid().favoriteToggled.emit(page().items()[4]);
        expect(host.favorited).toEqual([host.rows()[4]]);

        grid().visibleItemsChange.emit(page().items().slice(0, 2));
        expect(host.visible).toEqual([host.rows().slice(0, 2)]);
        grid().tilesPassing()?.(page().items().slice(2, 4));
        expect(host.passed).toEqual([host.rows().slice(2, 4)]);
        // A tile the page no longer draws plays nothing.
        grid().itemClicked.emit({ xtream_id: 'gone' });
        expect(host.played).toHaveLength(1);
    });

    it('lists the channels in rows with the toolbar’s switch', () => {
        expect(grid().listRows()).toBe(false);
        toolbar()?.viewChange.emit('list');
        fixture.detectChanges();
        expect(grid().listRows()).toBe(true);
        expect(localStorage.getItem(LIVE_TILES_VIEW_STORAGE_KEY)).toBe('list');
    });

    it('says the sort chosen in the toolbar', () => {
        toolbar()?.sortModeChange.emit('name-desc');
        fixture.detectChanges();
        expect(host.sort()).toBe('name-desc');
        expect(toolbar()?.sortMode()).toBe('name-desc');
    });

    it('shows the tiles’ skeletons, the header and the notice while the channels arrive', () => {
        host.channels.set([]);
        host.rows.set([]);
        host.loading.set(true);
        fixture.detectChanges();

        expect(toolbar()).toBeUndefined();
        expect(element('app-live-page-header')).not.toBeNull();
        expect(element('[liveTilesNotice]')?.textContent).toBe('120/400');
        expect(element('.grid-skeleton-card')).not.toBeNull();
        // The column stands beside the page from the first render.
        expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
            true
        );
    });

    it('leaves room in the header for the way back that floats over it', () => {
        const head = () => element('.live-page-header') as HTMLElement;
        expect(head().className).not.toMatch(/--(rail-folded|restore)/);

        host.folded.set(true);
        fixture.detectChanges();
        expect(head().classList).toContain(
            'category-content-header--rail-folded'
        );
        // No column: the tiles take the whole page, the toolbar stays.
        expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
            false
        );
        expect(toolbar()).toBeDefined();

        host.folded.set(false);
        fixture.detectChanges();
        expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
            true
        );

        // Every panel hidden: the column goes with them.
        host.hidden.set(true);
        fixture.detectChanges();
        expect(head().classList).toContain('live-page-header--restore');
        expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
            false
        );
        expect(toolbar()).toBeDefined();
    });

    // A list hidden while a channel played keeps its state: on a phone, the
    // categories are a page the shell draws from the showcase
    // (3R-TEL-RETOUR-COUVRE-DIRECT-F5).
    it('keeps the phone’s categories page with every panel hidden, the way back beside the title', () => {
        // jsdom has none: put back by leaving again.
        globalThis.matchMedia = ((media: string) => ({
            matches: media === PHONE_UPRIGHT_MEDIA,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof globalThis.matchMedia;
        try {
            fixture.destroy();
            fixture = TestBed.createComponent(HostComponent);
            host = fixture.componentInstance;
            host.hidden.set(true);
            fixture.detectChanges();

            expect(page().phone()).toBe(true);
            expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
                true
            );
            expect(
                element('app-grid-list > .live-page-header')?.classList
            ).toContain('live-page-header--restore');
        } finally {
            Reflect.deleteProperty(globalThis, 'matchMedia');
        }
    });

    it('takes the whole page without a categories column, and leaves no room for its way back', () => {
        host.columnless.set(true);
        fixture.detectChanges();
        expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
            false
        );
        expect(element('.live-page-header')?.className).not.toMatch(
            /--(rail-folded|restore)/
        );
        expect(toolbar()).toBeDefined();
    });
});

// Its two sheets only include Direct's own (`_live-tiles-page.scss`): the page
// looks as Xtream's does, whatever changes there.
describe('The tiles’ page: its sheets', () => {
    const ROOT = process.cwd();
    const { compile } = createRequire(
        resolve(ROOT, 'node_modules/@angular/build/package.json')
    )('sass') as {
        compile(
            path: string,
            options: { loadPaths: string[]; quietDeps: boolean }
        ): { css: string };
    };
    const rulesOf = (path: string): string[] =>
        (
            compile(resolve(ROOT, path), {
                loadPaths: [resolve(ROOT, 'node_modules')],
                quietDeps: true,
            })
                .css.replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/\s+/g, ' ')
                .match(/[^{}]+\{[^{}]*\}/g) ?? []
        ).map((rule) => rule.trim());
    const HERE = 'libs/portal/shared/ui/src/lib/live-page/live-tiles-page';
    const XTREAM =
        'libs/portal/xtream/feature/src/lib/live-stream-layout/live-stream-layout';

    it.each([
        ['the page', `${HERE}.component.scss`, `${XTREAM}.component.scss`],
        ['the phone', `${HERE}-phone.scss`, `${XTREAM}-phone.scss`],
    ])('draws %s with the rules of Xtream’s Direct', (_, ours, theirs) => {
        const own = rulesOf(ours).filter((rule) => !rule.startsWith(':host'));
        expect(own.length).toBeGreaterThan(5);
        const xtream = rulesOf(theirs);
        expect(own.filter((rule) => !xtream.includes(rule))).toEqual([]);
    });

    // On a narrow window too, where the old Direct's layout does not apply:
    // the handle lay over « Direct » (the web e2e at 390px, 20 Dec 2026).
    it.each([
        'category-content-header--rail-folded',
        'live-page-header--restore',
    ])(
        'starts the title clear of the way back, whatever the width (%s)',
        (state) => {
            const selector = `.category-content-header.live-page-header.${state}`;
            const clear = rulesOf(`${HERE}.component.scss`).filter(
                (rule) =>
                    rule
                        .slice(0, rule.indexOf('{'))
                        .split(',')
                        .some((one) => one.trim() === selector) &&
                    rule.includes('padding-inline-start: 56px')
            );
            expect(clear).toHaveLength(1);
        }
    );

    // The phone's own padding of the header outweighs the page's: it lays the
    // title 16px from the edge, under the handle (3R-TEL-RETOUR-COUVRE-DIRECT-F5).
    it.each([
        'category-content-header--rail-folded',
        'live-page-header--restore',
    ])('starts it clear of the way back on a phone too (%s)', (state) => {
        const header =
            'app-grid-list.live-all-items-grid > .category-content-header.live-page-header';
        const phone = rulesOf(`${HERE}-phone.scss`);
        const at = (selector: string, declaration: string) =>
            phone.findIndex(
                (rule) =>
                    rule
                        .slice(0, rule.indexOf('{'))
                        .split(',')
                        .some((one) => one.trim() === selector) &&
                    rule.includes(declaration)
            );
        const plain = at(header, 'padding: 4px 0 0');
        expect(plain).toBeGreaterThanOrEqual(0);
        expect(
            at(`${header}.${state}`, 'padding-inline-start: 40px')
        ).toBeGreaterThan(plain);
    });

    it('lays the phone’s rules last', () => {
        const source = readFileSync(
            resolve(ROOT, `${HERE}.component.ts`),
            'utf8'
        );
        expect(
            source.indexOf("'./live-tiles-page.component.scss'")
        ).toBeLessThan(source.indexOf("'./live-tiles-page-phone.scss'"));
    });
});
