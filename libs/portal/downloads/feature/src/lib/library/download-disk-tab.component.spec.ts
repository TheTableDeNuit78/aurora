import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    type Event as RouterEvent,
    NavigationStart,
    Router,
} from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import type { Subject } from 'rxjs';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import {
    DownloadDiskTabComponent,
    filterLibraryKind,
    LIBRARY_VIEW_STORAGE_KEY,
    libraryKindPills,
} from './download-disk-tab.component';

// The real French texts: the page is checked as Hugo reads it.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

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

const MOVIE: DownloadLibraryEntity = {
    kind: 'movie',
    key: 'movie:9',
    item: item({ id: 9, title: 'Orbite Basse' }),
    newestTimestamp: 4,
    sourceName: 'Cinema',
    trackedBytes: 3_200_000_000,
};
const OTHER_MOVIE: DownloadLibraryEntity = {
    kind: 'movie',
    key: 'movie:10',
    item: item({ id: 10, title: 'Haute Marée' }),
    newestTimestamp: 3,
    sourceName: 'Cinema',
    trackedBytes: 1_000_000_000,
};
const MEMBERS = [
    item({
        id: 11,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 2,
        episodeNumber: 1,
        title: 'Canal Saint-Ours - S02E01',
    }),
    item({
        id: 12,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 2,
        episodeNumber: 2,
        title: 'Canal Saint-Ours - S02E02',
    }),
];
const SERIES: DownloadSeriesCardViewModel = {
    kind: 'series',
    key: 'series:playlist-a:77',
    representative: MEMBERS[1],
    members: MEMBERS,
    seriesXtreamId: 77,
    title: 'Canal Saint-Ours',
    newestTimestamp: 5,
    sourceName: 'Living room',
    trackedBytes: 2_400_000_000,
    firstSeason: 2,
    lastSeason: 2,
};
const ARCHIVE: DownloadLibraryEntity = {
    kind: 'catchup',
    key: 'catchup:30',
    item: item({
        id: 30,
        contentType: 'catchup',
        title: 'Le journal',
        catchup: {
            channelName: 'News TV',
            startTimestamp: 1788800000,
            stopTimestamp: 1788803600,
        },
    }),
    newestTimestamp: 1,
    sourceName: 'Source',
    trackedBytes: 500_000_000,
};
const ENTITIES: readonly DownloadLibraryEntity[] = [MOVIE, SERIES, OTHER_MOVIE];

describe('libraryKindPills', () => {
    it('counts Tout, Films and Séries, in the mock-up order', () => {
        expect(
            libraryKindPills(ENTITIES).map(({ kind, count }) => [kind, count])
        ).toEqual([
            ['all', 3],
            ['movies', 2],
            ['series', 1],
        ]);
    });

    it('shows the TV archives only when there is one', () => {
        expect(
            libraryKindPills([...ENTITIES, ARCHIVE]).map(({ kind }) => kind)
        ).toEqual(['all', 'movies', 'series', 'replays']);
        expect(libraryKindPills([]).map(({ kind }) => kind)).toEqual([
            'all',
            'movies',
            'series',
        ]);
    });

    it('keeps one kind, or everything for « Tout »', () => {
        expect(filterLibraryKind(ENTITIES, 'series')).toEqual([SERIES]);
        expect(filterLibraryKind(ENTITIES, 'all')).toBe(ENTITIES);
    });
});

