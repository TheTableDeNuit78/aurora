import {
    AfterViewInit,
    Component,
    DestroyRef,
    ElementRef,
    OnDestroy,
    inject,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRouteSnapshot,
    DetachedRouteHandle,
    Route,
    RouteReuseStrategy,
    Router,
    RouterOutlet,
    provideRouter,
} from '@angular/router';
import { SheetUnderBarService as SheetUnderBarFromIndex } from '@iptvnator/portal/shared/util';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util/sheet-under-bar';
import type {
    MiniPlayerClient,
    MiniPlayerService,
} from '@iptvnator/ui/playback';
import {
    MiniPlayerRouteReuseStrategy,
    onlyCategoryChanged,
    routePath,
    urlPath,
} from './mini-player-route-reuse';

class SheetType {}
const sheetConfig: Route = { path: 'vod/:vodId', component: SheetType };
const parentConfig: Route = { path: 'xtreams/:id', children: [sheetConfig] };

/** root → `/xtreams/1` → `/xtreams/1/vod/5`, as the router builds them. */
function snapshots(
    sheetPath = 'vod/5',
    params: Record<string, string> = {}
): {
    parent: ActivatedRouteSnapshot;
    fiche: ActivatedRouteSnapshot;
} {
    const steps: [string, Route | null][] = [
        ['', null],
        ['xtreams/1', parentConfig],
        [sheetPath, sheetConfig],
    ];
    const nodes = steps.map(([path, config]) => ({
        url: path
            .split('/')
            .filter(Boolean)
            .map((segment) => ({ path: segment })),
        routeConfig: config,
        component: config?.component ?? null,
        params: config === sheetConfig ? params : {},
        data: {},
        children: [] as unknown[],
        pathFromRoot: [] as unknown[],
    }));
    nodes.forEach((node, index) => {
        node.pathFromRoot = nodes.slice(0, index + 1);
        if (index > 0) {
            nodes[index - 1].children = [node];
        }
    });
    return {
        parent: nodes[1] as unknown as ActivatedRouteSnapshot,
        fiche: nodes[2] as unknown as ActivatedRouteSnapshot,
    };
}

function fakeHandle(): {
    handle: DetachedRouteHandle;
    destroy: jest.Mock;
    detectChanges: jest.Mock;
} {
    const destroy = jest.fn();
    const detectChanges = jest.fn();
    const handle = {
        componentRef: { destroy, changeDetectorRef: { detectChanges } },
        route: { value: {} },
        contexts: new Map(),
    } as unknown as DetachedRouteHandle;
    return { handle, destroy, detectChanges };
}

/** jsdom's media never loads: a picture to show, by hand (4b-1). */
function withPicture(video: HTMLVideoElement | null): void {
    if (video) {
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            value: 2,
        });
    }
}

function fakePlayer(desktop = false): MiniPlayerClient & { close: jest.Mock } {
    const element = document.createElement('app-portal-inline-player');
    withPicture(element.appendChild(document.createElement('video')));
    return {
        element,
        desktop: () => desktop,
        close: jest.fn(),
        seekBy: jest.fn(),
        togglePlay: jest.fn(),
    };
}

/** The app loads the player's library lazily (`main.ts`): so does this spec. */
let MiniPlayer: typeof MiniPlayerService;
beforeAll(async () => {
    ({ MiniPlayerService: MiniPlayer } =
        await import('@iptvnator/ui/playback'));
});

