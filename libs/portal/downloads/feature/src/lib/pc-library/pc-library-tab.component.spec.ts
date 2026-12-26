import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    type Event as RouterEvent,
    NavigationStart,
    Router,
} from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    CrossPortalSimilarService,
    DownloadsService,
    type SettledDownload,
    TmdbCardPostersService,
} from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import {
    PcLibraryService,
    type PcLibraryTmdbPage,
    PcLibraryTmdbService,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type {
    AuroraPcFilm,
    PcLibraryBridge,
    PcLibraryContents,
    PcLibraryFile,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import type { TmdbCollection } from '@iptvnator/shared/tmdb';
import { AURORA_HIDDEN_TITLES_STORAGE_KEY } from '@iptvnator/shared/interfaces';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import type { Subject } from 'rxjs';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';
import { PcLibrarySagaRowComponent } from './pc-library-saga-row.component';
import { PcLibraryTabComponent } from './pc-library-tab.component';

// The real French texts: the tab is checked as Hugo reads it.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);
const GIB = 1024 ** 3;

const film = (
    id: string,
    title: string,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    id,
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 2 * GIB,
    title,
    ...more,
});
const episode = (
    id: string,
    seriesTitle: string,
    number: number,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile =>
    film(id, `Épisode ${number}`, {
        episode: number,
        kind: 'episode',
        season: 1,
        seriesTitle,
        sizeBytes: GIB,
        ...more,
    });
const place = (positionSeconds: number, at: number) => ({
    at,
    durationSeconds: 6000,
    positionSeconds,
});

const DUNE = film('f-dune', 'Dune', {
    durationSeconds: 9_312,
    place: place(3000, 50),
    year: 2021,
});
const AMELIE = film('f-amelie', 'Amélie', { place: place(6000, 60) });
const ELEPHANT = film('f-elephant', 'Éléphant blanc', {
    posterUrl: 'http://127.0.0.1:1/elephant.jpg',
});
const FILES: readonly PcLibraryFile[] = [
    AMELIE,
    DUNE,
    ELEPHANT,
    // Its first episode watched, the second one waits.
    episode('e-bureau-1', 'Le Bureau', 1, { place: place(6000, 40) }),
    episode('e-bureau-2', 'Le Bureau', 2),
    // Watched to its end.
    episode('e-atypique-1', 'Atypique', 1, { place: place(6000, 30) }),
];
const FOLDER = { missing: false, path: 'D:\\Films' };
const DISK: PcLibraryContents = {
    files: FILES,
    folders: [FOLDER],
    reading: false,
};

/** TMDB's page of a film of the disk, of the saga when it is given one. */
const page = (
    tmdbId: number,
    saga?: PcLibraryTmdbPage['saga']
): PcLibraryTmdbPage => ({ saga, seasons: [], shown: {}, tmdbId });
const part = (
    tmdbId: number,
    title: string,
    year: number | null
): TmdbRecommendation => ({
    posterUrl: `https://image.test/${tmdbId}.jpg`,
    title,
    tmdbId,
    year,
});
const STAR_WARS = { id: 10, name: 'Star Wars - Saga' };
const ALIEN = { id: 20, name: 'Alien - Saga' };
const MATRIX = { id: 30, name: 'Matrix - Saga' };
const GODZILLA = { id: 40, name: 'Godzilla - Saga' };
const SAGA_FILES: readonly PcLibraryFile[] = [
    film('f-jedi', 'Le Retour du Jedi'),
    film('f-star', 'La Guerre des etoiles', {
        posterUrl: 'http://127.0.0.1:1/etoiles.jpg',
    }),
    // The same film, kept twice.
    film('f-star-4k', 'La Guerre des etoiles 4K'),
    film('f-alien', 'Alien'),
    film('f-matrix', 'Matrix'),
    film('f-seul', 'Zodiac'),
];
const SAGA_PAGES: Readonly<Record<string, PcLibraryTmdbPage>> = {
    'f-alien': page(201, ALIEN),
    'f-jedi': page(103, STAR_WARS),
    'f-matrix': page(301, MATRIX),
    'f-seul': page(400),
    'f-star': page(101, STAR_WARS),
    'f-star-4k': page(101, STAR_WARS),
};
const COLLECTIONS: readonly TmdbCollection[] = [
    {
        ...STAR_WARS,
        parts: [
            part(101, 'La Guerre des étoiles', 1977),
            part(102, 'L’Empire contre-attaque', 1980),
            part(103, 'Le Retour du Jedi', 1983),
            part(104, 'La Menace fantôme', 1999),
            part(105, 'Une suite annoncée', null),
            part(106, 'Une suite lointaine', 2999),
        ],
    },
    {
        ...ALIEN,
        parts: [part(201, 'Alien', 1979), part(202, 'Aliens', 1986)],
    },
    {
        ...MATRIX,
        parts: [part(301, 'Matrix', 1999), part(302, 'Matrix Reloaded', 2003)],
    },
    {
        ...GODZILLA,
        parts: [
            part(401, 'Godzilla', 2014),
            part(406, 'Shin Godzilla', 2016),
            part(402, 'Godzilla II Roi des monstres', 2019),
            part(403, 'Godzilla vs Kong', 2021),
            part(404, 'Godzilla, épisode I : Les Origines', 2023),
            part(405, 'Le Nouvel Empire', 2024),
        ],
    },
];
/** TMDB could not tell these: they have no page. */
const UNKNOWN_FILES: readonly PcLibraryFile[] = [
    film('f-nu', 'Godzilla'),
    film('f-un', 'Godzilla 1'),
    film('f-trois', 'Godzilla 3 Le Nouvel Empire'),
    // Another film, by its year.
    film('f-kong', 'Godzilla vs Kong', { year: 1962 }),
];
/** One Aurora downloaded: « Mes fichiers » leaves it to « Sur le disque ». */
const downloaded = (
    id: number,
    title: string,
    more: Partial<SettledDownload> = {}
): SettledDownload => ({
    contentType: 'vod',
    filePath: `D:\\Aurora\\${id}.mkv`,
    id,
    playlistId: 'iptv',
    status: 'completed',
    title,
    xtreamId: 900 + id,
    ...more,
});
const ON_THE_PC: readonly (keyof PcLibraryBridge)[] = [
    'pcLibraryGet',
    'pcLibraryRescan',
    'pcLibraryAddFolder',
    'pcLibraryRemoveFolder',
];

describe('PcLibraryTabComponent, « Mes fichiers »', () => {
    let fixture: ComponentFixture<PcLibraryTabComponent>;
    let contents: ReturnType<typeof signal<PcLibraryContents | null>>;
    let can: Set<keyof PcLibraryBridge>;
    let library: {
        readonly addFolder: jest.Mock;
        readonly load: jest.Mock;
        readonly removeFolder: jest.Mock;
        readonly rescan: jest.Mock;
    };
    let poster: jest.Mock;
    let yearOf: jest.Mock;
    /** What his provider has better than a file: « 4K ». */
    let badge: jest.Mock;
    /** TMDB's answers so far; off, it has no saga to give. */
    const tmdbOn = signal(false);
    const pages = signal<Readonly<Record<string, PcLibraryTmdbPage | null>>>(
        {}
    );
    const collections = signal<readonly TmdbCollection[]>([]);
    /** What Aurora downloaded, read on the PC or by its phone. */
    const downloads = signal<readonly SettledDownload[]>([]);
    const downloadsRead = signal(true);
    const isThePc = signal(true);
    const pcFilms = signal<readonly AuroraPcFilm[]>([]);
    const askFilm = jest.fn();
    /** The titles his accounts have. */
    let inAccounts: ReadonlySet<string>;
    let accounts: {
        readonly buildLink: jest.Mock;
        isAvailable: boolean;
        readonly matchRecommendations: jest.Mock;
    };

    beforeEach(async () => {
        localStorage.clear();
        tmdbOn.set(false);
        pages.set({});
        collections.set([]);
        downloads.set([]);
        downloadsRead.set(true);
        isThePc.set(true);
        pcFilms.set([]);
        askFilm
            .mockReset()
            .mockImplementation(
                ({ key }: PcLibraryTmdbTitle) => pages()[key] ?? null
            );
        inAccounts = new Set(['L’Empire contre-attaque', 'Aliens']);
        accounts = {
            buildLink: jest.fn(({ title }) => ['/account', title]),
            isAvailable: true,
            matchRecommendations: jest.fn(
                async (films: readonly TmdbRecommendation[]) =>
                    films
                        .filter(({ title }) => inAccounts.has(title))
                        .map(({ posterUrl, title, year }) => ({
                            match: { playlistName: 'Mon IPTV' },
                            posterUrl,
                            title,
                            year,
                        }))
            ),
        };
        contents = signal<PcLibraryContents | null>(DISK);
        can = new Set(ON_THE_PC);
        library = {
            addFolder: jest.fn(async () => true),
            load: jest.fn(async () => true),
            removeFolder: jest.fn(async () => true),
            rescan: jest.fn(async () => true),
        };
        poster = jest.fn(() => null);
        yearOf = jest.fn(({ year }: { year?: number }) => year);
        badge = jest.fn(() => null);
        await TestBed.configureTestingModule({
            imports: [
                PcLibraryTabComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: PcLibraryService,
                    useValue: {
                        ...library,
                        can: (what: keyof PcLibraryBridge) => can.has(what),
                        contents,
                    },
                },
                {
                    provide: PcLibraryTmdbService,
                    useValue: {
                        film: askFilm,
                        isEnabled: tmdbOn,
                        known: ({ key }: PcLibraryTmdbTitle) =>
                            pages()[key]?.shown ?? null,
                        poster,
                        saga: ({ id }: { id: number }) =>
                            collections().find((saga) => saga.id === id),
                        waiting: ({ key }: PcLibraryTmdbTitle) =>
                            !(key in pages()),
                        year: yearOf,
                    },
                },
                {
                    provide: PcLibraryBetterQualityService,
                    useValue: { badge },
                },
                { provide: CrossPortalSimilarService, useValue: accounts },
                {
                    provide: DownloadsService,
                    useValue: {
                        hasLoadedDownloads: downloadsRead,
                        isAvailable: isThePc,
                        settledDownloads: downloads,
                    },
                },
                {
                    provide: PcFilmsService,
                    useValue: {
                        films: pcFilms,
                        onChecked: () => () => undefined,
                        refresh: async () => true,
                    },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    });

    afterEach(() => {
        fixture?.destroy();
        window.history.replaceState({}, document.title);
    });

    const open = async () => {
        fixture?.destroy();
        fixture = TestBed.createComponent(PcLibraryTabComponent);
        await fixture.whenStable();
    };
    const show = async (next: PcLibraryContents | null) => {
        contents.set(next);
        await fixture.whenStable();
    };
    const root = () => fixture.nativeElement as HTMLElement;
    const byTestId = (id: string) =>
        root().querySelector<HTMLElement>(`[data-test-id="downloads-${id}"]`);
    const text = (element: Element | null | undefined) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const click = async (id: string) => {
        byTestId(id)?.click();
        await fixture.whenStable();
    };
    const type = async (value: string) => {
        const field = byTestId('files-filter') as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new Event('input'));
        await fixture.whenStable();
    };
    const cards = () => [...root().querySelectorAll<HTMLElement>('mat-card')];
    /** Each card's title, then what its badge says. */
    const titles = () =>
        cards().map((card) =>
            [
                text(card.querySelector('.title')),
                text(card.querySelector('.grid-card-seen')),
                text(card.querySelector('.grid-card-series')),
            ]
                .filter(Boolean)
                .join(' | ')
        );
    const pills = () =>
        [
            ...root().querySelectorAll(
                '[data-test-id^="downloads-files-kind-"]'
            ),
        ].map((pill) => text(pill));

    it('draws the disk’s films as in Films, the started one first, then its series', async () => {
        await open();
        const panel = byTestId('files');
        expect(panel?.getAttribute('role')).toBe('tabpanel');
        expect(panel?.id).toBe('downloads-panel-files');
        expect(panel?.getAttribute('aria-labelledby')).toBe(
            'downloads-tab-files'
        );
        expect(text(byTestId('files-total'))).toBe('9 Go · 6 fichiers');
        expect(pills()).toEqual(['Films 3', 'Séries 2']);

        expect(titles()).toEqual([
            'Dune (2021)',
            'Amélie | Vu',
            'Éléphant blanc',
        ]);
        const bars = cards().map(
            (card) => !!card.querySelector('app-progress-capsule')
        );
        expect(bars).toEqual([true, false, false]);
        // Of no account: nothing to put among his favourites.
        expect(root().querySelector('.grid-card-fav')).toBeNull();

        await click('files-kind-series');
        expect(titles()).toEqual(['Le Bureau | À SUIVRE', 'Atypique | Vu']);
    });

    it('asks TMDB for the drawn films without a picture of their own, by title, year and length, and tells their year', async () => {
        poster.mockImplementation(({ key }: { key: string }) =>
            key === 'f-dune' ? 'https://image.test/dune.jpg' : null
        );
        yearOf.mockImplementation(({ key }: { key: string }) =>
            key === 'f-dune' ? 2020 : 2001
        );
        const byNameAlone = jest.spyOn(
            TestBed.inject(TmdbCardPostersService),
            'posterOf'
        );
        await open();
        // « Amélie » keeps its letters: a name alone may be another film's.
        expect(byNameAlone).not.toHaveBeenCalled();
        const images = cards().map((card) =>
            card.querySelector('img')?.getAttribute('src')
        );
        expect(images).toEqual([
            'https://image.test/dune.jpg',
            undefined,
            'http://127.0.0.1:1/elephant.jpg',
        ]);
        expect(poster).toHaveBeenCalledWith({
            durationSeconds: 9_312,
            key: 'f-dune',
            kind: 'film',
            title: 'Dune',
            year: 2021,
        });
        expect(
            new Set(poster.mock.calls.map(([{ key }]) => key as string))
        ).toEqual(new Set(['f-dune', 'f-amelie']));
        expect(titles()).toEqual([
            'Dune (2020)',
            'Amélie (2001) | Vu',
            'Éléphant blanc',
        ]);

        // A better picture is looked for under TMDB's name, so once it has
        // answered; the film with a picture of its own asks it nothing.
        const looked = () => badge.mock.calls.map(([{ key }]) => key as string);
        expect(new Set(looked())).toEqual(new Set(['f-elephant']));
        badge.mockImplementation(({ key }: { key: string }) =>
            key === 'f-dune' ? '4K' : null
        );
        const shown = { title: 'Dune : Première partie', tmdbId: 438631 };
        pages.set({
            'f-amelie': null,
            'f-dune': { ...page(438631), shown },
        });
        await fixture.whenStable();
        expect(badge).toHaveBeenCalledWith(
            expect.objectContaining({ key: 'f-dune' }),
            shown
        );
        expect(new Set(looked())).toEqual(
            new Set(['f-elephant', 'f-amelie', 'f-dune'])
        );
        const offered = () =>
            cards().map((card) => text(card.querySelector('.grid-card-tags')));
        expect(offered()).toEqual(['4K dispo', '', '']);

        badge.mockClear();
        await click('files-kind-series');
        expect(cards()).toHaveLength(2);
        expect(badge).not.toHaveBeenCalled();
    });

    it('finds a title without its accents, in both kinds, and says when nothing has that name', async () => {
        await open();
        await type('elephant');
        expect(titles()).toEqual(['Éléphant blanc']);
        expect(pills()).toEqual(['Films 1', 'Séries 0']);

        await click('files-kind-series');
        expect(cards()).toEqual([]);
        expect(text(byTestId('files-no-match'))).toBe(
            'Rien ne s’appelle « elephant » ici.'
        );

        byTestId('files-filter')?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape' })
        );
        await fixture.whenStable();
        expect(titles()).toHaveLength(2);

        await show({ ...DISK, files: [DUNE] });
        expect(text(byTestId('files-no-match'))).toBe(
            'Rien de cette sorte sur le disque.'
        );
    });

    it('opens on the series when the disk has no film', async () => {
        contents.set({ ...DISK, files: FILES.slice(3) });
        await open();
        expect(titles()).toHaveLength(2);
        expect(
            byTestId('files-kind-series')?.getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('opens a card’s own sheet, with the way back', async () => {
        await open();
        const router = TestBed.inject(Router);
        const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
        cards()[0].click();
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'downloads', 'files', 'f-dune'],
            { state: { returnUrl: router.url } }
        );
    });

    it('is found again as it was left by a Back, and new at a new visit', async () => {
        window.history.replaceState({ navigationId: 7 }, document.title);
        await open();
        expect(
            root().querySelector(
                'app-grid-list[data-workspace-scroll-key="downloads-files"]'
            )
        ).not.toBeNull();
        await click('files-kind-series');
        await type('bureau');
        (TestBed.inject(Router).events as Subject<RouterEvent>).next(
            new NavigationStart(8, '/workspace/downloads/files/serie-le-bureau')
        );

        await open();
        expect(titles()).toEqual(['Le Bureau | À SUIVRE']);
        expect((byTestId('files-filter') as HTMLInputElement).value).toBe(
            'bureau'
        );

        window.history.replaceState({ navigationId: 9 }, document.title);
        await open();
        expect(titles()).toHaveLength(3);
    });

    describe('« Sagas »', () => {
        const rows = () => [
            ...root().querySelectorAll<HTMLElement>(
                '[data-test-id="downloads-files-saga"]'
            ),
        ];
        const films = (row: Element) => [
            ...row.querySelectorAll<HTMLElement>('.similar-card'),
        ];
        /** The films of a row, and where each one is. */
        const said = (row: Element) =>
            films(row).map((card) =>
                [
                    text(card.querySelector('.similar-card__title')),
                    text(card.querySelector('.similar-card__where')),
                ]
                    .filter(Boolean)
                    .join(' | ')
            );
        /** Each saga's name, then its films. */
        const sagas = () =>
            rows().map((row) => [
                text(row.querySelector('h2, h3, [class*="header__title"]')),
                ...said(row),
            ]);
        const settle = async (
            shown: ComponentFixture<unknown> = fixture
        ): Promise<void> => {
            for (let turn = 0; turn < 4; turn += 1) {
                await new Promise((resolve) => setTimeout(resolve));
                await shown.whenStable();
            }
        };
        const openSagas = async () => {
            contents.set({ ...DISK, files: SAGA_FILES });
            tmdbOn.set(true);
            await open();
            await click('files-kind-sagas');
            await settle();
        };
        const answerAll = async () => {
            pages.set(SAGA_PAGES);
            collections.set(COLLECTIONS);
            await settle();
        };
        const ALL = [
            ['Alien', 'Alien', 'Aliens | Dans ton IPTV'],
            [
                'Star Wars',
                'La Guerre des étoiles',
                'L’Empire contre-attaque | Dans ton IPTV',
                'Le Retour du Jedi',
                'La Menace fantôme | Pas dans ton IPTV',
            ],
        ];

        it('puts his films by saga, in the order they came out, with the ones he can still get', async () => {
            await openSagas();
            expect(pills()).toEqual(['Films 6', 'Sagas', 'Séries 0']);
            expect(text(byTestId('files-message'))).toBe(
                'Aurora range tes films par saga…'
            );

            // A film not told yet may be the one that seems to be missing.
            const { 'f-seul': last, ...others } = SAGA_PAGES;
            pages.set(others);
            collections.set(COLLECTIONS);
            await settle();
            expect(sagas()).toEqual([
                [
                    'Star Wars',
                    'La Guerre des étoiles',
                    'L’Empire contre-attaque',
                    'Le Retour du Jedi',
                    'La Menace fantôme',
                ],
            ]);
            expect(accounts.matchRecommendations).not.toHaveBeenCalled();
            expect(text(byTestId('files-status'))).toBe(
                'Aurora range tes films par saga…'
            );

            pages.set({ ...others, 'f-seul': last });
            await settle();
            // « Matrix »: one film, and nothing to add to it.
            expect(sagas()).toEqual(ALL);
            expect(text(byTestId('files-status'))).toBe('');
            // Each saga apart, whole, once: a search has its limits.
            expect(
                accounts.matchRecommendations.mock.calls.map(
                    ([missing, type, { limit }]) => [
                        missing.map(({ tmdbId }: TmdbRecommendation) => tmdbId),
                        type,
                        limit,
                    ]
                )
            ).toEqual([
                [[202], 'movie', 1],
                [[102, 104], 'movie', 2],
                [[302], 'movie', 1],
            ]);
            // The picture beside his file, else TMDB's.
            expect(
                films(rows()[1]).map((card) =>
                    card.querySelector('img')?.getAttribute('src')
                )
            ).toEqual([
                'http://127.0.0.1:1/etoiles.jpg',
                ...[102, 103, 104].map((id) => `https://image.test/${id}.jpg`),
            ]);

            // Those that a film without a page may be: he may have them.
            const told = [
                film('f-roi', 'Godzilla 2'),
                film('f-shin', 'Shin Godzilla'),
            ];
            const late = film('f-tard', 'Zodiac');
            inAccounts = new Set(['Godzilla', 'Godzilla vs Kong']);
            pages.set({
                'f-roi': page(402, GODZILLA),
                'f-shin': page(406, GODZILLA),
                ...Object.fromEntries(
                    UNKNOWN_FILES.map(({ id }) => [id, null])
                ),
            });
            await show({ ...DISK, files: told });
            await settle();
            expect(sagas()).toEqual([
                [
                    'Godzilla',
                    'Godzilla | Dans ton IPTV',
                    'Shin Godzilla',
                    'Godzilla II Roi des monstres',
                    'Godzilla vs Kong | Dans ton IPTV',
                    'Godzilla, épisode I : Les Origines | Pas dans ton IPTV',
                    'Le Nouvel Empire | Pas dans ton IPTV',
                ],
            ]);
            // Not shown at any time, nor before the last film is told: a card
            // that leaves moves the others.
            await show({ ...DISK, files: [...told, ...UNKNOWN_FILES, late] });
            await settle();
            const shown = [
                'Godzilla',
                'Shin Godzilla',
                'Godzilla II Roi des monstres',
            ];
            expect(sagas()).toEqual([[...shown, 'Godzilla vs Kong']]);
            pages.update((some) => ({ ...some, 'f-tard': page(400) }));
            await settle();
            expect(sagas()).toEqual([
                [...shown, 'Godzilla vs Kong | Dans ton IPTV'],
            ]);
        });

        it('opens his film’s sheet, or the one of his account, and nothing for a film nobody has', async () => {
            await openSagas();
            await answerAll();
            const router = TestBed.inject(Router);
            const navigate = jest
                .spyOn(router, 'navigate')
                .mockResolvedValue(true);
            const [own, offered, , absent] = films(rows()[1]);
            own.click();
            offered.click();
            absent.click();
            expect(navigate.mock.calls).toEqual([
                [
                    ['/workspace', 'downloads', 'files', 'f-star'],
                    { state: { returnUrl: router.url } },
                ],
                [['/account', 'L’Empire contre-attaque']],
            ]);
            expect(absent.getAttribute('aria-disabled')).toBe('true');
            expect(offered.title).toBe('L’Empire contre-attaque — Mon IPTV');
        });

        it('counts the films Aurora downloaded, once their list is read, and opens their own sheet', async () => {
            const poster = 'https://iptv.test/empire.jpg';
            downloads.set([
                downloaded(20, 'FR - L’Empire contre-attaque (1980) [4K]', {
                    keptImages: { [poster]: 'http://127.0.0.1:1/empire.jpg' },
                    metadataSnapshot: { tmdbId: 102, year: 1980 },
                    posterUrl: poster,
                }),
                // The only one of its saga, with another to get.
                downloaded(21, 'Godzilla (2014)'),
                // No film of his: an episode, one on its way, one deleted.
                downloaded(22, 'Aliens', { contentType: 'episode' }),
                downloaded(23, 'Aliens', { status: 'downloading' }),
                downloaded(24, 'Aliens', { fileAvailability: 'missing' }),
            ]);
            downloadsRead.set(false);
            inAccounts = new Set([...inAccounts, 'Godzilla vs Kong']);
            await openSagas();
            pages.set({
                ...SAGA_PAGES,
                'aurora-20': page(102, STAR_WARS),
                'aurora-21': page(401, GODZILLA),
            });
            collections.set(COLLECTIONS);
            await settle();
            expect(accounts.matchRecommendations).not.toHaveBeenCalled();

            downloadsRead.set(true);
            await settle();
            const [alien, godzilla, starWars] = sagas();
            expect(alien).toEqual(ALL[0]);
            expect(godzilla.slice(0, 2)).toEqual(['Godzilla', 'Godzilla']);
            expect(godzilla).toContain('Godzilla vs Kong | Dans ton IPTV');
            expect(starWars).toEqual([
                'Star Wars',
                'La Guerre des étoiles',
                'L’Empire contre-attaque',
                'Le Retour du Jedi',
                'La Menace fantôme | Pas dans ton IPTV',
            ]);
            // Asked by the number of its sheet, else by its bare name.
            const asked = askFilm.mock.calls.map(([title]) => title);
            expect(asked).toContainEqual({
                key: 'aurora-20',
                kind: 'film',
                title: 'L’Empire contre-attaque',
                tmdbId: 102,
                year: 1980,
            });
            expect(asked).toContainEqual({
                key: 'aurora-21',
                kind: 'film',
                title: 'Godzilla',
                year: 2014,
            });

            const router = TestBed.inject(Router);
            const navigate = jest
                .spyOn(router, 'navigate')
                .mockResolvedValue(true);
            const own = films(rows()[2])[1];
            expect(own.querySelector('img')?.getAttribute('src')).toBe(
                'http://127.0.0.1:1/empire.jpg'
            );
            own.click();
            expect(navigate.mock.calls).toEqual([
                [
                    ['/workspace', 'downloads', '20'],
                    { state: { returnUrl: router.url } },
                ],
            ]);
        });

        it('counts on its phone the films its PC downloaded, played from their account’s sheet', async () => {
            isThePc.set(false);
            downloadsRead.set(false);
            const onItsPc: AuroraPcFilm = {
                categoryId: 7,
                contentType: 'vod',
                id: 20,
                playlistId: 'iptv',
                title: 'L’Empire contre-attaque (1980)',
                xtreamId: 920,
            };
            pcFilms.set([
                onItsPc,
                { ...onItsPc, contentType: 'episode', id: 21 },
            ]);
            await openSagas();
            pages.set({ ...SAGA_PAGES, 'aurora-20': page(102, STAR_WARS) });
            collections.set(COLLECTIONS);
            await settle();
            // Its list is read, and an episode is no film of his.
            expect(sagas()[0]).toEqual(ALL[0]);
            expect(sagas()[1][2]).toBe('L’Empire contre-attaque');
            const router = TestBed.inject(Router);
            const navigate = jest
                .spyOn(router, 'navigate')
                .mockResolvedValue(true);
            films(rows()[1])[1].click();
            expect(navigate.mock.calls[0][0]).toEqual([
                '/workspace',
                'xtreams',
                'iptv',
                'vod',
                '7',
                '920',
            ]);
        });

        it('ends the sheet of a film Aurora downloaded on its saga, once « Mes fichiers » is read', async () => {
            downloads.set([downloaded(20, 'L’Empire contre-attaque (1980)')]);
            pages.set({ ...SAGA_PAGES, 'aurora-20': page(102, STAR_WARS) });
            collections.set(COLLECTIONS);
            inAccounts = new Set([
                'La Guerre des étoiles',
                'La Menace fantôme',
            ]);
            // His sheet is opened first, straight after the start.
            contents.set(null);
            const row = TestBed.createComponent(PcLibrarySagaRowComponent);
            row.componentRef.setInput('filmKey', 'aurora-20');
            await settle(row);
            expect(library.load).toHaveBeenCalledTimes(1);
            expect(said(row.nativeElement)).toEqual([]);
            expect(accounts.matchRecommendations).not.toHaveBeenCalled();

            contents.set({ ...DISK, files: SAGA_FILES });
            await settle(row);
            expect(said(row.nativeElement)).toEqual([
                'La Guerre des étoiles',
                'Le Retour du Jedi',
                'La Menace fantôme | Dans ton IPTV',
            ]);
            row.destroy();
        });

        it('proposes no film hidden by hand, and finds a saga by its name or a film', async () => {
            localStorage.setItem(
                AURORA_HIDDEN_TITLES_STORAGE_KEY,
                JSON.stringify([
                    { name: 'FR - Aliens (1986)', type: 'vod' },
                    { name: 'FR - La Menace fantôme (2012)', type: 'vod' },
                ])
            );
            await openSagas();
            await answerAll();
            // Another film of that name, of another year, is not the hidden one.
            expect(sagas()).toEqual([ALL[1]]);
            await type('star wars');
            expect(sagas()).toHaveLength(1);
            await type('empire');
            expect(sagas()).toHaveLength(1);
            await type('dune');
            expect(text(byTestId('files-no-match'))).toBe(
                'Rien ne s’appelle « dune » ici.'
            );
        });

        it('says nothing of what is missing where no account can be searched, and leaves with TMDB', async () => {
            accounts.isAvailable = false;
            await openSagas();
            await answerAll();
            expect(sagas()).toEqual([
                ['Star Wars', 'La Guerre des étoiles', 'Le Retour du Jedi'],
            ]);
            expect(text(byTestId('files-status'))).toBe('');

            await show({ ...DISK, files: SAGA_FILES.slice(3) });
            expect(text(byTestId('files-message'))).toBe(
                'Aucun de tes films ne fait partie d’une saga à compléter.'
            );
            tmdbOn.set(false);
            await fixture.whenStable();
            expect(pills()).toEqual(['Films 3', 'Séries 0']);
            expect(titles()).toEqual(['Alien', 'Matrix', 'Zodiac']);
        });
    });

    it('reads the disk again when he comes back to the window, until it is left', async () => {
        await open();
        expect(library.load).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('focus'));
        expect(library.load).toHaveBeenCalledTimes(2);
        fixture.destroy();
        window.dispatchEvent(new Event('focus'));
        expect(library.load).toHaveBeenCalledTimes(2);
    });

    it('explains itself with no folder, and adds the one he chooses, once', async () => {
        contents.set({ files: [], folders: [], reading: false });
        await open();
        const empty = byTestId('files-no-folder');
        expect(text(empty?.querySelector('h2'))).toBe(
            'Les films et séries déjà sur ton PC'
        );
        expect(text(empty)).toContain('Elle ne change aucun fichier.');
        expect(byTestId('files-kinds')).toBeNull();

        // Windows' dialog stays open: one is enough.
        let answer: (added: boolean) => void = () => undefined;
        library.addFolder.mockReturnValue(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        await click('files-add');
        const add = byTestId('files-add') as HTMLButtonElement;
        expect(add.disabled).toBe(true);
        add.dispatchEvent(new Event('click'));
        expect(library.addFolder).toHaveBeenCalledTimes(1);

        await show({ files: [], folders: [FOLDER], reading: true });
        expect(text(byTestId('files-message'))).toBe(
            'Aurora lit tes dossiers…'
        );
        contents.set(DISK);
        answer(true);
        await fixture.whenStable();
        expect(titles()).toHaveLength(3);
        expect((byTestId('files-add') as HTMLButtonElement).disabled).toBe(
            false
        );
        expect(text(byTestId('files-status'))).toBe('');
    });

    it('lists his folders, says the unplugged one, and removes one from the list', async () => {
        contents.set({
            ...DISK,
            folders: [FOLDER, { missing: true, path: 'E:\\Séries' }],
        });
        await open();
        const folders = [
            ...(byTestId('files-folders')?.querySelectorAll('li') ?? []),
        ];
        expect(folders.map((folder) => text(folder))).toEqual([
            'D:\\Films',
            'E:\\Séries introuvable (disque débranché ?)',
        ]);
        const remove = folders[1].querySelector('button');
        expect(remove?.getAttribute('aria-label')).toBe(
            'Ôter E:\\Séries de la liste'
        );
        library.removeFolder.mockResolvedValue(false);
        remove?.click();
        await fixture.whenStable();
        expect(library.removeFolder).toHaveBeenCalledWith('E:\\Séries');
        // Refused: it says so, and what was read stays.
        expect(text(byTestId('files-status'))).toBe(
            'Aurora n’a pas pu lire tes dossiers.'
        );
        expect(titles()).toHaveLength(3);
    });

    it('rescans the disk, and says it was checked only when it was', async () => {
        await open();
        const rescanned = async () => {
            byTestId('files-rescan')?.click();
            await fixture.whenStable();
            expect(text(byTestId('files-rescan'))).toBe('Analyse…');
            // « Analyse… » stays long enough to be read (`library-rescan.ts`).
            await new Promise((resolve) => setTimeout(resolve, 650));
            await fixture.whenStable();
            expect(text(byTestId('files-rescan'))).toBe('Rescanner');
            return text(byTestId('files-status'));
        };
        expect(await rescanned()).toBe('Fichiers vérifiés');
        library.rescan.mockResolvedValue(false);
        expect(await rescanned()).toBe('Aurora n’a pas pu lire tes dossiers.');
    });

    it.each<[string, PcLibraryContents | null, boolean, string]>([
        [
            'the PC did not answer',
            null,
            false,
            'Aurora n’a pas pu lire tes dossiers.',
        ],
        [
            'every disk is unplugged',
            {
                files: [],
                folders: [{ missing: true, path: 'E:\\Films' }],
                reading: false,
            },
            true,
            'Tes dossiers sont introuvables. Rebranche ton disque, puis touche « Rescanner ».',
        ],
        [
            'the folders hold no film',
            { files: [], folders: [FOLDER], reading: false },
            true,
            'Aucun film ni aucune série dans tes dossiers.',
        ],
    ])('says it when %s', async (_, disk, answered, said) => {
        contents.set(disk);
        library.load.mockResolvedValue(answered);
        await open();
        expect(text(byTestId('files-message'))).toBe(said);
        expect(cards()).toEqual([]);
    });

    it('shows its phone the same titles, and nothing to choose there', async () => {
        can = new Set(['pcLibraryGet']);
        contents.set({ files: [], folders: [], reading: false });
        await open();
        expect(text(byTestId('files-message'))).toBe(
            'Rien à regarder ici pour l’instant. Sur ton PC, ouvre Téléchargements, « Mes fichiers », et ajoute un dossier.'
        );
        await show({ ...DISK, folders: [] });
        expect(titles()).toHaveLength(3);
        for (const id of ['files-add', 'files-rescan', 'files-folders']) {
            expect(byTestId(id)).toBeNull();
        }

        // Upright, its cards draw no quality: none is looked for.
        pages.set({ 'f-amelie': null, 'f-dune': null });
        await fixture.whenStable();
        expect(badge).toHaveBeenCalled();
        const { matchMedia } = window;
        window.matchMedia = ((media: string) => ({
            addEventListener: jest.fn(),
            matches: media === PHONE_UPRIGHT_MEDIA,
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
        try {
            badge.mockClear();
            await open();
            expect(titles()).toHaveLength(3);
            expect(badge).not.toHaveBeenCalled();
        } finally {
            // jsdom has none: left there undefined, the next test's cards
            // would find it and call it.
            if (matchMedia) window.matchMedia = matchMedia;
            else delete (window as { matchMedia?: unknown }).matchMedia;
        }
    });
});
