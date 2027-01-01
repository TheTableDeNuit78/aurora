import { Provider } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import { TmdbCardPostersService } from '@iptvnator/services';
import {
    PlaybackPositionData,
    setCardTitleTranslator,
} from '@iptvnator/shared/interfaces';
import {
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { SheetPrefetchWait } from '@iptvnator/ui/components';
import { ContentCardCategoryNames } from '../content-card/content-card-category-names';
import {
    historyEmptyView,
    UnifiedHistoryDaysComponent,
} from './unified-history-days.component';
import {
    historyRemainingLabel,
    historyRowState,
    indexHistoryPositions,
} from './unified-history-resume';

const historyRowProgress = (...args: Parameters<typeof historyRowState>) =>
    historyRowState(...args)?.percent ?? null;

function row(
    name: string,
    contentType: UnifiedCollectionItem['contentType'],
    viewedAt: Date,
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    return {
        uid: `xtream::p1::${contentType}-${name}`,
        name,
        contentType,
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte',
        viewedAt: viewedAt.toISOString(),
        ...extra,
    };
}

const PAST = new Date(2026, 10, 17, 20, 15);

/**
 * Today is a day of November 2026: from 1 January 2027, the rows rightly say
 * their year. The date alone is held, the real timers run.
 */
const TODAY = new Date(2026, 10, 25, 12);

beforeEach(() => {
    jest.useFakeTimers({
        now: TODAY,
        doNotFake: [
            'hrtime',
            'nextTick',
            'performance',
            'queueMicrotask',
            'requestAnimationFrame',
            'cancelAnimationFrame',
            'requestIdleCallback',
            'cancelIdleCallback',
            'setImmediate',
            'clearImmediate',
            'setInterval',
            'clearInterval',
            'setTimeout',
            'clearTimeout',
        ],
    });
});

afterEach(() => {
    jest.useRealTimers();
});

/** A provider's raw name, and the one TMDB gives it in French. */
const MASKED = 'FR - The Masked Scammer (2022)';
const FRENCH_NAMES = new Map([[MASKED, 'Le Masque']]);

/** Each title's language tag (`null`: none), and its name without it. */
function namesAndLanguages(
    host: HTMLElement,
    selector: string
): [string | null, string][] {
    return [...host.querySelectorAll(selector)].map((title) => {
        const tag = title.querySelector('.hist-lang')?.textContent ?? null;
        const words = title.textContent ?? '';
        return [tag, words.slice(tag?.length ?? 0)];
    });
}

const router = { navigate: jest.fn().mockResolvedValue(true) };

/**
 * The words as their keys; a key's parameters after « | », as the page
 * passes them (« NOT_IN_MOVIES|tf1 », « REMAINING_MINUTES|35 »).
 */
function translated(
    value: string | null | undefined,
    params?: Record<string, unknown>
): string {
    const shown = Object.values(params ?? {}).filter(
        (param) => param !== '' && param != null
    );
    return shown.length > 0 ? `${value}|${shown.join(',')}` : (value ?? '');
}

function configureBed(providers: Provider[] = []): Promise<unknown> {
    router.navigate.mockClear();
    return TestBed.configureTestingModule({
        imports: [UnifiedHistoryDaysComponent],
        providers: [
            { provide: Router, useValue: router },
            {
                provide: TranslateService,
                useValue: {
                    onLangChange: of(),
                    onDefaultLangChange: EMPTY,
                    onTranslationChange: EMPTY,
                    currentLang: 'fr',
                    defaultLang: 'en',
                },
            },
            ...providers,
        ],
    })
        .overrideComponent(UnifiedHistoryDaysComponent, {
            remove: { imports: [TranslatePipe] },
            add: { imports: [MockPipe(TranslatePipe, translated)] },
        })
        .compileComponents();
}

describe('UnifiedHistoryDaysComponent', () => {
    let fixture: ComponentFixture<UnifiedHistoryDaysComponent>;

    beforeEach(() => configureBed());

    function render(inputs: Record<string, unknown>): HTMLElement {
        fixture = TestBed.createComponent(UnifiedHistoryDaysComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function texts(host: HTMLElement, selector: string): string[] {
        return [...host.querySelectorAll(selector)].map(
            (node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        );
    }

    // Named as its card: C144 A, Hugo, 25 Nov 2026 at 16:01: « tout les trucs
    // dans RÉCEMMENT AJOUTER [FR] vont avec les titres francais ».
    it('draws the rows day by day, each named as its card, with when it was opened', () => {
        const now = new Date();
        setCardTitleTranslator((raw) => FRENCH_NAMES.get(raw));
        jest.spyOn(
            TestBed.inject(ContentCardCategoryNames),
            'name'
        ).mockImplementation((account, kind, category) =>
            account === 'p1' && kind === 'series' && category === 9
                ? 'FR - Séries policières'
                : null
        );
        try {
            const host = render({
                items: [
                    row(MASKED, 'movie', now),
                    row('Dark', 'series', now, { categoryId: 9 }),
                    row('FR - TF1 FHD ◉', 'live', PAST),
                ],
            });

            expect(texts(host, '.hist-day__title')).toEqual([
                'WORKSPACE.HISTORY.TODAY',
                'mardi 17 novembre',
            ]);
            expect(namesAndLanguages(host, '.hist-title')).toEqual([
                ['FR', 'Le Masque (2022)'],
                ['FR', 'Dark'],
                [null, 'FR - TF1 FHD'],
            ]);
            expect(texts(host, '.hist-poster')[0]).toBe('LM');
            expect(texts(host, '.hist-time')[2]).toBe('17 nov., 20:15');
            expect(
                host.querySelector('.hist-remove')?.getAttribute('aria-label')
            ).toBe(
                'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY — Le Masque (2022)'
            );
        } finally {
            setCardTitleTranslator(null);
        }
    });

    it('opens a film or a series, plays a channel, and removes a row', () => {
        const alien = row('Alien', 'movie', PAST);
        const tf1 = row('TF1', 'live', PAST);
        const host = render({ items: [alien, tf1] });
        const opened = jest.fn();
        const played = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);
        fixture.componentInstance.channelOpened.subscribe(played);
        fixture.componentInstance.removed.subscribe(removed);

        const mains = host.querySelectorAll<HTMLButtonElement>('.hist-main');
        mains[0].click();
        mains[1].click();
        host.querySelectorAll<HTMLButtonElement>('.hist-remove')[1].click();

        expect(opened).toHaveBeenCalledWith(alien);
        expect(played).toHaveBeenCalledWith(tf1);
        expect(removed).toHaveBeenCalledWith(tf1);
        expect(
            host.querySelectorAll('.hist-remove')[0].getAttribute('aria-label')
        ).toBe('WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY — Alien');
    });

    it('greys a title the account no longer has, its state in the grey line', () => {
        const gone = row('Gone', 'movie', PAST, { catalogStatus: 'missing' });
        const off = row('Off', 'movie', PAST, { catalogDisabled: true });
        const host = render({ items: [gone, off] });
        const opened = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);

        const mains = host.querySelectorAll<HTMLButtonElement>('.hist-main');
        mains[0].click();

        expect(mains[0].disabled).toBe(true);
        expect(opened).not.toHaveBeenCalled();
        expect(texts(host, '.hist-time')).toEqual([
            '17 nov., 20:15 · WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING',
            '17 nov., 20:15 · PORTALS.MOVIES — SETTINGS.STATUS_DISABLED',
        ]);
    });

    it('shows a channel’s logo whole, a poster cropped, initials without one', () => {
        const host = render({
            items: [
                row('TF1', 'live', PAST, { logo: 'tf1.png' }),
                row('Alien', 'movie', PAST, { posterUrl: 'alien.jpg' }),
                row('Blade Runner', 'movie', PAST),
            ],
        });
        const posters = host.querySelectorAll('.hist-poster');

        expect(posters[0].classList).toContain('hist-poster--logo');
        expect(posters[0].querySelector('img')?.getAttribute('src')).toBe(
            'tf1.png'
        );
        expect(posters[1].classList).not.toContain('hist-poster--logo');
        expect(posters[2].querySelector('img')).toBeNull();
        expect(posters[2].textContent?.trim()).toBe('BR');

        const img = posters[1].querySelector('img') as HTMLImageElement;
        img.dispatchEvent(new Event('load'));
        expect(img.classList).toContain('shown');
        posters[0].querySelector('img')?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(posters[0].querySelector('img')).toBeNull();
        expect(posters[0].textContent?.trim()).toBe('T');
    });

    // Hugo, 20 Dec 2026 at 16:19: a film whose site is dead kept its
    // initials here while Films drew its poster from TMDB.
    it('draws a poster its site no longer serves from TMDB, then its initials', async () => {
        const file = 'umOllMBRB1zMFMJFRnTlQorApSM.jpg';
        const own = `http://dead.test/images/movies/${file}`;
        TestBed.inject(TmdbCardPostersService).install({
            enabled: () => true,
            lookUp: async (titles, heard) =>
                heard(titles.map((title) => [title, '/named.jpg'])),
        });
        const host = render({
            items: [row('An Easy Girl', 'movie', PAST, { posterUrl: own })],
        });
        const poster = host.querySelector('.hist-poster') as HTMLElement;
        const picture = () => poster.querySelector('img');
        const breakPicture = async () => {
            picture()?.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            // The titles asked of TMDB once this render is over.
            await Promise.resolve();
            await Promise.resolve();
            fixture.detectChanges();
            return picture()?.getAttribute('src');
        };

        expect(picture()?.getAttribute('src')).toBe(own);
        expect(await breakPicture()).toBe(
            `https://image.tmdb.org/t/p/w342/${file}`
        );
        expect(await breakPicture()).toBe(
            'https://image.tmdb.org/t/p/w342/named.jpg'
        );
        expect(await breakPicture()).toBeUndefined();
        expect(poster.textContent?.trim()).toBe('AE');
    });

    it('filters by name as IPTVnator’s grid did (foldSearchText)', () => {
        // Case folded, and « é » typed matches « e » + U+0301 stored.
        const host = render({
            items: [row('AMÉLIE', 'movie', PAST), row('Alien', 'movie', PAST)],
            searchTerm: ' amélie ',
        });

        expect(texts(host, '.hist-title')).toEqual(['AMÉLIE']);
    });

    // 3R-FILTRES-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « si je mets
    // pas d'accent ou de ' … il ne trouve pas le film ou serie ».
    it('finds a name typed without its accents or its apostrophe', () => {
        const items = [
            row('AMÉLIE', 'movie', PAST),
            row('À L’HOMME QUI RIT', 'movie', PAST),
            row('Alien', 'movie', PAST),
        ];

        expect(
            texts(render({ items, searchTerm: 'amelie' }), '.hist-title')
        ).toEqual(['AMÉLIE']);
        expect(
            texts(render({ items, searchTerm: 'a lhomme' }), '.hist-title')
        ).toEqual(['À L’HOMME QUI RIT']);

        // By the name Films' card shows too (3R-LISTE-CHERCHE-TITRE-MONTRE-F1),
        // never a channel of the same name.
        setCardTitleTranslator((name) =>
            name === 'Alien' ? 'Le Huitième Passager' : null
        );
        try {
            const host = render({
                items: [...items, row('Alien', 'live', PAST)],
                searchTerm: 'huitieme',
            });
            expect(texts(host, '.hist-title')).toEqual([
                'Le Huitième Passager',
            ]);
        } finally {
            setCardTitleTranslator(null);
        }
    });

    it('says the history is empty in the old app’s words, with no button', () => {
        const host = render({ items: [] });

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.EMPTY_TITLE',
        ]);
        expect(texts(host, '.hist-empty__sentence')).toEqual([
            'WORKSPACE.HISTORY.EMPTY_SENTENCE',
        ]);
        expect(host.querySelectorAll('.hist-empty button')).toHaveLength(0);
    });

    it('leads from an empty kind to « Tout » and to its section', () => {
        const host = render({
            items: [],
            allItems: [row('TF1', 'live', PAST)],
            filter: 'movie',
            sectionPath: ['/workspace', 'xtreams', 'p1', 'vod'],
        });
        const showAll = jest.fn();
        fixture.componentInstance.showAllRequested.subscribe(showAll);

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.NONE_MOVIES',
        ]);
        expect(host.querySelector('.hist-empty__sentence')).toBeNull();
        const buttons =
            host.querySelectorAll<HTMLButtonElement>('.hist-empty button');
        expect(texts(host, '.hist-empty button')).toEqual([
            'WORKSPACE.HISTORY.SHOW_ALL',
            'WORKSPACE.HISTORY.SEE_MOVIES',
        ]);
        expect(buttons[0].classList).toContain('hist-btn--primary');
        expect(buttons[1].classList).toContain('hist-btn--ghost');

        buttons[0].click();
        buttons[1].click();
        expect(showAll).toHaveBeenCalledTimes(1);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'p1',
            'vod',
        ]);
    });

    it('names a search that found nothing, and where it is instead', () => {
        const alien = row('Alien', 'movie', PAST);
        const tf1 = row('TF1', 'live', PAST);
        let host = render({
            items: [alien],
            allItems: [alien, tf1],
            filter: 'movie',
            searchTerm: 'tf1',
        });

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.NOT_IN_MOVIES|tf1',
        ]);
        expect(host.querySelector('.hist-empty__sentence')).toBeNull();
        expect(texts(host, '.hist-empty button')).toEqual([
            'WORKSPACE.HISTORY.SHOW_ALL',
            'CLEAR_SEARCH',
        ]);

        host = render({
            items: [alien],
            allItems: [alien, tf1],
            filter: 'movie',
            searchTerm: 'zzz',
        });
        const cleared = jest.fn();
        fixture.componentInstance.searchCleared.subscribe(cleared);

        expect(texts(host, '.hist-empty__sentence')).toEqual([
            'WORKSPACE.HISTORY.NOWHERE',
        ]);
        const clear =
            host.querySelector<HTMLButtonElement>('.hist-empty button');
        expect(clear?.classList).toContain('hist-btn--primary');
        clear?.click();
        expect(cleared).toHaveBeenCalledTimes(1);
    });

    it('keeps the rows’ place while they load', () => {
        const host = render({ items: [], skeleton: true });

        expect(
            host.querySelectorAll('.hist-list--skeleton .hist-row')
        ).toHaveLength(6);
        expect(host.querySelector('.hist-empty')).toBeNull();
    });

    it('draws no « Reprendre » and no bar where the app keeps no positions', () => {
        const host = render({
            items: [row('Alien', 'movie', PAST, { xtreamId: 1 })],
        });

        expect(host.querySelector('.hist-resume')).toBeNull();
        expect(host.querySelector('.hist-progress')).toBeNull();
        expect(texts(host, '.hist-title')).toEqual(['Alien']);
    });

    it('writes no « il reste » and no bar under the words without positions', () => {
        const host = render({
            items: [
                row('Alien', 'movie', PAST, { xtreamId: 1 }),
                row('TF1', 'live', PAST),
            ],
        });

        expect(
            host.querySelector('[data-test-id="history-row-remaining"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-test-id="history-row-bar"]')
        ).toBeNull();
        expect(texts(host, '.hist-time')).toEqual([
            '17 nov., 20:15',
            '17 nov., 20:15',
        ]);
    });

    it('gathers the days in one box, the timeline’s on a phone', () => {
        const host = render({
            items: [
                row('Alien', 'movie', new Date()),
                row('TF1', 'live', PAST),
            ],
        });
        const box = host.querySelector('.hist-days');

        expect(box?.querySelectorAll(':scope > .hist-day').length).toBe(2);
        expect(host.querySelectorAll('.hist-day').length).toBe(2);
    });
});