describe('MiniPlayerRouteReuseStrategy (T-TEL-MINI-LECTEUR)', () => {
    let strategy: MiniPlayerRouteReuseStrategy;
    let mini: MiniPlayerService;
    let sheet: HTMLElement;
    let player: ReturnType<typeof fakePlayer>;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                MiniPlayerRouteReuseStrategy,
                {
                    provide: RouteReuseStrategy,
                    useExisting: MiniPlayerRouteReuseStrategy,
                },
            ],
        });
        jest.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(
            '/xtreams/1/vod/5?tab=infos'
        );
        strategy = TestBed.inject(MiniPlayerRouteReuseStrategy);
        mini = TestBed.inject(MiniPlayer);
        sheet = document.body.appendChild(document.createElement('div'));
        player = fakePlayer();
        sheet.appendChild(player.element);
    });

    afterEach(() => {
        sheet.remove();
        TestBed.resetTestingModule();
    });

    it('does exactly what Angular does while no player is small', () => {
        const { parent, fiche } = snapshots();
        const other = snapshots('vod/9').fiche;
        expect(strategy.shouldDetach(fiche)).toBe(false);
        expect(strategy.shouldAttach(fiche)).toBe(false);
        expect(strategy.retrieve(fiche)).toBeNull();
        // Angular's rule: the same route config, the same component.
        expect(strategy.shouldReuseRoute(other, fiche)).toBe(true);
        expect(strategy.shouldReuseRoute(fiche, parent)).toBe(false);

        // Full screen is not small: nothing kept aside either (the PC never
        // gets past this: its player never opens the mini).
        mini.open(player);
        expect(mini.state()).toBe('full');
        expect(strategy.shouldDetach(fiche)).toBe(false);
    });

    it('keeps the router’s own way until the mini-player connects itself (its library loads lazily)', () => {
        const { fiche } = snapshots();
        const lone = TestBed.runInInjectionContext(
            () => new MiniPlayerRouteReuseStrategy()
        );
        mini.open(player);
        expect(mini.shrink()).toBe(true);
        expect(lone.shouldDetach(fiche)).toBe(false);
        expect(lone.retrieve(fiche)).toBeNull();
        lone.connectMiniPlayer(mini);
        expect(lone.shouldDetach(fiche)).toBe(true);
        // The app's own strategy: connected by the service itself.
        expect(strategy.shouldDetach(fiche)).toBe(true);
    });

    it('keeps aside the sheet of the small player, that leaf alone, its player in .mini-parking', () => {
        const { parent, fiche } = snapshots();
        mini.open(player);
        expect(mini.shrink()).toBe(true);
        expect(mini.url()).toBe('/xtreams/1/vod/5?tab=infos');

        expect(strategy.shouldDetach(fiche)).toBe(true);
        expect(strategy.shouldDetach(parent)).toBe(false);
        expect(strategy.shouldDetach(snapshots('vod/9').fiche)).toBe(false);
        // Another sheet of the same kind never takes this one's instance.
        expect(strategy.shouldReuseRoute(snapshots('vod/9').fiche, fiche)).toBe(
            false
        );

        // The player back at home (the sheet still shown), then the outlet
        // takes the sheet out of the page and hands it over.
        expect(mini.unpark(false)).toBe(true);
        expect(player.element.parentElement).toBe(sheet);
        sheet.remove();
        const recheck = jest.spyOn(
            TestBed.inject(SheetUnderBarService),
            'recheck'
        );
        const { handle, destroy } = fakeHandle();
        strategy.store(fiche, handle);

        expect(
            document.querySelector('.mini-parking app-portal-inline-player')
        ).not.toBeNull();
        expect(player.element.isConnected).toBe(true);
        expect(recheck).toHaveBeenCalled();
        expect(strategy.retrieveStoredRouteHandles()).toEqual([handle]);

        // Coming back to the same address: the very same sheet.
        expect(strategy.shouldAttach(fiche)).toBe(true);
        expect(strategy.shouldAttach(parent)).toBe(false);
        expect(strategy.retrieve(fiche)).toBe(handle);
        expect(strategy.retrieve(snapshots('vod/9').fiche)).toBeNull();
        expect(strategy.shouldReuseRoute(fiche, snapshots('vod/9').fiche)).toBe(
            false
        );
        expect(destroy).not.toHaveBeenCalled();
    });

    it('destroys the sheet aside once on the ✕, and no <video> is left in the page', async () => {
        const { fiche } = snapshots();
        mini.open(player);
        mini.shrink();
        sheet.remove();
        const { handle, destroy } = fakeHandle();
        strategy.store(fiche, handle);

        mini.close();
        await Promise.resolve();
        mini.close();
        await Promise.resolve();

        expect(destroy).toHaveBeenCalledTimes(1);
        // The sheet's own close is not asked: its destruction closes it.
        expect(player.close).not.toHaveBeenCalled();
        expect(mini.state()).toBe('off');
        expect(document.querySelector('video')).toBeNull();
        expect(strategy.shouldAttach(fiche)).toBe(false);
        expect(strategy.retrieveStoredRouteHandles()).toEqual([]);
    });

    it('lets the router take the sheet back (store null) and forgets it', () => {
        const { fiche } = snapshots();
        mini.open(player);
        mini.shrink();
        const { handle, destroy } = fakeHandle();
        strategy.store(fiche, handle);
        expect(strategy.retrieve(fiche)).toBe(handle);
        strategy.store(fiche, null);

        expect(strategy.shouldAttach(fiche)).toBe(false);
        mini.close();
        expect(destroy).not.toHaveBeenCalled();
        expect(player.close).toHaveBeenCalledTimes(1);
    });

    it('reads the same address from a snapshot and from Router.url', () => {
        expect(routePath(snapshots().fiche)).toBe('/xtreams/1/vod/5');
        expect(urlPath('/xtreams/1/vod/5?tab=infos#top')).toBe(
            '/xtreams/1/vod/5'
        );
        expect(urlPath('/xtreams/1;a=b/vod/L%C3%A9on')).toBe(
            '/xtreams/1/vod/Léon'
        );
        expect(urlPath('/')).toBe('/');
    });

    it('rechecks the very service the sheets mark (its own entry is the index’s class)', () => {
        expect(SheetUnderBarService).toBe(SheetUnderBarFromIndex);
    });

    it('makes a PC player small as the router tears its page down, that leaf alone (4b-1)', () => {
        const { parent, fiche } = snapshots();
        const pc = fakePlayer(true);
        sheet.appendChild(pc.element);
        mini.open(pc);
        expect(mini.state()).toBe('full');
        expect(mini.page).toBe('/xtreams/1/vod/5?tab=infos');

        // The parent, or another page, torn down: the player stays in its page.
        expect(strategy.shouldDetach(parent)).toBe(false);
        expect(strategy.shouldDetach(snapshots('vod/9').fiche)).toBe(false);
        expect(mini.state()).toBe('full');
        expect(pc.element.parentElement).toBe(sheet);

        // Its own page: the mini, which comes back to that very address.
        expect(strategy.shouldDetach(fiche)).toBe(true);
        expect(mini.state()).toBe('mini');
        expect(mini.url()).toBe('/xtreams/1/vod/5?tab=infos');
        expect(mini.page).toBeNull();
        expect(
            document.querySelector('.mini-parking app-portal-inline-player')
        ).toBe(pc.element);
        expect(pc.close).not.toHaveBeenCalled();
    });

    it('never lends a PC page to another title, but keeps it when only the list’s category changes (4b-1)', () => {
        const film5 = snapshots('vod/5', { vodId: '5' }).fiche;
        const film9 = snapshots('vod/9', { vodId: '9' }).fiche;
        const pc = fakePlayer(true);
        sheet.appendChild(pc.element);
        mini.open(pc);
        // Film 5 → film 9: a new page; film 5's goes on, small.
        expect(strategy.shouldReuseRoute(film9, film5)).toBe(false);
        mini.close();

        // Direct keeps one page for all its categories (`live/:categoryId`).
        jest.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(
            '/xtreams/1/live/3'
        );
        mini.open(fakePlayer(true));
        expect(mini.page).toBe('/xtreams/1/live/3');
        const live3 = snapshots('live/3', { categoryId: '3' }).fiche;
        const live7 = snapshots('live/7', { categoryId: '7' }).fiche;
        expect(strategy.shouldReuseRoute(live7, live3)).toBe(true);
        expect(mini.state()).toBe('full');
    });

    it('reads a list’s category alone as the same page, never another title (4b-1)', () => {
        const at = (params: Record<string, string>) =>
            snapshots('vod/1', params).fiche;
        expect(
            onlyCategoryChanged(
                at({ categoryId: '3' }),
                at({ categoryId: '7' })
            )
        ).toBe(true);
        expect(
            onlyCategoryChanged(
                at({ categoryId: '3', vodId: '5' }),
                at({ categoryId: '7', vodId: '5' })
            )
        ).toBe(true);
        expect(onlyCategoryChanged(at({}), at({}))).toBe(true);
        expect(
            onlyCategoryChanged(at({ vodId: '5' }), at({ vodId: '9' }))
        ).toBe(false);
        expect(
            onlyCategoryChanged(
                at({ categoryId: '3' }),
                at({ categoryId: '3', serialId: '2' })
            )
        ).toBe(false);
    });
});

