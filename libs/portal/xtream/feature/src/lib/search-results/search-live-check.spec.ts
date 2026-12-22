import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    LiveChannelChecker,
    mutedTitlesStorageKey,
} from '@iptvnator/portal/xtream/muted-titles';
import type { SearchCard } from './search-card';
import { injectSearchLiveCheck, searchChannelIds } from './search-live-check';

const ACCOUNT = {
    id: 'p1',
    serverUrl: 'http://provider.test',
    username: 'hugo',
    password: 'secret',
};

const channel = (xtream_id: number): SearchCard =>
    ({
        id: xtream_id,
        xtream_id,
        title: `FR - Chaîne ${xtream_id}`,
        type: 'live',
    }) as unknown as SearchCard;
const film = (xtream_id: number): SearchCard =>
    ({
        id: xtream_id,
        xtream_id,
        title: `Film ${xtream_id}`,
        type: 'movie',
    }) as unknown as SearchCard;
const favorite = (id: string): SearchCard => ({
    id,
    playlist_id: 'p1',
    playlist_name: 'Compte',
    title: 'Favori',
    type: 'live',
    open: () => undefined,
});

// C239 g (Hugo, 30 Nov 2026 at 19:32: « quand on recherche une chaine il
// vérifie eux en premier et si on fait direct une autre recherche î arrête
// et fait la nouvelle »): the loupe's page tells the app's one checker the
// channels it draws, a new search cuts what is being asked, and its channel
// cards wear Direct's ⚠ or hourglass.
describe('injectSearchLiveCheck (C239 g)', () => {
    let cards: ReturnType<typeof signal<readonly SearchCard[]>>;
    let term: ReturnType<typeof signal<string>>;
    let playlist: ReturnType<typeof signal<typeof ACCOUNT | null>>;
    let version: ReturnType<typeof signal<number>>;
    let asked: Set<number>;
    let checker: {
        usePlayback: jest.Mock;
        show: jest.Mock;
        hide: jest.Mock;
        searched: jest.Mock;
        version: () => number;
        unchecked: jest.Mock;
    };

    const start = () => {
        const check = TestBed.runInInjectionContext(() =>
            injectSearchLiveCheck(cards, term)
        );
        TestBed.tick();
        return check;
    };

    beforeEach(() => {
        localStorage.clear();
        cards = signal<readonly SearchCard[]>([]);
        term = signal('');
        playlist = signal<typeof ACCOUNT | null>(ACCOUNT);
        version = signal(0);
        asked = new Set<number>();
        checker = {
            usePlayback: jest.fn(),
            show: jest.fn(),
            hide: jest.fn(),
            searched: jest.fn(),
            version: () => version(),
            unchecked: jest.fn((_: string, id: number) => !asked.has(id)),
        };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: playlist },
                },
                { provide: LiveChannelChecker, useValue: checker },
            ],
        });
    });

    afterEach(() => localStorage.clear());

    it('keeps only the catalog’s channels, in order', () => {
        expect(
            searchChannelIds([
                channel(7),
                film(8),
                favorite('fav-1'),
                channel(3),
                channel(0),
            ])
        ).toEqual([7, 3]);
    });

    it('shows the channels drawn to the checker, and nothing once none is', () => {
        start();
        expect(checker.show).not.toHaveBeenCalled();

        cards.set([channel(7), film(8), channel(3)]);
        TestBed.tick();
        expect(checker.show).toHaveBeenLastCalledWith(
            expect.stringMatching(/^search-/),
            ACCOUNT,
            { visible: [7, 3] }
        );

        // The window grows as he scrolls: the new channels join.
        cards.set([channel(7), film(8), channel(3), channel(9)]);
        TestBed.tick();
        expect(checker.show).toHaveBeenLastCalledWith(
            expect.any(String),
            ACCOUNT,
            { visible: [7, 3, 9] }
        );

        // Films only: the page asks nothing.
        cards.set([film(8)]);
        TestBed.tick();
        expect(checker.hide).toHaveBeenCalledTimes(2);
    });

    it('asks nothing for an account that is not Xtream', () => {
        playlist.set(null);
        start();
        cards.set([channel(7)]);
        TestBed.tick();
        expect(checker.show).not.toHaveBeenCalled();
    });

    it('a new search cuts what is asked and asks its results at once', () => {
        start();
        term.set('tf1');
        TestBed.tick();
        cards.set([channel(1), channel(2)]);
        TestBed.tick();
        expect(checker.searched).toHaveBeenCalledTimes(1);
        expect(checker.searched).toHaveBeenLastCalledWith(
            checker.show.mock.calls[0][0],
            [1, 2]
        );

        // The window grows: no new search, nothing cut.
        cards.set([channel(1), channel(2), channel(3)]);
        TestBed.tick();
        expect(checker.searched).toHaveBeenCalledTimes(1);

        // Another search: its results are asked first.
        term.set('france 2');
        TestBed.tick();
        cards.set([channel(5)]);
        TestBed.tick();
        expect(checker.searched).toHaveBeenCalledTimes(2);
        expect(checker.searched).toHaveBeenLastCalledWith(
            expect.any(String),
            [5]
        );
    });

    it('wears the ⚠ of a muted channel, the hourglass of one not checked, nothing else', () => {
        localStorage.setItem(
            mutedTitlesStorageKey('p1', 'live'),
            JSON.stringify([2])
        );
        asked.add(3);
        const check = start();
        cards.set([channel(1), channel(2), channel(3), film(4)]);
        TestBed.tick();

        expect(
            [channel(1), channel(2), channel(3), film(4), favorite('f')].map(
                (card) => check.mark(card)
            )
        ).toEqual(['unchecked', 'muted', null, null, null]);

        // A verdict kept: the checker's version moves, the marks follow.
        asked.add(1);
        version.update((count) => count + 1);
        expect(check.mark(channel(1))).toBeNull();
    });

    it('leaves the checker when the page goes', () => {
        start();
        cards.set([channel(7)]);
        TestBed.tick();
        checker.hide.mockClear();
        TestBed.resetTestingModule();
        expect(checker.hide).toHaveBeenCalledWith(
            checker.show.mock.calls[0][0]
        );
    });
});