function vod(
    id: number,
    positionSeconds: number,
    durationSeconds?: number
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'vod',
        positionSeconds,
        durationSeconds,
        updatedAt: '2026-11-17T21:00:00.000Z',
    };
}

function episode(
    id: number,
    seasonEpisode: readonly [number, number],
    positionSeconds: number,
    updatedAt: string
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'episode',
        seriesXtreamId: 900,
        seasonNumber: seasonEpisode[0],
        episodeNumber: seasonEpisode[1],
        positionSeconds,
        durationSeconds: 3000,
        updatedAt,
    };
}

/** 17 Nov 2026 at 20:<minute>: the bigger, the newer. */
function at(minute: number): Date {
    return new Date(2026, 10, 17, 20, minute);
}

describe('UnifiedHistoryDaysComponent — « Reprendre »', () => {
    let fixture: ComponentFixture<UnifiedHistoryDaysComponent>;
    let positionsByAccount: Record<string, PlaybackPositionData[]>;
    const read = jest.fn(
        async (playlistId: string): Promise<PlaybackPositionData[]> =>
            positionsByAccount[playlistId] ?? []
    );
    const askSheet = jest.fn();
    const known = jest.fn();

    const ALIEN = row('Alien', 'movie', at(50), { xtreamId: 1 });
    const DARK = row('Dark', 'series', at(40), { xtreamId: 900 });
    const TF1 = row('TF1', 'live', at(30), { xtreamId: 7 });
    const BLADE = row('Blade Runner', 'movie', at(20), { xtreamId: 3 });

    beforeEach(async () => {
        positionsByAccount = {
            p1: [
                // 1 800 s of 7 200: 25 %, 1 h 30 left.
                vod(1, 1800, 7200),
                episode(501, [1, 4], 600, '2026-11-16T20:00:00.000Z'),
                // The newest episode: 900 s of 3 000, 30 %, 35 min left.
                episode(502, [1, 5], 900, '2026-11-17T20:00:00.000Z'),
                // A channel's id, which must not make it a card.
                vod(7, 600, 3600),
                // Five seconds: not started.
                vod(3, 5, 7200),
            ],
        };
        read.mockReset();
        read.mockImplementation(
            async (playlistId: string) => positionsByAccount[playlistId] ?? []
        );
        await configureBed([
            {
                provide: PORTAL_PLAYBACK_POSITIONS,
                useValue: {
                    getAllPlaybackPositions: read,
                    knownPlaybackPositions: known,
                },
            },
            {
                provide: PORTAL_SHEET_PREFETCH,
                useValue: { prefetch: askSheet },
            },
        ]);
        askSheet.mockReset();
        known.mockReset();
    });

    /** Lets the positions' read end and the page draw what it brought. */
    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await new Promise<void>((resolve) => setTimeout(resolve));
            fixture.detectChanges();
        }
    }

    async function render(
        inputs: Record<string, unknown>
    ): Promise<HTMLElement> {
        fixture = TestBed.createComponent(UnifiedHistoryDaysComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        await settle();
        return fixture.nativeElement as HTMLElement;
    }

    function texts(host: HTMLElement, selector: string): string[] {
        return [...host.querySelectorAll(selector)].map(
            (node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        );
    }

    it('draws the started titles as cards: title, bar, what is left, « Reprendre → »', async () => {
        const masked = row(MASKED, 'movie', at(50), {
            xtreamId: 1,
            posterUrl: 'masked.jpg',
        });
        setCardTitleTranslator((raw) => FRENCH_NAMES.get(raw));
        const host = await render({
            items: [masked, DARK, TF1, BLADE],
        }).finally(() => setCardTitleTranslator(null));

        expect(texts(host, '.hist-resume__title')).toEqual([
            'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
        ]);
        expect(namesAndLanguages(host, '.hist-resume__name')).toEqual([
            ['FR', 'Le Masque (2022)'],
            [null, 'Dark'],
        ]);
        expect(texts(host, '.hist-resume__poster')).toEqual(['LM', 'D']);
        expect(
            [...host.querySelectorAll<HTMLElement>('.hist-resume__fill')].map(
                (fill) => fill.style.width
            )
        ).toEqual(['25%', '30%']);
        expect(texts(host, '.hist-resume__when')).toEqual([
            '17 nov., 20:50',
            'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE|1,5 · 17 nov., 20:40',
        ]);
        expect(texts(host, '.hist-resume__left')).toEqual([
            'WORKSPACE.DASHBOARD.REMAINING_HOURS_MINUTES|1,30',
            'WORKSPACE.DASHBOARD.REMAINING_MINUTES|35',
        ]);
        expect(texts(host, '.hist-resume__go')).toEqual([
            'WORKSPACE.DASHBOARD.CONTINUE_WATCHING →',
            'WORKSPACE.DASHBOARD.CONTINUE_WATCHING →',
        ]);
        const card =
            host.querySelector<HTMLButtonElement>('.hist-resume__card');
        expect(card?.tagName).toBe('BUTTON');
        expect(card?.type).toBe('button');
        // The provider's whole name on hover, as in the old app.
        expect(card?.getAttribute('title')).toBe(MASKED);

        // Series 5: a picture that comes, the card's or its row's, shows
        // itself and has nothing on the page checked again.
        const pictures = [
            ...host.querySelectorAll<HTMLImageElement>('.hist-poster img'),
        ];
        await fixture.whenStable();
        const checked = jest.spyOn(fixture.componentInstance, 'picture');
        pictures.forEach((img) => img.dispatchEvent(new Event('load')));
        await fixture.whenStable();
        expect(pictures.map((img) => img.className)).toEqual([
            'shown',
            'shown',
        ]);
        expect(checked).not.toHaveBeenCalled();
        // The spy sees a check when one is owed: a break needs it.
        pictures[0].dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(checked).toHaveBeenCalled();
    });

    it('opens on the cards and bars already known, then the storage has the last word', async () => {
        const stored = positionsByAccount['p1'];
        known.mockReturnValue(stored);
        let answer: (rows: PlaybackPositionData[]) => void = () => undefined;
        read.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        fixture = TestBed.createComponent(UnifiedHistoryDaysComponent);
        fixture.componentRef.setInput('items', [ALIEN, DARK]);
        const host = fixture.nativeElement as HTMLElement;

        // The first image, the storage not heard yet: nothing moves after.
        fixture.detectChanges();
        expect(known).toHaveBeenCalledWith('p1');
        expect(texts(host, '.hist-resume__name')).toEqual(['Alien', 'Dark']);
        expect(host.querySelectorAll('.hist-progress').length).toBe(2);

        // Alien was finished elsewhere since: the storage says so.
        answer([vod(1, 7000, 7200), ...stored.slice(1)]);
        await settle();
        expect(texts(host, '.hist-resume__name')).toEqual(['Dark']);
        expect(host.querySelectorAll('.hist-progress').length).toBe(1);

        // A failed read leaves what was known.
        read.mockRejectedValue(new Error('base fermée'));
        const failed = await render({ items: [ALIEN, DARK] });
        expect(texts(failed, '.hist-resume__name')).toEqual(['Alien', 'Dark']);
    });

    it('shows four cards at most, the newest', async () => {
        positionsByAccount = {
            p1: [1, 2, 3, 4, 5, 6].map((id) => vod(id, 1200, 6000)),
        };
        const films = [1, 2, 3, 4, 5, 6].map((id) =>
            row(`Film ${id}`, 'movie', at(id), { xtreamId: id })
        );

        const host = await render({ items: films });

        expect(texts(host, '.hist-resume__name')).toEqual([
            'Film 6',
            'Film 5',
            'Film 4',
            'Film 3',
        ]);
    });

    it('reads the positions once per account, never once per row', async () => {
        const other = row('Autre', 'movie', at(10), {
            uid: 'xtream::p2::movie-Autre',
            playlistId: 'p2',
            xtreamId: 1,
        });
        const m3u = row('Liste', 'movie', at(5), {
            uid: 'm3u::p4::movie-Liste',
            sourceType: 'm3u',
            playlistId: 'p4',
        });
        const channel = row('Chaîne', 'live', at(4), {
            uid: 'xtream::p3::live-Chaîne',
            playlistId: 'p3',
            xtreamId: 8,
        });
        const rows = [ALIEN, DARK, TF1, BLADE, other, m3u, channel];

        await render({ items: rows, allItems: rows });

        expect(read).toHaveBeenCalledTimes(2);
        expect(read.mock.calls.map(([id]) => id).sort()).toEqual(['p1', 'p2']);

        // Rows of the same accounts again: nothing read twice.
        fixture.componentRef.setInput('items', [ALIEN, DARK]);
        fixture.componentRef.setInput('allItems', [ALIEN, DARK, other]);
        await settle();
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('shows no « Reprendre » while loading, during a search, under « Direct », or with nothing started', async () => {
        let host = await render({ items: [ALIEN, DARK], skeleton: true });
        expect(host.querySelector('.hist-resume')).toBeNull();

        host = await render({ items: [ALIEN, DARK], searchTerm: 'ali' });
        expect(host.querySelector('.hist-resume')).toBeNull();
        expect(texts(host, '.hist-title')).toEqual(['Alien']);
        // The search cleared, the cards come back.
        fixture.componentRef.setInput('searchTerm', '');
        fixture.detectChanges();
        expect(texts(host, '.hist-resume__name')).toEqual(['Alien', 'Dark']);

        host = await render({
            items: [TF1],
            allItems: [ALIEN, DARK, TF1],
            filter: 'live',
        });
        expect(host.querySelector('.hist-resume')).toBeNull();

        // Under « Séries », only the series' cards.
        host = await render({
            items: [DARK],
            allItems: [ALIEN, DARK, TF1],
            filter: 'series',
        });
        expect(texts(host, '.hist-resume__name')).toEqual(['Dark']);

        positionsByAccount = { p1: [vod(1, 7000, 7200), vod(3, 5, 7200)] };
        host = await render({ items: [ALIEN, BLADE] });
        expect(host.querySelector('.hist-resume')).toBeNull();
        expect(host.querySelector('.hist-progress')).toBeNull();
    });

    it('shows neither cards nor bars after a failed read, and keeps the rows', async () => {
        read.mockRejectedValue(new Error('base fermée'));
        let host = await render({ items: [ALIEN, DARK] });

        expect(host.querySelector('.hist-resume')).toBeNull();
        expect(host.querySelector('.hist-progress')).toBeNull();
        expect(texts(host, '.hist-title')).toEqual(['Alien', 'Dark']);

        read.mockImplementation(() => {
            throw new Error('pas de pont');
        });
        host = await render({ items: [ALIEN] });
        expect(host.querySelector('.hist-resume')).toBeNull();
        expect(texts(host, '.hist-title')).toEqual(['Alien']);
    });

    it('opens a card’s title on a click or on Enter, once', async () => {
        const host = await render({ items: [ALIEN, DARK] });
        const opened = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);
        const cards =
            host.querySelectorAll<HTMLButtonElement>('.hist-resume__card');

        cards[0].click();
        expect(opened).toHaveBeenCalledTimes(1);
        expect(opened).toHaveBeenLastCalledWith(ALIEN);

        const enter = new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        });
        cards[1].dispatchEvent(enter);
        expect(opened).toHaveBeenCalledTimes(2);
        expect(opened).toHaveBeenLastCalledWith(DARK);
        // The button's own click that Enter adds is cancelled: one opening.
        expect(enter.defaultPrevented).toBe(true);

        // Enter held down: still one opening.
        cards[1].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
                repeat: true,
            })
        );
        expect(opened).toHaveBeenCalledTimes(2);
    });

    // 5-HISTORIQUE-FICHE-DES-LE-SURVOL-F6 (C145 d2): the rows by day asked
    // nothing before the click, when every other card of the app did.
    it('asks a row’s or a card’s sheet after 0.15 s of hover, at once when pressed; a channel asks nothing', async () => {
        const host = await render({ items: [ALIEN, DARK, TF1] });
        const card = host.querySelector('.hist-resume__card') as HTMLElement;
        const [alien, dark, tf1] =
            host.querySelectorAll<HTMLElement>('.hist-main');
        const press = (element: HTMLElement) =>
            element.dispatchEvent(
                Object.assign(new MouseEvent('pointerdown', { button: 0 }), {
                    isPrimary: true,
                })
            );
        const film = expect.objectContaining({
            kind: 'vod',
            id: 1,
            playlistId: 'p1',
        });
        const series = expect.objectContaining({
            kind: 'series',
            id: 900,
            playlistId: 'p1',
        });
        jest.useFakeTimers();
        try {
            card.dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(149);
            expect(askSheet).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(askSheet.mock.calls).toEqual([[film, false]]);

            alien.dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(150);
            press(dark);
            const wait = TestBed.inject(SheetPrefetchWait);
            const pressedAt = wait.lastPress();
            tf1.dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(150);
            press(tf1);
            expect(askSheet.mock.calls.slice(1)).toEqual([
                [film, false],
                [series, true],
            ]);
            // Nor is a channel pressed noted as a sheet about to open.
            expect(wait.lastPress()).toBe(pressedAt);
        } finally {
            jest.useRealTimers();
        }
    });

    it('draws a thin bar on a started row only', async () => {
        const host = await render({ items: [ALIEN, DARK, TF1, BLADE] });
        const rows = host.querySelectorAll('.hist-row');

        expect(
            rows[0].querySelector<HTMLElement>('.hist-progress__fill')?.style
                .width
        ).toBe('25%');
        expect(
            rows[1].querySelector<HTMLElement>('.hist-progress__fill')?.style
                .width
        ).toBe('30%');
        expect(rows[2].querySelector('.hist-progress')).toBeNull();
        expect(rows[3].querySelector('.hist-progress')).toBeNull();
    });

    it('lets a removed row leave the cards with it', async () => {
        const host = await render({
            items: [ALIEN, DARK],
            allItems: [ALIEN, DARK],
        });
        const removed = jest.fn();
        fixture.componentInstance.removed.subscribe(removed);

        host.querySelectorAll<HTMLButtonElement>('.hist-remove')[0].click();
        expect(removed).toHaveBeenCalledWith(ALIEN);
        // The page drops the row from its store.
        fixture.componentRef.setInput('items', [DARK]);
        fixture.componentRef.setInput('allItems', [DARK]);
        fixture.detectChanges();

        expect(texts(host, '.hist-resume__name')).toEqual(['Dark']);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('never says « vous » nor how long anything was watched', async () => {
        const host = await render({ items: [ALIEN, DARK, TF1, BLADE] });
        const words = host.querySelector('.hist-resume')?.textContent ?? '';

        expect(words).not.toMatch(/\bvous\b/i);
        // Only « Reprendre », « il reste … » and « S1·E5 » are said: what is
        // left of a title, never a time or a count of what was watched.
        expect(new Set(words.match(/[A-Z_]+(?:\.[A-Z_]+)+/g))).toEqual(
            new Set([
                'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
                'WORKSPACE.DASHBOARD.REMAINING_HOURS_MINUTES',
                'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
                'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE',
            ])
        );
    });

    // T-TEL-HISTORIQUE (Hugo, 7 Dec 2026 at 21:10, #2184: « termine aussi
    // toute la maquette du téléphone »): on a phone held upright, a started
    // row's date says what is left (« 23 nov., 05:10 · il reste 12 min »)
    // and its thin bar runs under the words. Both are in every started row;
    // the PC's sheet hides them, the phone's shows them
    // (`unified-history-days-phone.spec.ts`).
    it('writes what is left of a started film after its date, its bar under the words', async () => {
        // 1 500 s of 3 000 left: 25 min before the end, half watched.
        const position = vod(4, 1500, 3000);
        positionsByAccount = { p1: [position] };
        const heat = row('Heat', 'movie', at(10), { xtreamId: 4 });
        const host = await render({ items: [heat, TF1] });
        const rows = host.querySelectorAll('.hist-row');
        const label = historyRemainingLabel(position);
        expect(label?.key).toBe('WORKSPACE.DASHBOARD.REMAINING_MINUTES');

        const left = rows[0].querySelector(
            '[data-test-id="history-row-remaining"]'
        );
        expect(left?.textContent).toContain(label?.key);
        expect(left?.textContent?.trim()).toBe(
            `· ${translated(label?.key, label?.params)}`
        );
        // In the date's grey line, right after the date.
        expect(left?.parentElement?.classList.contains('hist-time')).toBe(true);
        const date = fixture.componentInstance.time(heat).replace(/\s+/g, ' ');
        expect(texts(host, '.hist-time')[0]).toBe(
            `${date} · ${translated(label?.key, label?.params)}`
        );
        // The bar in the words' column, under the date; the picture's stays.
        const bar = rows[0].querySelector(
            '.hist-info > [data-test-id="history-row-bar"]'
        );
        expect(bar?.classList.contains('hist-bar')).toBe(true);
        expect(
            bar?.previousElementSibling?.classList.contains('hist-time')
        ).toBe(true);
        expect(
            bar?.querySelector<HTMLElement>('.hist-bar__fill')?.style.width
        ).toBe('50%');
        expect(rows[0].querySelector('.hist-poster .hist-progress')).not.toBe(
            null
        );

        // A channel: neither.
        expect(
            rows[1].querySelector('[data-test-id="history-row-remaining"]')
        ).toBeNull();
        expect(
            rows[1].querySelector('[data-test-id="history-row-bar"]')
        ).toBeNull();
    });

    it('writes neither for a title never started, nor for a channel', async () => {
        const host = await render({ items: [ALIEN, DARK, TF1, BLADE] });
        const rows = host.querySelectorAll('.hist-row');

        // Alien: 1 800 s of 7 200, 1 h 30 left, as its card says.
        expect(
            rows[0].querySelector('[data-test-id="history-row-remaining"]')
                ?.textContent
        ).toContain('WORKSPACE.DASHBOARD.REMAINING_HOURS_MINUTES|1,30');
        expect(
            rows[0].querySelector('[data-test-id="history-row-bar"]')
        ).not.toBeNull();
        // TF1 (a channel) and Blade Runner (never started).
        for (const index of [2, 3]) {
            expect(
                rows[index].querySelector(
                    '[data-test-id="history-row-remaining"]'
                )
            ).toBeNull();
            expect(
                rows[index].querySelector('[data-test-id="history-row-bar"]')
            ).toBeNull();
        }
        expect(texts(host, '.hist-time')[3]).toBe(
            fixture.componentInstance.time(BLADE).replace(/\s+/g, ' ')
        );
    });
});

