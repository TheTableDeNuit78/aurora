import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import { textWithIconNames } from '@iptvnator/ui/icons/testing';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import { DownloadLibraryListComponent } from './download-library-list.component';
import { DownloadDiskTabComponent } from './download-disk-tab.component';
import {
    DEFAULT_LIBRARY_SORT,
    nextLibrarySort,
    sortLibrary,
} from './download-library-sort';

// The real French texts: the list is checked as Hugo reads it.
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
        ...overrides,
    };
}

function movie(
    id: number,
    title: string,
    bytes: number,
    durationMinutes?: number
): DownloadLibraryEntity {
    return {
        kind: 'movie',
        key: `movie:${id}`,
        item: item({
            id,
            title,
            metadataSnapshot: durationMinutes
                ? ({
                      version: 1,
                      language: 'fr',
                      mediaKind: 'movie',
                      title,
                      durationMinutes,
                  } as DownloadItem['metadataSnapshot'])
                : undefined,
        }),
        newestTimestamp: id,
        sourceName: 'Cinema',
        trackedBytes: bytes,
    };
}

const ORBITE = movie(1, 'Orbite Basse', 3_200_000_000, 112);
const MAREE = movie(2, 'Haute Marée', 1_000_000_000, 104);
const MEMBERS = [11, 12].map((id, index) =>
    item({
        id,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 2,
        episodeNumber: index + 1,
        title: `Canal Saint-Ours - S02E0${index + 1}`,
    })
);
const CANAL: DownloadSeriesCardViewModel = {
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
const ENTITIES: readonly DownloadLibraryEntity[] = [MAREE, CANAL, ORBITE];

function titles(list: readonly DownloadLibraryEntity[]): string[] {
    return list.map((entity) =>
        entity.kind === 'series' ? entity.title : entity.item.title
    );
}

describe('sortLibrary', () => {
    it('opens on the size, the biggest first, as the mock-up', () => {
        expect(DEFAULT_LIBRARY_SORT).toEqual({
            key: 'size',
            direction: 'desc',
        });
        expect(titles(sortLibrary(ENTITIES, DEFAULT_LIBRARY_SORT))).toEqual([
            'Orbite Basse',
            'Canal Saint-Ours',
            'Haute Marée',
        ]);
    });

    it('sorts by title A → Z without the accents, and films before series', () => {
        expect(
            titles(sortLibrary(ENTITIES, { key: 'title', direction: 'asc' }))
        ).toEqual(['Canal Saint-Ours', 'Haute Marée', 'Orbite Basse']);
        expect(
            titles(sortLibrary(ENTITIES, { key: 'kind', direction: 'asc' }))
        ).toEqual(['Haute Marée', 'Orbite Basse', 'Canal Saint-Ours']);
    });

    it('turns the chosen column round, and starts another its own way', () => {
        expect(nextLibrarySort(DEFAULT_LIBRARY_SORT, 'size')).toEqual({
            key: 'size',
            direction: 'asc',
        });
        expect(nextLibrarySort(DEFAULT_LIBRARY_SORT, 'title')).toEqual({
            key: 'title',
            direction: 'asc',
        });
    });

    it('leaves the list it was given untouched', () => {
        const copy = [...ENTITIES];
        sortLibrary(ENTITIES, DEFAULT_LIBRARY_SORT);
        expect(ENTITIES).toEqual(copy);
    });
});

describe('DownloadLibraryListComponent', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadLibraryListComponent,
                DownloadDiskTabComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    });

    // Each icon read as its registry name, in its place (C99 A: no icon
    // font, so no ligature text).
    function text(element: Element | null): string {
        return textWithIconNames(element);
    }

    async function list() {
        const fixture = TestBed.createComponent(DownloadLibraryListComponent);
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        const rowTitles = () =>
            [
                ...root.querySelectorAll('[data-test-id="library-list-title"]'),
            ].map((button) => text(button));
        return { fixture, root, rowTitles };
    }

    it('shows the mock-up columns, « Taille ↓ » chosen, the biggest first', async () => {
        const { root, rowTitles } = await list();
        const headers = [
            ...root.querySelectorAll('[role="columnheader"] button'),
        ].map((button) => text(button));
        expect(headers).toEqual(['Titre', 'Sorte', 'Taille ↓']);
        expect(
            root
                .querySelector('[data-test-id="library-list-sort-size"]')
                ?.classList.contains('is-on')
        ).toBe(true);
        expect(rowTitles()).toEqual([
            'Orbite Basse',
            'Canal Saint-Ours',
            'Haute Marée',
        ]);
    });

    // Idea 138: the poster is there without Internet.
    it('shows the poster kept on this PC, then the one on the Internet, then none', async () => {
        const poster = 'https://img.test/orbite.jpg';
        const { fixture, root } = await list();
        fixture.componentRef.setInput('entities', [
            {
                ...ORBITE,
                item: item({
                    title: 'Orbite Basse',
                    posterUrl: poster,
                    keptImages: { [poster]: 'file:///kept/orbite' },
                }),
            },
        ]);
        await fixture.whenStable();
        const image = () => root.querySelector('.library-list__poster img');

        expect(image()?.getAttribute('src')).toBe('file:///kept/orbite');
        image()?.dispatchEvent(new Event('error'));
        await fixture.whenStable();
        expect(image()?.getAttribute('src')).toBe(poster);
        image()?.dispatchEvent(new Event('error'));
        await fixture.whenStable();
        expect(image()).toBeNull();
    });

    it('writes each row: duration or season, its kind, its size', async () => {
        const { root } = await list();
        const rows = [
            ...root.querySelectorAll('[data-test-id^="library-list-row-"]'),
        ].map((row) => text(row));
        expect(rows[0]).toContain('Orbite Basse');
        expect(rows[0]).toContain('1 h 52');
        expect(rows[0]).toContain('Film');
        expect(rows[0]).toContain('3 Go');
        expect(rows[1]).toContain('Saison 2 · 2 épisodes');
        expect(rows[1]).toContain('Série');
        expect(
            root.querySelectorAll('[data-test-id="library-list-remove"]')
        ).toHaveLength(2);
        // « 3 Go », « 1 h 52 » never split at the end of a line: real
        // no-break spaces, which `text()` would fold into plain ones.
        const first = root.querySelector('[data-test-id^="library-list-row-"]');
        expect(
            first?.querySelector('[data-test-id="library-list-size"]')
                ?.textContent
        ).toBe('3 Go');
        expect(first?.textContent).toContain('1 h 52');
    });

    it('sorts by title on a click, then the other way on a second', async () => {
        const { fixture, root, rowTitles } = await list();
        const title = root.querySelector(
            '[data-test-id="library-list-sort-title"]'
        ) as HTMLButtonElement;
        title.click();
        await fixture.whenStable();
        expect(rowTitles()).toEqual([
            'Canal Saint-Ours',
            'Haute Marée',
            'Orbite Basse',
        ]);
        expect(text(title)).toBe('Titre ↑');
        expect(title.parentElement?.getAttribute('aria-sort')).toBe(
            'ascending'
        );
        title.click();
        await fixture.whenStable();
        expect(rowTitles()[0]).toBe('Orbite Basse');
    });

    it('plays a film, opens a series episodes, removes from the manager', async () => {
        const { fixture, root } = await list();
        const actions = jest.fn();
        const episodes = jest.fn();
        fixture.componentInstance.itemAction.subscribe(actions);
        fixture.componentInstance.episodesOpened.subscribe(episodes);
        const plays = root.querySelectorAll(
            '[data-test-id="library-list-play"]'
        );
        (plays[0] as HTMLButtonElement).click();
        (plays[1] as HTMLButtonElement).click();
        (
            root.querySelector(
                '[data-test-id="library-list-remove"]'
            ) as HTMLButtonElement
        ).click();
        expect(actions).toHaveBeenNthCalledWith(1, {
            type: 'play',
            item: (ORBITE as { item: DownloadItem }).item,
        });
        expect(episodes).toHaveBeenCalledWith(CANAL);
        expect(actions).toHaveBeenNthCalledWith(2, {
            type: 'remove',
            item: (ORBITE as { item: DownloadItem }).item,
        });
    });

    it('ticks rows: the bar says how many and how big, unticks, removes all their files', async () => {
        const { fixture, root } = await list();
        const removed = jest.fn();
        fixture.componentInstance.removeMany.subscribe(removed);
        const bar = () =>
            root.querySelector('[data-test-id="library-list-bar"]');
        const checks = () =>
            root.querySelectorAll<HTMLInputElement>(
                '[data-test-id="library-list-check"]'
            );
        expect(bar()).toBeNull();
        expect(checks()[0].getAttribute('aria-label')).toBe(
            'Choisir Orbite Basse'
        );

        checks()[0].click();
        await fixture.whenStable();
        expect(text(bar())).toContain('1 choisi · 3 Go');
        expect(fixture.nativeElement.classList.contains('has-bar')).toBe(true);

        checks()[1].click();
        await fixture.whenStable();
        expect(
            text(root.querySelector('[data-test-id="library-list-chosen"]'))
        ).toBe('2 choisis · 5,2 Go');
        expect(text(bar())).toContain(
            'Orbite Basse, Canal Saint-Ours (saison 2)'
        );
        expect(
            root
                .querySelector('[data-test-id^="library-list-row-"]')
                ?.classList.contains('is-chosen')
        ).toBe(true);

        // C66 3 B: the bar's button deletes the files, and says what it frees.
        const removeChosen = root.querySelector(
            '[data-test-id="library-list-remove-chosen"]'
        ) as HTMLButtonElement;
        expect(text(removeChosen)).toBe(
            'delete_outline Retirer du disque · libère 5,2 Go'
        );
        removeChosen.click();
        expect(removed).toHaveBeenCalledWith([
            (ORBITE as { item: DownloadItem }).item,
            ...MEMBERS,
        ]);

        (
            root.querySelector(
                '[data-test-id="library-list-uncheck"]'
            ) as HTMLButtonElement
        ).click();
        await fixture.whenStable();
        expect(bar()).toBeNull();
        expect([...checks()].some((check) => check.checked)).toBe(false);
    });

    it('drops a ticked row the filter hides from the bar', async () => {
        const { fixture, root } = await list();
        root.querySelector<HTMLInputElement>(
            '[data-test-id="library-list-check"]'
        )?.click();
        await fixture.whenStable();
        fixture.componentRef.setInput('entities', [MAREE, CANAL]);
        await fixture.whenStable();
        expect(
            root.querySelector('[data-test-id="library-list-bar"]')
        ).toBeNull();
    });

    it('lets the page go from « Affiches » to « Liste » and back', async () => {
        const fixture = TestBed.createComponent(DownloadDiskTabComponent);
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        const posters = root.querySelector(
            '[data-test-id="downloads-disk-view-posters"]'
        ) as HTMLButtonElement;
        const rows = root.querySelector(
            '[data-test-id="downloads-disk-view-list"]'
        ) as HTMLButtonElement;
        expect(text(posters)).toContain('Affiches');
        expect(text(rows)).toContain('Liste');
        expect(posters.getAttribute('aria-pressed')).toBe('true');
        expect(root.querySelector('app-download-library')).not.toBeNull();
        expect(root.querySelector('app-download-library-list')).toBeNull();

        rows.click();
        await fixture.whenStable();
        expect(rows.getAttribute('aria-pressed')).toBe('true');
        expect(root.querySelector('app-download-library')).toBeNull();
        expect(root.querySelector('app-download-library-list')).not.toBeNull();

        (
            root.querySelector(
                '[data-test-id="downloads-disk-kind-movies"]'
            ) as HTMLButtonElement
        ).click();
        await fixture.whenStable();
        expect(
            root.querySelectorAll('[data-test-id^="library-list-row-"]')
        ).toHaveLength(2);

        posters.click();
        await fixture.whenStable();
        expect(root.querySelector('app-download-library')).not.toBeNull();
    });
});