// The whole road with the real router: a sheet, its player, the catalog.
let sheetsMade = 0;
let sheetsDestroyed = 0;
let sheetAllowed = true;
let sheetPlays = true;
let playerOnPc = false;
let lastSheet: SheetStubComponent | null = null;
const noteSheet = (sheet: SheetStubComponent) => {
    lastSheet = sheet;
};

@Component({
    selector: 'app-portal-inline-player',
    template: '<video></video>',
})
class PlayerStubComponent implements MiniPlayerClient, AfterViewInit {
    readonly element: HTMLElement = inject(ElementRef).nativeElement;
    readonly desktop = () => playerOnPc;
    readonly close = jest.fn();
    readonly seekBy = jest.fn();
    readonly togglePlay = jest.fn();

    constructor() {
        const mini = inject(MiniPlayer);
        mini.open(this);
        inject(DestroyRef).onDestroy(() => mini.release(this));
    }

    ngAfterViewInit(): void {
        withPicture(this.element.querySelector('video'));
    }
}

@Component({
    selector: 'app-sheet-stub',
    imports: [PlayerStubComponent],
    template:
        '<p class="label">{{ label() }}</p><div class="hero">@if (playing()) {<app-portal-inline-player />}</div>',
})
class SheetStubComponent implements OnDestroy {
    readonly label = signal('fiche');
    readonly playing = signal(sheetPlays);
    readonly host: HTMLElement = inject(ElementRef).nativeElement;

