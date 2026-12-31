import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from './download-library.viewmodel';
import { DownloadLibraryComponent } from './download-library.component';

const ROOT = process.cwd();
const { compile } = createRequire(
    join(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const TRANSLATIONS = {
    DOWNLOADS: {
        ARTWORK_UNAVAILABLE: 'Artwork unavailable',
        COPY_URL: 'Copy download URL',
        EPISODE: 'Episode',
        EPISODE_COUNT_ONE: '1 episode',
        EPISODE_COUNT_OTHER: '{{count}} episodes',
        MORE_ACTIONS: 'More actions',
        MOVIE: 'Movie',
        OFFLINE: 'Offline',
        OPEN_ARTWORK: 'Open details: {{title}} artwork',
        OPEN_DETAILS: 'Open details',
        OPEN_EPISODES: 'Open downloaded episodes',
        PLAY: 'Play',
        REMOVE_FROM_DISK: 'Remove from disk',
        REMOVE_FROM_MANAGER: 'Remove from manager',
        REVEAL: 'Show in folder',
        SEASON: 'Season {{season}}',
        SEASON_RANGE: 'Seasons {{first}}–{{last}}',
        SERIES: 'Series',
        LIBRARY: {
            CELLS: 'Season {{season}}: episodes {{list}} on disk',
            GROUP: {
                SERIES: 'Series',
                MOVIES: 'Movies',
                REPLAYS: 'TV archives',
            },
        },
        THROUGHPUT: {
            UNIT: { B: 'B', KB: 'KB', MB: 'MB', GB: 'GB', TB: 'TB' },
        },
    },
    PORTALS: {
        MULTI_SOURCE: {
            SOURCE: 'Source',
        },
    },
};

function item(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 1,
        playlistId: 'playlist-a',
        xtreamId: 101,
        contentType: 'vod',
        title: 'Download',
        url: 'https://media.example.test/download',
        status: 'completed',
        bytesDownloaded: 2_500_000,
        ...overrides,
    };
}

const MOVIE = item({
    id: 9,
    title: 'Moonrise',
    posterUrl: 'https://media.example.test/moonrise.jpg',
});
const SERIES_MEMBERS = [
    item({
        id: 11,
        xtreamId: 201,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 1,
        episodeNumber: 2,
        title: 'Northwind - S01E02 - Harbour',
    }),
    item({
        id: 12,
        xtreamId: 202,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 1,
        episodeNumber: 5,
        title: 'Northwind - S01E05 - Crossing',
    }),
    item({
        id: 13,
        xtreamId: 203,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 2,
        episodeNumber: 1,
        title: 'Northwind - S02E01 - Return',
    }),
] as const;
const SERIES: DownloadSeriesCardViewModel = {
    kind: 'series',
    key: 'series:playlist-a:77',
    representative: SERIES_MEMBERS[2],
    members: SERIES_MEMBERS,
    seriesXtreamId: 77,
    title: 'Northwind',
    posterUrl: 'https://media.example.test/northwind.jpg',
    newestTimestamp: 3,
    sourceName: 'Living room',
    trackedBytes: 7_500_000,
    firstSeason: 1,
    lastSeason: 2,
};
const FALLBACK_EPISODE = item({
    id: 21,
    xtreamId: 301,
    contentType: 'episode',
    seriesXtreamId: undefined,
    seasonNumber: 2,
    episodeNumber: 4,
    title: 'Legacy episode',
    posterUrl: 'https://media.example.test/broken.jpg',
});
const ENTITIES: readonly DownloadLibraryEntity[] = [
    {
        kind: 'movie',
        key: 'movie:9',
        item: MOVIE,
        newestTimestamp: 4,
        sourceName: 'Cinema',
        trackedBytes: 2_500_000,
    },
    SERIES,
    {
        kind: 'episode',
        key: 'episode:21',
        item: FALLBACK_EPISODE,
        newestTimestamp: 2,
        sourceName: 'Archive',
        trackedBytes: 2_500_000,
        episodeLabel: 'S02E04',
    },
];

describe('DownloadLibraryComponent', () => {
    let fixture: ComponentFixture<DownloadLibraryComponent>;
    let component: DownloadLibraryComponent;

    it('plays an archive card locally instead of opening provider details', async () => {
        const archive = item({
            contentType: 'catchup',
            catchup: {
                channelName: 'News TV',
                startTimestamp: 1788800000,
                stopTimestamp: 1788803600,
            },
        });
        fixture.componentRef.setInput('entities', [
            {
                kind: 'catchup',
                key: 'catchup:1',
                item: archive,
                newestTimestamp: 0,
                sourceName: 'Source',
                trackedBytes: 0,
            },
        ]);
        await fixture.whenStable();
        const actions = jest.fn(),
            open = jest.fn();
        component.itemAction.subscribe(actions);
        component.openRequested.subscribe(open);
        fixture.nativeElement
            .querySelector('.download-library__title-button')
            .click();
        expect(actions).toHaveBeenCalledWith({ type: 'play', item: archive });
        expect(open).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('News TV');
    });

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadLibraryComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        TestBed.inject(TranslateService).setTranslation('en', TRANSLATIONS);
        TestBed.inject(TranslateService).use('en');
        fixture = TestBed.createComponent(DownloadLibraryComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
    });

    afterEach(() => {
        document
            .querySelectorAll('.cdk-overlay-container')
            .forEach((element) => element.remove());
    });

    function byTestId(testId: string): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="${testId}"]`
        ) as HTMLElement | null;
        if (!element) {
            throw new Error(`Missing element: ${testId}`);
        }
        return element;
    }

    function button(container: ParentNode, label: string): HTMLButtonElement {
        const element = Array.from(container.querySelectorAll('button')).find(
            (candidate) => candidate.getAttribute('aria-label') === label
        );
        if (!element) {
            throw new Error(`Missing button: ${label}`);
        }
        return element as HTMLButtonElement;
    }

    async function click(element: HTMLElement): Promise<void> {
        element.click();
        await fixture.whenStable();
    }

    async function clickMenuAction(
        card: HTMLElement,
        triggerLabel: string,
        actionLabel: string
    ): Promise<void> {
        await click(button(card, triggerLabel));
        await click(button(document, actionLabel));
    }

    it('renders movie, grouped-series, and fallback-episode identities', () => {
        const section = byTestId('downloads-library-section');
        // Named by its tab, in the page's head.
        expect(section.getAttribute('aria-labelledby')).toBe(
            'downloads-tab-disk'
        );
        const movieCard = byTestId('download-library-movie-9');
        const seriesCard = byTestId('download-library-series-playlist-a-77');
        const fallbackEpisodeCard = byTestId('download-library-episode-21');

        expect(movieCard.getAttribute('data-test-id')).toBe(
            'download-library-movie-9'
        );
        expect(movieCard.textContent).toContain('Moonrise');
        expect(seriesCard.textContent).toContain('3 episodes');
        expect(seriesCard.textContent).toContain('Seasons 1–2');
        expect(fallbackEpisodeCard.textContent).toContain('S02E04');
        // The kind is the group's heading now, not a badge on the poster.
        expect(
            byTestId('downloads-library-group-series').contains(
                fallbackEpisodeCard
            )
        ).toBe(true);
    });

    it('keeps ready cards free of source and toolbar chrome, with the size the mock-up puts on them', () => {
        const section = byTestId('downloads-library-section');
        const movieCard = byTestId('download-library-movie-9');
        const seriesCard = byTestId('download-library-series-playlist-a-77');
        const episodeCard = byTestId('download-library-episode-21');

        expect(section.textContent).not.toContain('Offline');
        expect(movieCard.textContent).not.toContain('Cinema');
        expect(seriesCard.textContent).not.toContain('Living room');
        expect(episodeCard.textContent).not.toContain('Archive');
        expect(
            movieCard
                .querySelector('[data-test-id="download-library-size"]')
                ?.textContent?.trim()
        ).toBe('2.4 MB');
        expect(
            seriesCard
                .querySelector('[data-test-id="download-library-size"]')
                ?.textContent?.trim()
        ).toBe('7.2 MB');
        expect(
            movieCard.querySelector('.download-library__actions')
        ).toBeNull();
        expect(
            Array.from(movieCard.querySelectorAll('button')).find(
                (candidate) =>
                    candidate.getAttribute('aria-label') === 'Play: Moonrise'
            )
        ).toBeUndefined();
    });

    it('has no head of its own: the tab holds the title, the total, the filter and « Rescan »', () => {
        const root = fixture.nativeElement as HTMLElement;

        expect(root.querySelector('header, h1, h2, input')).toBeNull();
        expect(root.textContent).not.toContain('5 files');
        expect(testIds('[data-test-id^="downloads-library-"]')).toEqual([
            'downloads-library-section',
            'downloads-library-space',
            'downloads-library-space-movies',
            'downloads-library-space-series',
            'downloads-library-group-series',
            'downloads-library-group-movies',
        ]);
    });

    it('puts the movie source ahead of its ordered overflow commands', async () => {
        // Built at the click, a film's menu and a series' one: the library
        // built one per card.
        const icons = jest.spyOn(
            TestBed.inject(MatIconRegistry),
            'getNamedSvgIcon'
        );
        fixture.componentRef.setInput('entities', []);
        await fixture.whenStable();
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
        expect(icons).toHaveBeenCalledWith('more_vert', '');
        expect(icons).not.toHaveBeenCalledWith('content_copy', '');
        expect(icons).not.toHaveBeenCalledWith('video_library', '');
        const card = byTestId('download-library-movie-9');

        await click(button(card, 'More actions: Moonrise'));
        expect(icons).toHaveBeenCalledWith('content_copy', '');

        const header = document.querySelector<HTMLElement>(
            '.download-source-menu-header'
        );
        const play = button(document, 'Play: Moonrise');
        const reveal = button(document, 'Show in folder: Moonrise');
        const copy = button(document, 'Copy download URL: Moonrise');
        const remove = button(document, 'Remove from disk: Moonrise');
        expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Source Cinema'
        );
        expect(
            header &&
                header.compareDocumentPosition(play) &
                    Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            play.compareDocumentPosition(reveal) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            reveal.compareDocumentPosition(copy) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            copy.compareDocumentPosition(remove) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('opens downloaded episodes from the series overflow without a file action', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const episodeGroups: DownloadSeriesCardViewModel[] = [];
        const actions: unknown[] = [];
        component.episodesOpened.subscribe((group) =>
            episodeGroups.push(group)
        );
        component.itemAction.subscribe((action) => actions.push(action));

        await click(button(card, 'More actions: Northwind'));

        const header = document.querySelector<HTMLElement>(
            '.download-source-menu-header'
        );
        expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Source Living room'
        );
        await click(button(document, 'Open downloaded episodes: Northwind'));

        expect(episodeGroups).toEqual([SERIES]);
        expect(actions).toEqual([]);
    });

    it('omits the named library section when no completed entity is visible', async () => {
        fixture.componentRef.setInput('entities', []);
        await fixture.whenStable();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-library-section"]'
            )
        ).toBeNull();
    });

    it('uses a singular episode count for a one-file series group', async () => {
        fixture.componentRef.setInput('entities', [
            {
                ...SERIES,
                members: [SERIES_MEMBERS[0]],
                representative: SERIES_MEMBERS[0],
            },
        ]);
        await fixture.whenStable();

        expect(
            byTestId('download-library-series-playlist-a-77').textContent
        ).toContain('1 episode');
    });

    it('opens movie details from artwork and title without playing locally', async () => {
        const card = byTestId('download-library-movie-9');
        const opened: DownloadItem[] = [];
        const actions: unknown[] = [];
        component.openRequested.subscribe((selected) => opened.push(selected));
        component.itemAction.subscribe((action) => actions.push(action));

        await click(button(card, 'Open details: Moonrise artwork'));
        await click(button(card, 'Open details: Moonrise'));

        expect(opened).toEqual([MOVIE, MOVIE]);
        expect(actions).toEqual([]);
    });

    it('opens orphaned movie details without source-dependent disabled semantics', async () => {
        const card = byTestId('download-library-movie-9');
        const artwork = button(card, 'Open details: Moonrise artwork');
        const title = button(card, 'Open details: Moonrise');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((item) => opened.push(item));

        expect(artwork.disabled).toBe(false);
        expect(title.disabled).toBe(false);
        expect(artwork.getAttribute('aria-disabled')).toBeNull();
        expect(title.getAttribute('aria-disabled')).toBeNull();

        await click(artwork);
        await click(title);
        expect(opened).toEqual([MOVIE, MOVIE]);
    });

    it('keeps every movie file command local behind the overflow menu', async () => {
        const card = byTestId('download-library-movie-9');
        const actions: unknown[] = [];
        component.itemAction.subscribe((action) => actions.push(action));

        await clickMenuAction(card, 'More actions: Moonrise', 'Play: Moonrise');
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Show in folder: Moonrise'
        );
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Copy download URL: Moonrise'
        );
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Remove from disk: Moonrise'
        );

        expect(actions).toEqual([
            { type: 'play', item: MOVIE },
            { type: 'reveal', item: MOVIE },
            { type: 'copy-url', item: MOVIE },
            { type: 'remove', item: MOVIE },
        ]);
    });

    it('shows no folder on the phone, which has none (6.3)', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            fixture = TestBed.createComponent(DownloadLibraryComponent);
            fixture.componentRef.setInput('entities', ENTITIES);
            await fixture.whenStable();
            await click(
                button(
                    byTestId('download-library-movie-9'),
                    'More actions: Moonrise'
                )
            );
            expect(
                Array.from(
                    document.querySelectorAll('[role="menuitem"]'),
                    (choice) => choice.getAttribute('aria-label')
                )
            ).toEqual([
                'Play: Moonrise',
                'Copy download URL: Moonrise',
                'Remove from disk: Moonrise',
            ]);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('opens grouped-series details from both real navigation buttons', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((selected) => opened.push(selected));

        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        expect(artwork.tagName).toBe('BUTTON');
        expect(title.tagName).toBe('BUTTON');

        artwork.focus();
        expect(document.activeElement).toBe(artwork);
        await click(artwork);
        await click(title);

        expect(opened).toEqual([SERIES.representative, SERIES.representative]);
    });

    it('disables pending grouped-series navigation, its count control still opening the downloaded episodes', async () => {
        fixture.componentRef.setInput(
            'pendingIds',
            new Set([SERIES.representative.id])
        );
        await fixture.whenStable();
        const card = byTestId('download-library-series-playlist-a-77');
        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        const episodes = button(card, 'Open downloaded episodes: Northwind');
        const opened: DownloadItem[] = [];
        const episodeGroups: DownloadSeriesCardViewModel[] = [];
        component.openRequested.subscribe((item) => opened.push(item));
        component.episodesOpened.subscribe((group) =>
            episodeGroups.push(group)
        );

        expect(artwork.disabled).toBe(true);
        expect(title.disabled).toBe(true);
        expect(episodes.disabled).toBe(false);

        artwork.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        title.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await fixture.whenStable();
        expect(opened).toEqual([]);

        await click(
            button(
                byTestId('download-library-movie-9'),
                'Open details: Moonrise artwork'
            )
        );
        expect(opened).toEqual([MOVIE]);

        await click(episodes);
        expect(episodeGroups).toEqual([SERIES]);
    });

    it('opens orphaned series navigation while keeping episodes local', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        const episodes = button(card, 'Open downloaded episodes: Northwind');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((item) => opened.push(item));

        expect(artwork.disabled).toBe(false);
        expect(title.disabled).toBe(false);
        expect(artwork.getAttribute('aria-disabled')).toBeNull();
        expect(title.getAttribute('aria-disabled')).toBeNull();
        expect(episodes.disabled).toBe(false);

        artwork.focus();
        expect(document.activeElement).toBe(artwork);

        await click(artwork);
        await click(title);
        expect(opened).toEqual([SERIES.representative, SERIES.representative]);
    });

    it('opens a fallback-episode detail from artwork and title, playing only via the menu', async () => {
        const card = byTestId('download-library-episode-21');
        const itemActions: unknown[] = [];
        const opened: DownloadItem[] = [];
        component.itemAction.subscribe((action) => itemActions.push(action));
        component.openRequested.subscribe((selected) => opened.push(selected));

        expect(
            card.querySelector('[data-test-id="download-library-series-open"]')
        ).toBeNull();
        const artwork = card.querySelector(
            '.download-library__artwork-button'
        ) as HTMLButtonElement;
        const title = card.querySelector(
            '.download-library__title-button'
        ) as HTMLButtonElement;

        expect(artwork.getAttribute('aria-label')).toBe(
            'Open details: Legacy episode artwork'
        );
        expect(title.getAttribute('aria-label')).toBe(
            'Open details: Legacy episode'
        );
        await click(artwork);
        await click(title);
        expect(opened).toEqual([FALLBACK_EPISODE, FALLBACK_EPISODE]);
        expect(itemActions).toEqual([]);

        await clickMenuAction(
            card,
            'More actions: Legacy episode',
            'Play: Legacy episode'
        );
        expect(itemActions).toEqual([{ type: 'play', item: FALLBACK_EPISODE }]);
    });

    it('disables every local command while the concrete item is pending', async () => {
        fixture.componentRef.setInput('pendingIds', new Set([9, 21]));
        await fixture.whenStable();

        for (const testId of [
            'download-library-movie-9',
            'download-library-episode-21',
        ]) {
            const card = byTestId(testId);
            expect(
                Array.from(card.querySelectorAll('button')).every(
                    (candidate) => candidate.disabled
                )
            ).toBe(true);
        }
    });

    it('replaces broken artwork with the next picture, then one semantic placeholder', async () => {
        const poster = 'https://media.example.test/broken.jpg';
        fixture.componentRef.setInput('entities', [
            {
                ...ENTITIES[2],
                item: {
                    ...FALLBACK_EPISODE,
                    keptImages: { [poster]: 'file:///kept/broken' },
                },
            },
        ]);
        await fixture.whenStable();
        const card = byTestId('download-library-episode-21');
        const image = () => card.querySelector('img');

        // Kept on this PC (idea 138), then the one on the Internet.
        expect(image()?.getAttribute('src')).toBe('file:///kept/broken');
        image()?.dispatchEvent(new Event('error'));
        await fixture.whenStable();
        expect(image()?.getAttribute('src')).toBe(poster);
        image()?.dispatchEvent(new Event('error'));
        await fixture.whenStable();

        expect(image()).toBeNull();
        const placeholders = card.querySelectorAll(
            '[role="img"][aria-label="Artwork unavailable: Legacy episode"]'
        );
        expect(placeholders).toHaveLength(1);
    });

    it('uses the shared cover-grid sizing contract', () => {
        const styles = readFileSync(
            join(__dirname, 'download-library.component.scss'),
            'utf8'
        );

        expect(styles).toContain('var(--cover-grid-min-width, 148px)');
        expect(styles).toContain('var(--cover-gap, 16px)');
        expect(styles).not.toContain(
            'grid-template-columns: repeat(2, minmax(0, 1fr))'
        );
    });

    it('draws « On disk » as frame 2 of the mock-up: the legend beside the bar, a series in 14 and 12.5 px, its episodes in the ink of their line', () => {
        const { css } = compile(
            join(__dirname, 'download-library.component.scss'),
            { loadPaths: [join(ROOT, 'node_modules')], quietDeps: true }
        );
        const rule = (selector: string) =>
            css
                .split('}')
                .map((part) => part.split('{'))
                .filter(([head]) => head.trim() === selector)
                .map(([, body]) => body)
                .join(' ')
                .replace(/\s+/g, ' ');
        const row = '.download-library__card--row .download-library__';

        expect(rule('.download-library__space')).toContain('display: flex');
        expect(rule('.download-library__space')).toContain('gap: 9px 18px');
        expect(rule('.download-library__space-bar')).toContain('420px');
        expect(rule('.download-library__legend')).not.toContain('grid-column');
        expect(rule(row + 'body')).toContain('gap: 3px');
        expect(rule(row + 'title-button')).toContain('font-weight: 600');
        expect(rule(row + 'facts')).toContain('font-size: 0.78125rem');
        // « Series (N) » 20 px under the bar, 12 px over its rows: the groups
        // hold their air, the section adds none.
        expect(rule('.download-library')).not.toContain('gap');
        expect(rule('.download-library__group')).toContain('margin-top: 20px');
        expect(rule('.download-library__group')).toContain('gap: 12px');
        // A film's poster: its corner, its size, its ⋮ in a 24 px round.
        expect(rule('.download-library__artwork')).toContain(
            'border-radius: 12px'
        );
        expect(rule('.download-library__size')).toContain('padding: 2px 7px');
        expect(rule('.download-library__size')).toContain(
            'font-size: 0.65625rem; font-weight: 600'
        );
        expect(rule('.download-library__more')).toContain(
            'top: 3px; right: 3px; width: 32px; height: 32px'
        );
        expect(rule('.download-library__more::before')).toContain('inset: 4px');
        expect(rule('.download-library__more mat-icon')).toContain(
            'width: 13px'
        );
        expect(rule(row + 'more mat-icon')).toContain('width: 15px');
        // At rest, the button has no colour nor weight of its own.
        expect(rule('.download-library__episodes-button')).not.toMatch(
            /(^|[ ;])(color|font-weight):/
        );
    });

    it('uses native disabled states for ready-card action styling', () => {
        const styles = readFileSync(
            join(__dirname, 'download-library.component.scss'),
            'utf8'
        );
        const disabledRule =
            styles.match(/button:disabled\s*\{([^}]*)\}/)?.[1] ?? '';

        expect(styles).toContain('&:hover:not(:disabled) img');
        expect(styles).toContain('&:focus-visible:not(:disabled) img');
        expect(styles).not.toContain("[aria-disabled='true']");
        expect(styles).not.toContain('&--disabled');
        expect(disabledRule).toContain('cursor: default');
        expect(disabledRule).toContain('opacity: 0.48');
    });

    function testIds(selector: string): (string | null)[] {
        return Array.from(
            fixture.nativeElement.querySelectorAll(
                selector
            ) as NodeListOf<HTMLElement>
        ).map((element) => element.getAttribute('data-test-id'));
    }

    function flat(element: Element | null | undefined): string {
        return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    it('groups ready files by kind like the mock-up: series rows, then movies', () => {
        const groups = Array.from(
            fixture.nativeElement.querySelectorAll('.download-library__group')
        ) as HTMLElement[];
        const heading = groups[0].querySelector('h3') as HTMLElement;
        const row = byTestId('download-library-series-playlist-a-77');

        expect(testIds('.download-library__group')).toEqual([
            'downloads-library-group-series',
            'downloads-library-group-movies',
        ]);
        // The heading's parts are separate boxes; Angular drops the blank
        // between the tags, so each part is read on its own.
        const parts = (h3: Element | null | undefined) =>
            Array.from(h3?.querySelectorAll(':scope > span') ?? [])
                .map((part) => flat(part))
                .filter((part) => part.length > 0);
        expect(parts(heading)).toEqual(['Series', '2']);
        expect(groups[0].getAttribute('aria-labelledby')).toBe(heading.id);
        expect(
            heading
                .querySelector('.download-library__group-count')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
        expect(parts(groups[1].querySelector('h3'))).toEqual(['Movies', '1']);
        expect(row.classList).toContain('download-library__card--row');
        expect(
            groups[0].querySelector('.download-library__rows')?.contains(row)
        ).toBe(true);
        expect(
            groups[0]
                .querySelector('.download-library__grid')
                ?.contains(byTestId('download-library-episode-21'))
        ).toBe(true);
        expect(groups[1].contains(byTestId('download-library-movie-9'))).toBe(
            true
        );
        expect(
            Array.from(
                row.querySelectorAll('.download-library__facts > *')
            ).map((part) => flat(part))
        ).toEqual(['Seasons 1–2', '·', '3 episodes', '·', '7.2 MB']);
        expect(row.querySelectorAll('.download-library__more')).toHaveLength(1);
    });

    it('shows the space taken per kind, films first', () => {
        const space = byTestId('downloads-library-space');
        const parts = Array.from(
            space.querySelectorAll('.download-library__space-part')
        ) as HTMLElement[];

        expect(
            parts.map((part) => [
                part.getAttribute('data-kind'),
                part.style.width,
            ])
        ).toEqual([
            ['movies', '20%'],
            ['series', '80%'],
        ]);
        expect(flat(byTestId('downloads-library-space-movies'))).toBe(
            'Movies 2.4 MB'
        );
        expect(flat(byTestId('downloads-library-space-series'))).toBe(
            'Series 9.5 MB'
        );
        expect(
            space
                .querySelector('.download-library__space-bar')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
    });

    it('hides the bar and badges without a known size', async () => {
        fixture.componentRef.setInput('entities', [
            { ...ENTITIES[0], trackedBytes: 0 },
        ]);
        await fixture.whenStable();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-library-space"]'
            )
        ).toBeNull();
        expect(
            byTestId('download-library-movie-9').querySelector(
                '[data-test-id="download-library-size"]'
            )
        ).toBeNull();
    });

    it('lights the cells of the latest season on disk, gaps included', async () => {
        const cells = byTestId('download-library-cells');
        const lit = (element: HTMLElement) =>
            Array.from(element.querySelectorAll('.download-library__cell')).map(
                (cell) => cell.classList.contains('is-on')
            );

        expect(cells.getAttribute('role')).toBe('img');
        expect(cells.getAttribute('aria-label')).toBe(
            'Season 2: episodes 1 on disk'
        );
        expect(lit(cells)).toEqual([true]);

        fixture.componentRef.setInput('entities', [
            { ...SERIES, members: [SERIES_MEMBERS[0], SERIES_MEMBERS[1]] },
        ]);
        await fixture.whenStable();
        const gaps = byTestId('download-library-cells');
        expect(lit(gaps)).toEqual([false, true, false, false, true]);
        expect(gaps.getAttribute('aria-label')).toBe(
            'Season 1: episodes 2, 5 on disk'
        );
        expect(gaps.querySelector('.download-library__cells-more')).toBeNull();
    });

    it('writes the sizes the French way when the app speaks French', async () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            DOWNLOADS: {
                ...TRANSLATIONS.DOWNLOADS,
                THROUGHPUT: {
                    UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
                },
            },
        });
        translate.use('fr');
        await fixture.whenStable();

        expect(
            byTestId('download-library-movie-9')
                .querySelector('[data-test-id="download-library-size"]')
                ?.textContent?.trim()
        ).toBe('2,4 Mo');
        expect(flat(byTestId('downloads-library-space-series'))).toBe(
            'Series 9,5 Mo'
        );
    });
});