describe('historyRowState', () => {
    let index: ReturnType<typeof indexHistoryPositions>;
    beforeEach(() => {
        index = indexHistoryPositions([
            vod(1, 1500, 3000),
            // Started, its length unknown: a bar, nothing said of what is left.
            vod(2, 600),
        ]);
    });
    const heat = row('Heat', 'movie', PAST, { xtreamId: 1 });

    it('gives a started title its share and what is left, as its card', () => {
        expect(historyRowState(heat, index)).toEqual({
            percent: 50,
            remaining: historyRemainingLabel(vod(1, 1500, 3000)),
        });
        expect(historyRowProgress(heat, index)).toBe(50);
        const unknown = historyRowState(
            row('Ran', 'movie', PAST, { xtreamId: 2 }),
            index
        );
        expect(unknown).not.toBeNull();
        expect(unknown?.remaining).toBeNull();
    });

    it('gives nothing to a title never started, a channel, or without positions', () => {
        expect(
            historyRowState(row('Blade', 'movie', PAST, { xtreamId: 3 }), index)
        ).toBeNull();
        expect(
            historyRowState(row('TF1', 'live', PAST, { xtreamId: 1 }), index)
        ).toBeNull();
        expect(historyRowState(heat, undefined)).toBeNull();
    });
});

describe('historyEmptyView', () => {
    it('never counts what was watched', () => {
        const views = (['all', 'movie', 'series', 'live'] as const).flatMap(
            (filter) =>
                [0, 3].flatMap((elsewhere) =>
                    ['', 'x'].map((query) =>
                        historyEmptyView({
                            shown: 0,
                            filter,
                            query,
                            elsewhere,
                            hasSection: true,
                        })
                    )
                )
        );

        for (const view of views) {
            expect([
                null,
                'WORKSPACE.HISTORY.EMPTY_SENTENCE',
                'WORKSPACE.HISTORY.NOWHERE',
            ]).toContain(view?.sentenceKey);
        }
    });

    it('says nothing while a row is shown', () => {
        expect(
            historyEmptyView({
                shown: 1,
                filter: 'all',
                query: '',
                elsewhere: 0,
                hasSection: false,
            })
        ).toBeNull();
    });
});
