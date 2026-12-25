import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { withPlayOnArrival } from '@iptvnator/portal/shared/util';
import { CrossPortalSimilarService, SettingsStore } from '@iptvnator/services';
import {
    PcLibraryService,
    type PcLibraryTmdb,
    PcLibraryTmdbService,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type {
    PcLibraryBridge,
    PcLibraryContents,
    PcLibraryFile,
    PcLibraryPlace,
} from '@iptvnator/shared/interfaces';
import { BehaviorSubject } from 'rxjs';
import { OFFLINE_PLAYER_STUB } from '../testing/offline-playback.cases';
import type { PcLibraryBetter } from './pc-library-better-quality';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';
import { PcLibrarySheetComponent } from './pc-library-sheet.component';

const TRANSLATIONS = {
    DOWNLOADS: {
        PLAY: 'Play',
        MORE_ACTIONS: 'More actions',
        OPEN_IN_SYSTEM: 'Open in Windows',
        REVEAL: 'Show in folder',
        OFFLINE_DETAIL: { FILE_SIZE_NAMED: 'Size: {{size}}' },
        PC_FILE_SHEET: {
            BACK: 'Back to My files',
            BETTER_ANNOUNCED: 'Listed in {{quality}}',
            BETTER_STATED: 'In {{quality}}',
            NOT_FOUND_TITLE: 'File not found',
            NOT_OPENED: 'Could not open this file',
            WATCHED: 'Watched',
            WINDOWS_ONLY: 'Opens in Windows',
        },
    },
    PORTALS: {
        SEASON_TAB: 'Season {{number}}',
        EPISODE_COUNT_ONE: '1 episode',
        EPISODE_COUNT_OTHER: '{{count}} episodes',
        DETAIL: {
            EPISODE_NUMBER: 'Episode {{episode}}',
            DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
            PLAY_EPISODE_CODE: 'Play {{code}}',
            RESUME_AT: 'Resume at {{time}}',
            RESUME_EPISODE_CODE: 'Resume {{code}}',
        },
    },
    WORKSPACE: {
        DASHBOARD: {
            REMAINING_MINUTES: '{{minutes}} min left',
            REMAINING_SECONDS: '{{seconds}} s left',
        },
    },
    XTREAM: {
        MARK_WATCHED: 'Mark as watched',
        MARK_UNWATCHED: 'Mark as unwatched',
        SAGA: 'Collection — {{name}}',
    },
} as const;

const file = (
    id: string,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    id,
    kind: 'film',
    title: 'Dune',
    sizeBytes: 2_048,
    modifiedAt: 1,
    playsHere: true,
    ...more,
});
const episode = (
    season: number,
    number: number,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile =>
    file(`lost-${season}-${number}`, {
        kind: 'episode',
        title: '',
        seriesTitle: 'Lost',
        season,
        episode: number,
        ...more,
    });
const place = (
    positionSeconds: number,
    durationSeconds: number,
    at = 1
): PcLibraryPlace => ({ at, durationSeconds, positionSeconds });

describe('PcLibrarySheetComponent', () => {
    const contents = signal<PcLibraryContents | null>(null);
    const tmdb = signal<PcLibraryTmdb | null>(null);
    const awaited = signal(false);
    /** The films TMDB has in the « Dune » saga, by their key here. */
    const sagaOf = signal<Readonly<Record<string, number>>>({});
    /** What the page cannot do: a phone, for the PC's Windows. */
    const absent = new Set<keyof PcLibraryBridge>();
    const library = {
        can: (what: keyof PcLibraryBridge) => !absent.has(what),
        contents,
        load: jest.fn(),
        open: jest.fn(),
        openOutside: jest.fn(),
        reveal: jest.fn(),
        savePlace: jest.fn(),
    };
    const detail = jest.fn();
    const offer = jest.fn();
    const snackBar = { open: jest.fn() };
    const location = { back: jest.fn(), getState: jest.fn() };
    const router = {
        currentNavigation: jest.fn(),
        navigate: jest.fn(),
        navigateByUrl: jest.fn(),
        url: '',
    };
    let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let fixture: ComponentFixture<PcLibrarySheetComponent>;

    beforeEach(async () => {
        contents.set(null);
        tmdb.set(null);
        awaited.set(false);
        sagaOf.set({});
        absent.clear();
        library.load.mockReset().mockResolvedValue(true);
        library.open
            .mockReset()
            .mockImplementation(async (id: string) => `http://pc/${id}`);
        library.openOutside.mockReset().mockResolvedValue(true);
        library.reveal.mockReset().mockResolvedValue(true);
        library.savePlace
            .mockReset()
            .mockImplementation(
                async (id: string, saved: Omit<PcLibraryPlace, 'at'>) =>
                    show(
                        (contents()?.files ?? []).map((known) =>
                            known.id === id
                                ? { ...known, place: { ...saved, at: 9 } }
                                : known
                        )
                    )
            );
        detail.mockReset().mockReturnValue(tmdb);
        offer.mockReset().mockResolvedValue(null);
        snackBar.open.mockReset();
        location.back.mockReset();
        location.getState.mockReset().mockReturnValue({});
        router.currentNavigation.mockReset().mockReturnValue(null);
        router.navigateByUrl.mockReset().mockResolvedValue(true);
        params = new BehaviorSubject(convertToParamMap({}));

        await TestBed.configureTestingModule({
            imports: [
                PcLibrarySheetComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: ActivatedRoute,
                    useFactory: () => ({
                        paramMap: params,
                        snapshot: { paramMap: params.value },
                    }),
                },
                { provide: Location, useValue: location },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: PcLibraryBetterQualityService,
                    useValue: { offer },
                },
                { provide: PcLibraryService, useValue: library },
                {
                    provide: PcLibraryTmdbService,
                    useValue: {
                        detail,
                        film: ({ key }: PcLibraryTmdbTitle) => {
                            const tmdbId = sagaOf()[key];
                            const saga = { id: 7, name: 'Dune - Saga' };
                            return tmdbId
                                ? { saga, seasons: [], shown: {}, tmdbId }
                                : null;
                        },
                        saga: () => ({
                            id: 7,
                            name: 'Dune - Saga',
                            parts: [1, 2, 3, 4].map((tmdbId) => ({
                                posterUrl: null,
                                title: `Dune ${tmdbId}`,
                                tmdbId,
                                year: 2020,
                            })),
                        }),
                        waiting: () => awaited(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        buildLink: ({
                            match,
                        }: Pick<PcLibraryBetter, 'match'>) => [
                            '/account',
                            match.xtreamId
                                ? `film-${match.xtreamId}`
                                : 'dune-3',
                        ],
                        isAvailable: true,
                        matchRecommendations: async () => [
                            {
                                match: { playlistName: 'IPTV' },
                                posterUrl: null,
                                title: 'Dune 3',
                                year: 2020,
                            },
                        ],
                    },
                },
                { provide: Router, useValue: router },
                {
                    provide: SettingsStore,
                    useValue: {
                        language: signal('en'),
                        seriesAutoplay: () => true,
                    },
                },
            ],
        })
            .overrideComponent(PcLibrarySheetComponent, OFFLINE_PLAYER_STUB)
            .compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', TRANSLATIONS);
        translate.use('en');
    });

    afterEach(() => fixture?.destroy());

    function show(files: readonly PcLibraryFile[], reading = false): void {
        contents.set({ files, folders: [], reading });
    }

    async function settle(): Promise<void> {
        for (let turn = 0; turn < 3; turn += 1) {
            await new Promise((resolve) => setTimeout(resolve));
            await fixture.whenStable();
        }
    }

    async function open(
        key: string,
        files?: readonly PcLibraryFile[]
    ): Promise<void> {
        params.next(convertToParamMap({ key }));
        if (files) show(files);
        fixture = TestBed.createComponent(PcLibrarySheetComponent);
        await settle();
    }

    const page = () => fixture.nativeElement as HTMLElement;
    const text = () => page().textContent ?? '';

    it('ends on the film’s saga: his others, and the one his account has, each opening its sheet', async () => {
        sagaOf.set({ one: 1, two: 2, 'two-4k': 2 });
        router.navigate.mockReset().mockResolvedValue(true);
        router.url = '/workspace/downloads/files/two-4k';
        await open('two-4k', [file('one'), file('two'), file('two-4k')]);
        const rail = page().querySelector('[data-test-id="pc-library-saga"]');
        expect(rail?.querySelector('h3')?.textContent?.trim()).toBe(
            'Collection — Dune'
        );
        // Not the open film, by any of its files; nor the one nobody has.
        const cards = [
            ...(rail?.querySelectorAll<HTMLElement>('.similar-card') ?? []),
        ];
        expect(
            cards.map((card) =>
                card.querySelector('.similar-card__title')?.textContent?.trim()
            )
        ).toEqual(['Dune 1', 'Dune 3']);
        cards.forEach((card) => card.click());
        expect(router.navigate.mock.calls).toEqual([
            [
                ['/workspace', 'downloads', 'files', 'one'],
                { state: { returnUrl: '/workspace/downloads/files/two-4k' } },
            ],
            [['/account', 'dune-3']],
        ]);

        // A film of no saga: no row at all.
        sagaOf.set({ one: 1 });
        await settle();
        expect(find('pc-library-saga')).toBeNull();
    });
    const find = (testId: string) =>
        // The shared « ⋯ » marks its rows `data-test-id`, over the page.
        document.body.querySelector<HTMLButtonElement>(
            `[data-testid="${testId}"], [data-test-id="${testId}"]`
        );
    const said = (testId: string) =>
        find(testId)?.textContent?.replace(/\s+/g, ' ').trim();
    const press = async (testId: string) => {
        expect(find(testId)).not.toBeNull();
        find(testId)?.click();
        await settle();
    };
    const player = () =>
        fixture.debugElement.query(By.css('app-portal-inline-player'))
            ?.componentInstance;
    const seasonShown = () =>
        page()
            .querySelector('[role="tab"][aria-selected="true"]')
            ?.textContent?.trim();
    const rows = () =>
        Array.from(page().querySelectorAll('.offline-detail__episode')).map(
            (row) => row.textContent?.replace(/\s+/g, ' ').trim()
        );

    it('offers his provider’s better copy last, once TMDB has named the film, and opens its sheet', async () => {
        const better = (xtreamId: number, stated: boolean) =>
            ({
                match: { xtreamId },
                quality: '4K',
                stated,
            }) as PcLibraryBetter;
        const videoSize = { height: 800, width: 1920 };
        const dune = file('dune', { videoSize, year: 2020 });
        const alien = file('alien', { title: 'Alien', videoSize });
        router.navigate.mockReset().mockResolvedValue(true);
        router.url = '/workspace/downloads/files/dune';
        offer.mockResolvedValue(better(8, false));
        awaited.set(true);
        await open('dune', [dune, alien]);
        expect(said('pc-library-quality')).toBe('1080p');
        // The file's name is often wrong: his provider waits for TMDB.
        expect(offer).not.toHaveBeenCalled();
        tmdb.set({
            title: 'Dune : Première partie',
            tmdbId: 438631,
            year: 2021,
        });
        awaited.set(false);
        await settle();
        expect(offer.mock.calls).toEqual([
            [
                expect.objectContaining({
                    lines: 1080,
                    titles: ['Dune : Première partie', 'Dune'],
                    tmdbId: 438631,
                    year: 2021,
                }),
            ],
        ]);
        // After « ⋯ »: it comes later, and moves no button.
        const after = find('pc-library-more')?.compareDocumentPosition(
            find('pc-library-better') as Node
        );
        expect(after).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(said('pc-library-better')).toBe('Listed in 4K');
        // His place moves while he watches: nothing is asked again.
        show([{ ...dune, place: place(12, 30) }, alien]);
        await settle();
        expect(offer).toHaveBeenCalledTimes(1);
        await press('pc-library-better');
        expect(router.navigate.mock.calls).toEqual([
            [['/account', 'film-8'], { state: { returnUrl: router.url } }],
        ]);

        // Another film: the first one's copy leaves with it, and an answer
        // that comes for a film left behind is not shown.
        let land: (found: PcLibraryBetter) => void = () => undefined;
        offer.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
        params.next(convertToParamMap({ key: 'alien' }));
        await settle();
        expect(find('pc-library-better')).toBeNull();
        offer.mockResolvedValue({ ...better(9, true), quality: '1080p' });
        params.next(convertToParamMap({ key: 'dune' }));
        await settle();
        land(better(7, false));
        await settle();
        expect(said('pc-library-better')).toBe('In 1080p');
    });

    it('waits for the disk, goes on with a film where it was left, and says one that is gone', async () => {
        await open('dune');
        // Read at an address of its own: the sheet asks for the list itself,
        // and a disk still being read may bring the film.
        expect(library.load).toHaveBeenCalledTimes(1);
        show([], true);
        await settle();
        expect(text()).not.toContain('File not found');

        show([file('dune', { place: place(12, 30), year: 2021 })]);
        await settle();
        expect(said('pc-library-play')).toMatch(/^Resume at 0:12 ?18 s left$/);
        expect(text()).toContain('2021');
        expect(text()).toContain('Size: 2');

        await press('pc-library-play');
        expect(player()?.playback()).toEqual(
            expect.objectContaining({
                startTime: 12,
                streamUrl: 'http://pc/dune',
                title: 'Dune',
            })
        );
        // The file's, never its address: the sound he chose is kept under it.
        expect(player()?.playbackSessionKey()).toContain('dune');
        // The head folds away: the player has its place.
        const watching = () => page().querySelector('.shell-host--watch');
        expect(watching()).not.toBeNull();
        player()?.hearTime()?.({ currentTime: 20, duration: 30 });
        // Escape, as « Back »: the player closes, the sheet stays.
        document.body.dispatchEvent(
            new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                key: 'Escape',
            })
        );
        await settle();
        expect(player()).toBeUndefined();
        expect(watching()).toBeNull();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        expect(library.savePlace).toHaveBeenLastCalledWith('dune', {
            durationSeconds: 30,
            positionSeconds: 20,
        });

        await press('pc-library-more');
        await press('pc-library-restart');
        expect(player()?.playback()?.startTime).toBe(0);
        player()?.closed.emit();

        library.open.mockResolvedValue(null);
        library.load.mockClear();
        await press('pc-library-play');
        expect(player()).toBeUndefined();
        expect(snackBar.open).toHaveBeenCalledWith(
            'Could not open this file',
            undefined,
            expect.anything()
        );
        expect(library.load).toHaveBeenCalledTimes(1);

        show([]);
        await settle();
        expect(text()).toContain('File not found');
        await press('pc-library-not-found-back');
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/downloads?view=files'
        );
    });

    it('never waits on a phone for the end of a reading nobody tells it', async () => {
        absent.add('onPcLibraryChanged');
        await open('dune');
        show([], true);
        await settle();

        expect(text()).toContain('File not found');
    });

    it('goes back to the page of the app it was opened from', async () => {
        location.getState.mockReturnValue({
            navigationId: 4,
            returnUrl: '/workspace/dashboard',
        });
        await open('gone', []);
        await press('pc-library-not-found-back');

        expect(location.back).toHaveBeenCalledTimes(1);
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('is completed by TMDB, asked once, the picture beside the film first', async () => {
        const timers = jest.spyOn(globalThis, 'setTimeout');
        awaited.set(true);
        await open('alien', [
            file('alien', { title: 'Alien' }),
            file('dune', {
                posterUrl: 'http://pc/dune.jpg',
                tmdbId: 438631,
                year: 2020,
            }),
        ]);
        const waits = () =>
            page().querySelector('[data-test-id="hero-pending-description"]');
        // No answer: past 4 s, its place is given back.
        expect(waits()).not.toBeNull();
        const [passed] =
            timers.mock.calls.find(([, delay]) => delay === 4_000) ?? [];
        timers.mockRestore();
        passed?.();
        await settle();
        expect(waits()).toBeNull();

        detail.mockClear();
        params.next(convertToParamMap({ key: 'dune' }));
        await settle();
        // Its button is there before TMDB is.
        expect(waits()).not.toBeNull();
        expect(said('pc-library-play')).toBe('Play');
        expect(text()).toContain('2020');

        tmdb.set({
            cast: [{ name: 'Timothée Chalamet', role: 'Paul' }],
            durationMinutes: 155,
            genres: ['Science-Fiction'],
            plot: 'Paul part pour Arrakis.',
            posterUrl: 'https://tmdb/dune.jpg',
            rating: 7.8,
            title: 'Dune : Première partie',
            year: 2021,
        });
        awaited.set(false);
        await settle();

        expect(waits()).toBeNull();
        expect(page().querySelector('h1')?.textContent?.trim()).toBe(
            'Dune : Première partie'
        );
        for (const part of [
            '2021',
            '2 h 35',
            '7.8',
            'Paul part pour Arrakis.',
            'Science-Fiction',
            'Timothée Chalamet',
        ]) {
            expect(text()).toContain(part);
        }
        // The year of the film, not the one its file's name got wrong.
        expect(text()).not.toContain('2020');
        expect(
            page().querySelector('img[src$="/dune.jpg"]')?.getAttribute('src')
        ).toBe('http://pc/dune.jpg');

        // His place moves while he watches: TMDB is not asked again.
        show([
            file('dune', {
                place: place(700, 9_300),
                posterUrl: 'http://pc/dune.jpg',
                tmdbId: 438631,
                year: 2020,
            }),
        ]);
        await settle();
        expect(detail).toHaveBeenCalledTimes(1);
    });

    it('marks a film as watched, then not, its length known or not', async () => {
        await open('dune', [file('dune')]);
        const pressed = () =>
            find('pc-library-watched')?.getAttribute('aria-pressed');

        await press('pc-library-watched');
        expect(library.savePlace).toHaveBeenLastCalledWith('dune', {
            durationSeconds: 1,
            positionSeconds: 1,
        });
        expect(pressed()).toBe('true');
        expect(said('pc-library-play')).toBe('Play');

        await press('pc-library-watched');
        expect(pressed()).toBe('false');

        tmdb.set({ durationMinutes: 155 });
        await press('pc-library-watched');
        expect(library.savePlace).toHaveBeenLastCalledWith('dune', {
            durationSeconds: 9_300,
            positionSeconds: 9_300,
        });

        // The file's own length, rather than the 1 s of a place without one.
        tmdb.set(null);
        show([file('dune', { durationSeconds: 7_000, place: place(0, 1) })]);
        await settle();
        expect(text()).toContain('1 h 57');
        expect(detail).toHaveBeenLastCalledWith(
            expect.objectContaining({ durationSeconds: 7_000, title: 'Dune' })
        );
        await press('pc-library-watched');
        expect(library.savePlace).toHaveBeenLastCalledWith('dune', {
            durationSeconds: 7_000,
            positionSeconds: 7_000,
        });
    });

    it('opens in Windows what our player does not read, and on a phone says it', async () => {
        const avi = file('avi', { place: place(12, 30), playsHere: false });
        await open('avi', [avi]);
        expect(text()).toContain('Opens in Windows');
        await press('pc-library-play');
        expect(library.openOutside).toHaveBeenCalledWith('avi');
        expect(library.open).not.toHaveBeenCalled();
        await press('pc-library-more');
        // Its button opens it already, and Windows' player has no start here.
        expect(find('pc-library-outside')).toBeNull();
        expect(find('pc-library-restart')).toBeNull();
        await press('pc-library-reveal');
        expect(library.reveal).toHaveBeenCalledWith('avi');
        fixture.destroy();

        absent.add('pcLibraryOpenOutside').add('pcLibraryReveal');
        await open('avi', [avi]);
        expect(text()).toContain('Opens in Windows');
        expect(find('pc-library-play')).toBeNull();
        expect(find('pc-library-more')?.closest('[hidden]')).not.toBeNull();
    });

    it('opens a series on the season he goes on from, and moves only with what he plays', async () => {
        await open('serie-lost', [
            episode(0, 1),
            episode(1, 1, { place: place(2_400, 2_400), title: 'Le Réveil' }),
            episode(1, 2, { place: place(600, 2_400, 2) }),
            episode(2, 1, { place: place(0, 2_400) }),
            episode(2, 2, { playsHere: false }),
        ]);
        expect(seasonShown()).toContain('Season 1');
        expect(said('pc-library-play')).toMatch(/^Resume S01E02 ?30 min left$/);
        expect(rows()).toEqual([
            expect.stringMatching(/^01 ?S01E01 Le Réveil Watched 2 /),
            expect.stringMatching(/^02 ?S01E02 Episode 2 30 min left 2 /),
        ]);
        expect(
            page().querySelector<HTMLElement>('.pc-library-sheet__progress i')
                ?.style.width
        ).toBe('25%');
        const finished = () =>
            page().querySelectorAll('.season-tabs__done').length;
        expect(finished()).toBe(0);

        // Marked by hand: the next one is ready, the list stays.
        await press('pc-episode-more-lost-1-2');
        await press('pc-library-watched');
        expect(library.savePlace).toHaveBeenLastCalledWith('lost-1-2', {
            durationSeconds: 2_400,
            positionSeconds: 2_400,
        });
        expect(said('pc-library-play')).toBe('Play S02E01');
        expect(seasonShown()).toContain('Season 1');
        expect(finished()).toBe(1);

        // At the end of the season's last episode, the next season comes.
        await press('pc-episode-play-lost-1-2');
        expect(player()?.playback()?.streamUrl).toBe('http://pc/lost-1-2');
        expect(player()?.seriesTitle()).toBe('Lost');
        player()?.playbackEnded.emit();
        await settle();
        expect(player()?.playback()?.streamUrl).toBe('http://pc/lost-2-1');
        expect(seasonShown()).toContain('Season 2');
        expect(rows()[1]).toMatch(/Opens in Windows/);
        await press('pc-episode-play-lost-2-2');
        expect(library.openOutside).toHaveBeenCalledWith('lost-2-2');
        player()?.playbackEnded.emit();
        await settle();
        // The last one our player reads: it goes nowhere by itself.
        expect(player()?.playback()?.streamUrl).toBe('http://pc/lost-2-1');
        player()?.previousEpisodeRequested.emit();
        await settle();
        expect(player()?.playback()?.streamUrl).toBe('http://pc/lost-1-2');
        expect(seasonShown()).toContain('Season 1');
    });

    it('names an episode by TMDB, with its picture, else the poster, else its number', async () => {
        await open('serie-lost', [
            episode(1, 1),
            episode(1, 2, { title: 'Lost - S01E02 - Le Pilote' }),
        ]);
        tmdb.set({
            episodes: {
                S01E01: {
                    plot: 'Un avion tombe.',
                    stillUrl: 'https://tmdb/s1e1.jpg',
                    title: 'Pilote',
                },
            },
            posterUrl: 'https://tmdb/lost.jpg',
        });
        await settle();
        const pictures = () =>
            Array.from(page().querySelectorAll('.offline-detail__thumb')).map(
                (thumb) =>
                    thumb.querySelector('img')?.getAttribute('src') ??
                    thumb.textContent?.trim()
            );
        const breaks = async (url: string) => {
            page()
                .querySelector(`.offline-detail__thumb img[src="${url}"]`)
                ?.dispatchEvent(new Event('error'));
            await settle();
        };

        expect(rows()[0]).toContain('S01E01 Pilote Un avion tombe.');
        expect(rows()[1]).toContain('S01E02 Le Pilote');
        expect(pictures()).toEqual([
            'https://tmdb/s1e1.jpg',
            'https://tmdb/lost.jpg',
        ]);
        await breaks('https://tmdb/s1e1.jpg');
        await breaks('https://tmdb/lost.jpg');
        expect(pictures()).toEqual(['01', '02']);
    });

    it('plays by itself when « Play » opened it, once, and closes for another title', async () => {
        router.currentNavigation.mockReturnValue({
            extras: { state: withPlayOnArrival({}) },
        });
        await open('dune', [file('dune'), file('alien', { title: 'Alien' })]);
        expect(player()?.playback()?.streamUrl).toBe('http://pc/dune');

        params.next(convertToParamMap({ key: 'alien' }));
        await settle();
        expect(page().querySelector('h1')?.textContent?.trim()).toBe('Alien');
        expect(player()).toBeUndefined();
    });
});