    constructor() {
        sheetsMade += 1;
        noteSheet(this);
    }

    ngOnDestroy(): void {
        sheetsDestroyed += 1;
    }
}

@Component({ selector: 'app-catalog-stub', template: '<p>catalogue</p>' })
class CatalogStubComponent {}

/** What the list's pages did, in order. */
let listSays: string[] = [];
const favorite = signal('sans étoile');

@Component({ selector: 'app-list-stub', template: '<p>{{ favorite() }}</p>' })
class ListStubComponent implements OnDestroy {
    readonly favorite = favorite;
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;

    constructor() {
        listSays.push('made');
    }

    routeAside(): void {
        listSays.push('aside');
    }

    routeBack(): void {
        listSays.push(this.host.isConnected ? 'back too late' : 'back');
    }

    ngOnDestroy(): void {
        listSays.push('gone');
    }
}

@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class ShellStubComponent {}

describe('MiniPlayerRouteReuseStrategy with the router (T-TEL-MINI-LECTEUR)', () => {
    beforeEach(() => {
        sheetsMade = 0;
        sheetsDestroyed = 0;
        sheetAllowed = true;
        sheetPlays = true;
        playerOnPc = false;
        lastSheet = null;
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {
                        path: 'xtreams/:id',
                        children: [
                            {
                                path: 'vod/:vodId',
                                component: SheetStubComponent,
                                canActivate: [() => sheetAllowed],
                            },
                            {
                                path: 'catalog',
                                component: CatalogStubComponent,
                            },
                            {
                                path: 'series',
                                children: [
                                    {
                                        path: ':categoryId',
                                        data: { keptUnderSheet: true },
                                        component: ListStubComponent,
                                    },
                                    {
                                        path: ':categoryId/:serialId',
                                        component: CatalogStubComponent,
                                    },
                                ],
                            },
                        ],
                    },
                ]),
                {
                    provide: RouteReuseStrategy,
                    useClass: MiniPlayerRouteReuseStrategy,
                },
            ],
        });
    });

    afterEach(() => TestBed.resetTestingModule());

    async function settle(): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        await Promise.resolve();
    }

    it('keeps the same sheet and the same <video> through leaving, coming back, and the ✕', async () => {
        const fixture = TestBed.createComponent(ShellStubComponent);
        const router = TestBed.inject(Router);
        const mini = TestBed.inject(MiniPlayer);
        const page: HTMLElement = fixture.nativeElement;
        document.body.appendChild(page);
        await router.navigateByUrl('/xtreams/1/vod/5');
        await settle();
        const video = page.querySelector('app-sheet-stub video');
        expect(video).not.toBeNull();
        expect(mini.state()).toBe('full');

        // ‹ then a 2nd back: the sheet leaves, the film goes on, small.
        expect(mini.shrink()).toBe(true);
        await router.navigateByUrl('/xtreams/1/catalog');
        await settle();
        expect(page.querySelector('app-sheet-stub')).toBeNull();
        expect(page.querySelector('app-catalog-stub')).not.toBeNull();
        expect(
            document.querySelector(
                '.mini-parking app-portal-inline-player video'
            )
        ).toBe(video);
        expect(sheetsDestroyed).toBe(0);

        // Aside, the sheet stays alive: what changes in it is drawn.
        lastSheet?.label.set('toujours là');
        await settle();
        expect(lastSheet?.host.querySelector('.label')?.textContent).toContain(
            'toujours là'
        );

        // A refused way back: the sheet stays aside, alive, nothing lost.
        sheetAllowed = false;
        mini.expand();
        await settle();
        expect(page.querySelector('app-sheet-stub')).toBeNull();
        expect(sheetsDestroyed).toBe(0);
        lastSheet?.label.set('encore là');
        await settle();
        expect(lastSheet?.host.querySelector('.label')?.textContent).toContain(
            'encore là'
        );

        // « Remettre en grand »: back on the very same sheet, its player home.
        sheetAllowed = true;
        await router.navigateByUrl('/xtreams/1/vod/5');
        await settle();
        expect(sheetsMade).toBe(1);
        expect(page.querySelector('app-sheet-stub .hero video')).toBe(video);
        expect(document.querySelector('.mini-parking video')).toBeNull();
        expect(mini.state()).toBe('full');

        // Small again, left again, then the ✕: destroyed once, no <video>.
        expect(mini.shrink()).toBe(true);
        await router.navigateByUrl('/xtreams/1/catalog');
        await settle();
        mini.close();
        await settle();
        expect(sheetsDestroyed).toBe(1);
        expect(document.querySelector('video')).toBeNull();
        expect(mini.state()).toBe('off');
        page.remove();
    });

    describe('the list a sheet opens from (5-FICHE-QUITTEE-PAGE-GARDEE-F6)', () => {
        let page: HTMLElement;
        let idle: (() => void)[];

        beforeEach(() => {
            listSays = [];
            favorite.set('sans étoile');
            idle = [];
            Object.assign(window, {
                electron: {},
                requestIdleCallback: (run: () => void) => idle.push(run),
            });
            page = TestBed.createComponent(ShellStubComponent).nativeElement;
            document.body.appendChild(page);
        });

        afterEach(() => {
            page.remove();
            Reflect.deleteProperty(window, 'electron');
            Reflect.deleteProperty(window, 'requestIdleCallback');
        });

        const list = () => page.querySelector('app-list-stub');
        async function open(address: string): Promise<void> {
            await TestBed.inject(Router).navigateByUrl(`/xtreams/1/${address}`);
            await settle();
        }

        it('comes back the very same, told before it is in the page, past a sheet opened from a sheet, with what changed meanwhile', async () => {
            await open('series/7');
            const left = list();
            await open('series/7/70');
            expect(list()).toBeNull();
            expect(listSays).toEqual(['made', 'aside']);

            favorite.set('étoile');
            await open('series/9/71');
            await open('series/7');
            expect(list()).toBe(left);
            expect(list()?.textContent).toBe('étoile');
            expect(listSays).toEqual(['made', 'aside', 'back']);
            expect(idle).toEqual([]);

            // As many times as asked.
            await open('series/7/70');
            await open('series/7');
            expect(list()).toBe(left);
            expect(listSays.slice(3)).toEqual(['aside', 'back']);
        });

        it.each([
            ['catalog', ['gone']],
            // The list of the category 8 was kept in its turn, then left.
            ['series/8', ['gone', 'gone']],
        ])(
            'goes once, the page that came drawn, when the reader leaves for %s',
            async (elsewhere, gone) => {
                await open('series/7');
                const left = list();
                await open('series/7/70');
                listSays = [];
                await open(elsewhere);
                expect(listSays).not.toContain('gone');

                // Its address again before it went: never that one.
                await open('series/7/70');
                await open('series/7');
                expect(list()).not.toBe(left);

                listSays = [];
                idle.forEach((run) => run());
                expect(listSays).toEqual(gone);
            }
        );

        it('is built anew off the PC, as before', async () => {
            Reflect.deleteProperty(window, 'electron');
            await open('series/7');
            await open('series/7/70');
            expect(listSays).toEqual(['made', 'gone']);
        });
    });

    it('opens another sheet under the small player without touching it, and its « Lire » replaces it', async () => {
        const fixture = TestBed.createComponent(ShellStubComponent);
        const router = TestBed.inject(Router);
        const mini = TestBed.inject(MiniPlayer);
        const page: HTMLElement = fixture.nativeElement;
        document.body.appendChild(page);
        await router.navigateByUrl('/xtreams/1/vod/5');
        await settle();
        const video = page.querySelector('video');
        mini.shrink();
        const first = lastSheet;

        // Straight from the small player's sheet to another one, not played.
        sheetPlays = false;
        await router.navigateByUrl('/xtreams/1/vod/9');
        await settle();
        expect(sheetsMade).toBe(2);
        expect(lastSheet).not.toBe(first);
        expect(sheetsDestroyed).toBe(0);
        expect(mini.state()).toBe('mini');
        expect(document.querySelector('.mini-parking video')).toBe(video);

        // « Lire » there: its player replaces the mini, the first sheet goes.
        lastSheet?.playing.set(true);
        await settle();
        expect(sheetsDestroyed).toBe(1);
        expect(mini.state()).toBe('full');
        expect(document.querySelectorAll('video')).toHaveLength(1);
        expect(document.querySelector('video')).not.toBe(video);
        page.remove();
    });

    it('on a PC, leaving the playing page makes it the mini, coming back takes it in, another film leaves it small (4b-1)', async () => {
        playerOnPc = true;
        const fixture = TestBed.createComponent(ShellStubComponent);
        const router = TestBed.inject(Router);
        const mini = TestBed.inject(MiniPlayer);
        const page: HTMLElement = fixture.nativeElement;
        document.body.appendChild(page);
        const entries = window.history.length;
        await router.navigateByUrl('/xtreams/1/vod/5');
        await settle();
        const video = page.querySelector('app-sheet-stub video');
        expect(video).not.toBeNull();
        expect(mini.state()).toBe('full');
        expect(mini.page).toBe('/xtreams/1/vod/5');

        // No ‹ of ours first: the router leaves, the film goes on, small.
        await router.navigateByUrl('/xtreams/1/catalog');
        await settle();
        expect(page.querySelector('app-sheet-stub')).toBeNull();
        expect(mini.state()).toBe('mini');
        expect(mini.url()).toBe('/xtreams/1/vod/5');
        expect(
            document.querySelector(
                '.mini-parking app-portal-inline-player video'
            )
        ).toBe(video);
        expect(sheetsDestroyed).toBe(0);

        // Back on its page by any way: the same page, its player in it.
        await router.navigateByUrl('/xtreams/1/vod/5');
        await settle();
        expect(sheetsMade).toBe(1);
        expect(page.querySelector('app-sheet-stub .hero video')).toBe(video);
        expect(mini.state()).toBe('full');
        expect(mini.page).toBe('/xtreams/1/vod/5');

        // Film 5 → film 9 (not played): a new page; film 5 goes on, small.
        sheetPlays = false;
        await router.navigateByUrl('/xtreams/1/vod/9');
        await settle();
        expect(sheetsMade).toBe(2);
        expect(sheetsDestroyed).toBe(0);
        expect(mini.state()).toBe('mini');
        expect(document.querySelector('.mini-parking video')).toBe(video);

        // The ✕: film 5's page goes once, no <video>, no history entry left.
        mini.close();
        await settle();
        expect(sheetsDestroyed).toBe(1);
        expect(document.querySelector('video')).toBeNull();
        expect(window.history.length).toBe(entries);
        page.remove();
    });
});
