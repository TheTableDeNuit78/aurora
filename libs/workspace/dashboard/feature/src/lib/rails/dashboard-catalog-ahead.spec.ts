import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationStart,
    Router,
} from '@angular/router';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { announceContentLanguageChange } from '@iptvnator/services';
import { AURORA_ICON_NAMES } from '@iptvnator/ui/icons';
import { Subject } from 'rxjs';
import { CatalogHeroAhead } from '../catalog-hero/catalog-hero-ahead';
import { injectCatalogReadAhead } from './dashboard-catalog-ahead';
import { XTREAM_CATALOG_CHANGED_EVENT } from './dashboard-recently-added-reload';

describe('Films, Séries and Direct read ahead from the home page', () => {
    const scope = globalThis as {
        requestIdleCallback?: (run: () => void) => number;
    };
    const before = scope.requestIdleCallback;
    const ready = signal(false);
    const provider = signal<string | null>('xtreams');
    const playlist = signal<{ _id: string; updateDate?: number } | null>(null);
    const ALL_THREE = [
        ['mine', 'movie'],
        ['mine', 'series'],
        ['mine', 'live'],
    ];
    const CHANGES = [
        [
            'the catalog was updated',
            () => window.dispatchEvent(new Event(XTREAM_CATALOG_CHANGED_EVENT)),
        ],
        ['a title was heard in French', announceContentLanguageChange],
        [
            'an update found nothing new',
            () => playlist.set({ _id: 'mine', updateDate: 2 }),
        ],
    ] as const;
    let idle: (() => void)[];
    let readAhead: jest.Mock;
    let prepare: jest.Mock;
    let navigation: Subject<unknown>;
    let home: EnvironmentInjector;

    /** The page has nothing to do: what waits for it runs. */
    const rest = async (): Promise<void> => {
        TestBed.tick();
        for (let turn = 0; turn < 60; turn++) {
            idle.splice(0).forEach((run) => run());
            await Promise.resolve();
            await Promise.resolve();
        }
    };

    /** A click leaves the home page; the next one is not there yet. */
    const click = (): void => {
        navigation.next(new NavigationStart(1, '/favorites'));
        home.destroy();
    };
    const arrive = (): void =>
        navigation.next(new NavigationEnd(1, '/favorites', '/favorites'));

    beforeEach(() => {
        jest.useFakeTimers();
        idle = [];
        scope.requestIdleCallback = (run) => idle.push(run);
        ready.set(false);
        provider.set('xtreams');
        playlist.set({ _id: 'mine', updateDate: 1 });
        readAhead = jest.fn(async () => undefined);
        prepare = jest.fn(async () => undefined);
        navigation = new Subject();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activeProvider: provider,
                        activePlaylist: playlist,
                    },
                },
                { provide: Router, useValue: { events: navigation } },
                { provide: XTREAM_DATA_SOURCE, useValue: { readAhead } },
                { provide: CatalogHeroAhead, useValue: { prepare } },
            ],
        });
        home = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        runInInjectionContext(home, () => injectCatalogReadAhead(ready));
    });

    afterEach(() => {
        scope.requestIdleCallback = before;
        jest.useRealTimers();
    });

    it('waits for the home page’s rows, then for its rest', async () => {
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
        ready.set(true);
        TestBed.tick();
        expect(readAhead).not.toHaveBeenCalled();
        await rest();
        expect(readAhead.mock.calls).toEqual(ALL_THREE);
    });

    it('waits for the home page’s rows, however long they take', async () => {
        arrive();
        jest.advanceTimersByTime(20_000);
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
    });

    it('reads an account once, and the next one when it changes', async () => {
        ready.set(true);
        await rest();
        playlist.set({ _id: 'mine', updateDate: 1 });
        await rest();
        expect(readAhead).toHaveBeenCalledTimes(3);
        playlist.set({ _id: 'other', updateDate: 1 });
        await rest();
        expect(readAhead.mock.calls.slice(3)).toEqual([
            ['other', 'movie'],
            ['other', 'series'],
            ['other', 'live'],
        ]);
    });

    it.each(CHANGES)('reads all three again once %s', async (_what, change) => {
        ready.set(true);
        await rest();
        readAhead.mockClear();
        change();
        await rest();
        expect(readAhead.mock.calls).toEqual(ALL_THREE);
    });

    it('reads nothing for an account without a saved catalog', async () => {
        provider.set('stalker');
        ready.set(true);
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
    });

    it('reads nothing ahead in the phone app, though its database could (4.73)', async () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        phone.AuroraPhone = { tell: jest.fn() };
        try {
            home.destroy();
            home = createEnvironmentInjector(
                [],
                TestBed.inject(EnvironmentInjector)
            );
            runInInjectionContext(home, () => injectCatalogReadAhead(ready));
            ready.set(true);
            await rest();
            expect(readAhead).not.toHaveBeenCalled();
            expect(prepare).not.toHaveBeenCalled();
        } finally {
            delete phone.AuroraPhone;
        }
    });

    it('stops at the click: the page left asks for no other list', async () => {
        ready.set(true);
        TestBed.tick();
        click();
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
    });

    // 5-FILMS-VITRINE-PRETE-AVANT-LE-CLIC-F8.
    it('then makes Films’ and Séries’ showcases ready, once the three lists are read', async () => {
        const order: string[] = [];
        readAhead.mockImplementation(async (account, type) => {
            order.push(`list ${account} ${type}`);
        });
        prepare.mockImplementation(async (account, type) => {
            order.push(`showcase ${account} ${type}`);
        });
        ready.set(true);
        await rest();
        expect(order).toEqual([
            'list mine movie',
            'list mine series',
            'list mine live',
            'showcase mine vod',
            'showcase mine series',
        ]);
    });

    // 5-FILMS-1ER-CLIC-ICONES-DU-MENU-LUES-UNE-A-UNE-F3.
    it('has read every icon’s drawing before the click: a page opened reads none', async () => {
        const icons = TestBed.inject(MatIconRegistry);
        const reads = jest.spyOn(Element.prototype, 'innerHTML', 'set');
        try {
            ready.set(true);
            await rest();
            expect(reads).toHaveBeenCalledTimes(AURORA_ICON_NAMES.length);
            reads.mockClear();
            AURORA_ICON_NAMES.forEach((name) =>
                icons.getNamedSvgIcon(name).subscribe()
            );
            expect(reads).not.toHaveBeenCalled();
        } finally {
            reads.mockRestore();
        }
    });

    it('reads the icons a few at a time, after the lists: a click stops them, the next page goes on', async () => {
        const icons = TestBed.inject(MatIconRegistry);
        const lookUp = icons.getNamedSvgIcon.bind(icons);
        const asked: string[] = [];
        jest.spyOn(icons, 'getNamedSvgIcon').mockImplementation((name) => {
            if (asked.push(name) === 1) {
                expect(readAhead.mock.calls).toEqual(ALL_THREE);
                click();
            }
            return lookUp(name);
        });
        ready.set(true);
        await rest();
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.length).toBeLessThan(20);
        expect(prepare).not.toHaveBeenCalled();

        arrive();
        jest.advanceTimersByTime(1000);
        await rest();
        expect(asked).toEqual(AURORA_ICON_NAMES);
        expect(prepare).toHaveBeenCalledTimes(2);
    });

    it('stops a showcase at the click, and begins no other', async () => {
        const rested: boolean[] = [];
        prepare.mockImplementation(async (_account, _type, resting) => {
            rested.push(resting());
            click();
            rested.push(resting());
        });
        ready.set(true);
        await rest();
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(rested).toEqual([true, false]);
    });

    it('starts again after a click that led nowhere', async () => {
        ready.set(true);
        TestBed.tick();
        navigation.next(new NavigationStart(1, '/favorites'));
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
        navigation.next(new NavigationCancel(1, '/favorites', ''));
        await rest();
        expect(readAhead.mock.calls).toEqual(ALL_THREE);
    });

    it('leaves a failed read to the click', async () => {
        readAhead.mockRejectedValue(new Error('the database is busy'));
        ready.set(true);
        await rest();
        expect(readAhead).toHaveBeenCalledTimes(1);
    });

    // 5-PAGES-LUES-D-AVANCE-HORS-DE-L-ACCUEIL-F4.
    describe('away from the home page', () => {
        it('goes on with what the click stopped, once the page has settled', async () => {
            readAhead.mockImplementationOnce(async () => click());
            ready.set(true);
            await rest();
            expect(readAhead.mock.calls).toEqual([['mine', 'movie']]);
            arrive();
            jest.advanceTimersByTime(999);
            await rest();
            expect(readAhead).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(1);
            await rest();
            expect(readAhead.mock.calls.slice(1)).toEqual(ALL_THREE);
        });

        it.each(CHANGES)('reads again once %s', async (_what, change) => {
            ready.set(true);
            await rest();
            click();
            arrive();
            jest.advanceTimersByTime(1000);
            await rest();
            readAhead.mockClear();
            change();
            await rest();
            expect(readAhead.mock.calls).toEqual(ALL_THREE);
        });

        it('leaves a film or a channel its first image', async () => {
            const player = document.createElement('video');
            document.body.append(player);
            try {
                click();
                arrive();
                jest.advanceTimersByTime(10_999);
                await rest();
                expect(readAhead).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1);
                await rest();
                expect(readAhead.mock.calls).toEqual(ALL_THREE);
            } finally {
                player.remove();
            }
        });

        it('never waits for the player drawn ahead, which plays nothing', async () => {
            const box = document.createElement('div');
            box.dataset['rehearsal'] = '';
            box.append(document.createElement('video'));
            document.body.append(box);
            try {
                click();
                arrive();
                jest.advanceTimersByTime(1000);
                await rest();
                expect(readAhead.mock.calls).toEqual(ALL_THREE);
            } finally {
                box.remove();
            }
        });
    });
});