describe('DownloadDiskTabComponent', () => {
    let fixture: ComponentFixture<DownloadDiskTabComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadDiskTabComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        // The « Affiches / Liste » choice outlives a page: each test starts
        // without one.
        localStorage.removeItem(LIBRARY_VIEW_STORAGE_KEY);
        fixture = TestBed.createComponent(DownloadDiskTabComponent);
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
    });

    function byTestId(id: string): HTMLElement | null {
        return fixture.nativeElement.querySelector(`[data-test-id="${id}"]`);
    }

    function text(element: Element | null): string {
        return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    function posters(): string[] {
        return [
            ...fixture.nativeElement.querySelectorAll(
                '.download-library__title-button'
            ),
        ].map((button) => text(button));
    }

    it('is the « Sur le disque » tab panel, without a title of its own (C215 a)', () => {
        const panel = byTestId('downloads-disk');
        expect(panel?.getAttribute('role')).toBe('tabpanel');
        expect(panel?.id).toBe('downloads-panel-disk');
        // Named by its tab, in the page's head; no « Bibliothèque » anywhere.
        expect(panel?.getAttribute('aria-labelledby')).toBe(
            'downloads-tab-disk'
        );
        expect(fixture.nativeElement.querySelector('h1')).toBeNull();
        expect(text(fixture.nativeElement)).not.toContain('Bibliothèque');
    });

    it('says the size and the files on the disk', () => {
        // 6,6 billion bytes in units of 1 024 (the app's), and the series
        // counts its 2 episode files.
        expect(text(byTestId('downloads-disk-total'))).toBe(
            '6,1 Go · 4 fichiers'
        );
        // « 6,1 Go » never splits at the end of a line: a real no-break
        // space, which `text()` would fold into a plain one.
        expect(byTestId('downloads-disk-total')?.textContent).toContain(
            '6,1 Go'
        );
        expect(
            (byTestId('downloads-disk-filter') as HTMLInputElement).placeholder
        ).toBe('Filtrer par titre…');
    });

    it('shows the pills « Tout 3 », « Films 2 », « Séries 1 », Tout chosen', () => {
        const pills = [
            ...fixture.nativeElement.querySelectorAll(
                '[data-test-id^="downloads-disk-kind-"]'
            ),
        ] as HTMLElement[];
        expect(pills.map((pill) => text(pill))).toEqual([
            'Tout 3',
            'Films 2',
            'Séries 1',
        ]);
        expect(pills.map((pill) => pill.getAttribute('aria-pressed'))).toEqual([
            'true',
            'false',
            'false',
        ]);
        expect(pills[0].classList).toContain('is-on');
    });

    it('keeps the films alone under « Films », then everything again under « Tout »', async () => {
        byTestId('downloads-disk-kind-movies')?.click();
        await fixture.whenStable();
        expect(posters()).toEqual(['Orbite Basse', 'Haute Marée']);
        expect(
            byTestId('downloads-disk-kind-movies')?.getAttribute('aria-pressed')
        ).toBe('true');

        byTestId('downloads-disk-kind-all')?.click();
        await fixture.whenStable();
        expect(posters()).toContain('Canal Saint-Ours');
        expect(posters()).toHaveLength(3);
    });

    it('filters by title, the pills counting what is left, the total unchanged', async () => {
        const field = byTestId('downloads-disk-filter') as HTMLInputElement;
        field.value = 'maree';
        field.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        expect(posters()).toEqual(['Haute Marée']);
        expect(text(byTestId('downloads-disk-kind-all'))).toBe('Tout 1');
        expect(text(byTestId('downloads-disk-total'))).toBe(
            '6,1 Go · 4 fichiers'
        );

        field.value = 'introuvable';
        field.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        expect(text(byTestId('downloads-disk-no-match'))).toBe(
            'Rien ne s’appelle « introuvable » ici.'
        );

        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await fixture.whenStable();
        expect(field.value).toBe('');
        expect(posters()).toHaveLength(3);
    });

    it('has no second title, filter or « Rescanner » inside the posters', () => {
        expect(fixture.nativeElement.querySelectorAll('h1, h2')).toHaveLength(
            fixture.nativeElement.querySelectorAll('h1').length +
                fixture.nativeElement.querySelectorAll('.download-library h2')
                    .length
        );
        expect(byTestId('downloads-library-filter')).toBeNull();
        expect(byTestId('downloads-library-rescan')).toBeNull();
        // The space bar stays (films and series apart), its total said once.
        expect(byTestId('downloads-library-space')).not.toBeNull();
        expect(byTestId('downloads-library-space-total')).toBeNull();
        expect(byTestId('downloads-disk-rescan')).not.toBeNull();
    });

    it('asks for a rescan from its own pill, waits while it runs, then says the files were checked', async () => {
        const asked = jest.fn();
        fixture.componentInstance.rescanRequested.subscribe(asked);
        const rescan = byTestId('downloads-disk-rescan') as HTMLButtonElement;
        const status = byTestId('downloads-disk-rescanned');
        expect(text(rescan)).toBe('Rescanner');
        expect(status?.getAttribute('role')).toBe('status');
        expect(text(status)).toBe('');
        rescan.click();
        expect(asked).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('rescanState', 'busy');
        await fixture.whenStable();
        expect(text(rescan)).toBe('Analyse…');
        expect(rescan.disabled).toBe(true);
        expect(rescan.getAttribute('aria-busy')).toBe('true');
        (
            fixture.componentInstance as unknown as { requestRescan(): void }
        ).requestRescan();
        expect(asked).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('rescanState', 'done');
        await fixture.whenStable();
        expect(text(status)).toBe('Fichiers vérifiés');
        expect(rescan.disabled).toBe(false);
        expect(rescan.getAttribute('aria-busy')).toBe('false');
    });

    it('says the disk is empty, with no pills and no « 0 o · 0 fichiers »', async () => {
        fixture.componentRef.setInput('entities', []);
        await fixture.whenStable();
        expect(text(byTestId('downloads-disk-empty'))).toContain(
            'Rien sur le disque pour l’instant'
        );
        expect(byTestId('downloads-disk-kinds')).toBeNull();
        // Seen on 20 Nov 2026: the empty page wrote « 0 o · 0 fichiers »
        // beside its title, which the message below already says.
        expect(byTestId('downloads-disk-total')).toBeNull();
    });

    it('keeps « Liste » for the next visit, « Affiches » by default', async () => {
        const pressed = (root: HTMLElement, view: string) =>
            root
                .querySelector(`[data-test-id="downloads-disk-view-${view}"]`)
                ?.getAttribute('aria-pressed');
        expect(pressed(fixture.nativeElement, 'posters')).toBe('true');

        byTestId('downloads-disk-view-list')?.click();
        await fixture.whenStable();
        expect(localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY)).toBe('list');

        // Leaving the screen destroys the page; the next one opens on the list.
        fixture.destroy();
        const next = TestBed.createComponent(DownloadDiskTabComponent);
        next.componentRef.setInput('entities', ENTITIES);
        await next.whenStable();
        const root = next.nativeElement as HTMLElement;
        expect(pressed(root, 'list')).toBe('true');
        expect(root.querySelector('app-download-library-list')).not.toBeNull();

        (
            root.querySelector(
                '[data-test-id="downloads-disk-view-posters"]'
            ) as HTMLButtonElement
        ).click();
        await next.whenStable();
        expect(localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY)).toBe('posters');
    });

    it('opens on a Back as it was left, its box named for its place, and on « Tout » at a new visit (DEFAUT-FAVORIS-HISTORIQUE-TELECHARGEMENTS-PLACE)', async () => {
        const visit = async () => {
            fixture.destroy();
            fixture = TestBed.createComponent(DownloadDiskTabComponent);
            fixture.componentRef.setInput('entities', ENTITIES);
            await fixture.whenStable();
        };
        const says = () => [
            (byTestId('downloads-disk-filter') as HTMLInputElement).value,
            ...['kind-movies', 'view-list'].map((pill) =>
                byTestId(`downloads-disk-${pill}`)?.getAttribute('aria-pressed')
            ),
        ];
        window.history.replaceState({ navigationId: 7 }, document.title);
        expect(
            fixture.nativeElement.querySelector(
                '.downloads-disk__content[data-workspace-scroll-key="downloads-disk"]'
            )
        ).not.toBeNull();

        byTestId('downloads-disk-kind-movies')?.click();
        byTestId('downloads-disk-view-list')?.click();
        const field = byTestId('downloads-disk-filter') as HTMLInputElement;
        field.value = 'maree';
        field.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        (TestBed.inject(Router).events as Subject<RouterEvent>).next(
            new NavigationStart(8, '/workspace/downloads/10')
        );
        // « Affiches » chosen since, elsewhere: the list was left as a list.
        localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, 'posters');

        await visit();
        expect(window.history.state).toMatchObject({ navigationId: 7 });
        expect(says()).toEqual(['maree', 'true', 'true']);

        window.history.replaceState({ navigationId: 9 }, document.title);
        await visit();
        expect(says()).toEqual(['', 'false', 'false']);
        window.history.replaceState({}, document.title);
    });

    it('opens on « Affiches » when the storage holds nothing it knows or refuses', async () => {
        const open = async () => {
            const page = TestBed.createComponent(DownloadDiskTabComponent);
            page.componentRef.setInput('entities', ENTITIES);
            await page.whenStable();
            return page;
        };
        localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, 'tiles');
        expect(
            (await open()).nativeElement.querySelector('app-download-library')
        ).not.toBeNull();

        const getItem = jest
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('denied');
            });
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('denied');
            });
        try {
            const page = await open();
            const root = page.nativeElement as HTMLElement;
            expect(root.querySelector('app-download-library')).not.toBeNull();
            // A storage that refuses keeps the choice for the session.
            (
                root.querySelector(
                    '[data-test-id="downloads-disk-view-list"]'
                ) as HTMLButtonElement
            ).click();
            await page.whenStable();
            expect(
                root.querySelector('app-download-library-list')
            ).not.toBeNull();
        } finally {
            getItem.mockRestore();
            setItem.mockRestore();
        }
    });

    it('moves a film, a whole series or the ticked rows to another folder (idea 145)', async () => {
        const moved: number[][] = [];
        fixture.componentInstance.relocateMany.subscribe((items) =>
            moved.push(items.map(({ id }) => id).sort((a, b) => a - b))
        );
        const click = async (element: Element | null | undefined) => {
            (element as HTMLElement).click();
            await fixture.whenStable();
        };
        const openMenuOf = (title: string) =>
            click(
                fixture.nativeElement.querySelector(
                    `.download-library__more[aria-label$=": ${title}"]`
                )
            );
        const inMenu = () =>
            TestBed.inject(OverlayContainer)
                .getContainerElement()
                .querySelector('[data-test-id="download-library-relocate"]');

        // Without the PC side, nowhere.
        await openMenuOf('Orbite Basse');
        expect(inMenu()).toBeNull();
        fixture.componentRef.setInput('canRelocate', true);
        await fixture.whenStable();
        expect(text(inMenu())).toContain('Déplacer vers…');
        await click(inMenu());
        await openMenuOf('Canal Saint-Ours');
        await click(inMenu());

        await click(byTestId('downloads-disk-view-list'));
        for (const key of [SERIES.key, OTHER_MOVIE.key])
            await click(
                byTestId(`library-list-row-${key}`)?.querySelector(
                    '[data-test-id="library-list-check"]'
                )
            );
        await click(byTestId('library-list-relocate-chosen'));
        expect(moved).toEqual([[9], [11, 12], [10, 11, 12]]);

        fixture.componentRef.setInput('canRelocate', false);
        await fixture.whenStable();
        expect(byTestId('library-list-bar')).not.toBeNull();
        expect(byTestId('library-list-relocate-chosen')).toBeNull();
    });

    it('shows neither total nor pills before the list is read', async () => {
        fixture.componentRef.setInput('loaded', false);
        await fixture.whenStable();
        expect(byTestId('downloads-disk-total')).toBeNull();
        expect(byTestId('downloads-disk-kinds')).toBeNull();
        expect(byTestId('downloads-disk-empty')).toBeNull();
    });
});
