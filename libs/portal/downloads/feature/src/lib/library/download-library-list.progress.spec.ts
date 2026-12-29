import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import type { DownloadItem } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import {
    DownloadDiskTabComponent,
    LIBRARY_VIEW_STORAGE_KEY,
} from './download-disk-tab.component';

// C66 2 B (Hugo, 18 Nov 2026 at 12:55): « Où vous en êtes », how far the
// same film or episode was watched in streaming — same source, same number,
// and the same series for an episode —, else « pas encore vu ». Checked in
// the real French texts, as Hugo reads the list.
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
        playlistId: 'source-a',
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
    xtreamId: number,
    bytes: number,
    playlistId = 'source-a'
): DownloadLibraryEntity {
    return {
        kind: 'movie',
        key: `movie:${id}`,
        item: item({ id, xtreamId, playlistId, title: `Film ${id}` }),
        newestTimestamp: id,
        sourceName: 'Cinema',
        trackedBytes: bytes,
    };
}

function series(
    key: string,
    seriesXtreamId: number,
    episodes: readonly [season: number, episode: number, xtreamId: number][],
    bytes: number
): DownloadSeriesCardViewModel {
    const members = episodes.map(([season, episode, xtreamId], index) =>
        item({
            id: seriesXtreamId * 10 + index,
            xtreamId,
            contentType: 'episode',
            seriesXtreamId,
            seasonNumber: season,
            episodeNumber: episode,
            title: `Série ${seriesXtreamId} - S0${season}E0${episode}`,
        })
    );
    return {
        kind: 'series',
        key,
        representative: members[members.length - 1],
        members,
        seriesXtreamId,
        title: `Série ${seriesXtreamId}`,
        newestTimestamp: 1,
        sourceName: 'Living room',
        trackedBytes: bytes,
        firstSeason: episodes[0][0],
        lastSeason: episodes[episodes.length - 1][0],
    };
}

const REPLAY: DownloadLibraryEntity = {
    kind: 'catchup',
    key: 'catchup:9',
    item: item({ id: 9, xtreamId: 9, contentType: 'catchup', title: 'JT' }),
    newestTimestamp: 9,
    sourceName: 'TV',
    trackedBytes: 100,
};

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
    };
}

function episode(
    seriesXtreamId: number,
    id: number,
    positionSeconds: number,
    durationSeconds: number,
    updatedAt?: string
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'episode',
        seriesXtreamId,
        positionSeconds,
        durationSeconds,
        updatedAt,
    };
}

function text(element: Element | null | undefined): string {
    return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** A row's « Où vous en êtes » cell, by its row key. */
function cellOf(root: HTMLElement, key: string): Element | null {
    return root.querySelector(
        `[data-test-id="library-list-row-${key}"] [data-test-id="library-list-progress"]`
    );
}

// The list as the tab shows it: the tab reads what was watched.
describe('DownloadDiskTabComponent « Où vous en êtes » (C66 2 B)', () => {
    let reads: jest.Mock;

    async function render(
        entities: readonly DownloadLibraryEntity[],
        positions: Record<string, PlaybackPositionData[] | Error>,
        view: 'list' | 'posters' = 'list'
    ) {
        localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, view);
        reads = jest.fn(async (playlistId: string) => {
            const rows = positions[playlistId] ?? [];
            if (rows instanceof Error) throw rows;
            return rows;
        });
        TestBed.configureTestingModule({
            imports: [
                DownloadDiskTabComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { getAllPlaybackPositions: reads },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        const fixture = TestBed.createComponent(DownloadDiskTabComponent);
        fixture.componentRef.setInput('entities', entities);
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        return { fixture, root, cell: (key: string) => cellOf(root, key) };
    }

    it('heads the column « Où tu en es », after the size', async () => {
        const { root } = await render([movie(1, 101, 3)], {});
        const heads = [...root.querySelectorAll('[role="columnheader"]')].map(
            (head) => text(head)
        );
        expect(heads.slice(1, 5)).toEqual([
            'Titre',
            'Sorte',
            'Taille ↓',
            'Où tu en es',
        ]);
    });

    it('shows a film started, watched, or not yet watched, as the mock-up', async () => {
        const { cell } = await render(
            [movie(1, 101, 3), movie(2, 102, 2), movie(3, 103, 1)],
            {
                // 66 % of 1 h 52: « reste 38 min », the mock-up's Orbite Basse.
                'source-a': [vod(101, 4435, 6720), vod(102, 6100, 6720)],
            }
        );
        const started = cell('movie:1');
        expect(text(started)).toBe('reste 38 min');
        const track = started?.querySelector('[role="progressbar"]');
        expect(track?.getAttribute('aria-valuenow')).toBe('66');
        expect(
            (track?.firstElementChild as HTMLElement | null)?.style.width
        ).toBe('66%');
        expect(text(cell('movie:2'))).toBe('Vu en entier');
        expect(
            cell('movie:2')?.querySelector('[role="progressbar"]')
        ).toBeNull();
        expect(text(cell('movie:3'))).toBe('pas encore vu');
    });

    // C90 A (Hugo, 20 Nov 2026 at 04:11: « Même dire j'ai regardé combien de
    // films, etc. J'en veux plus »): a series says where it is, never how
    // many of its episodes were watched — no « 1 vu sur 3 » anywhere.
    const COUNT_OF_WATCHED = /\d+\s+vus?\b|\bsur\s+\d/;

    it('says where a series is, the episode last started, never how many were watched', async () => {
        const gardiens = series(
            'series:a:7',
            7,
            [
                [1, 1, 701],
                [1, 2, 702],
                [1, 3, 703],
            ],
            3
        );
        const nordlys = series('series:a:8', 8, [[1, 1, 801]], 2);
        const { cell } = await render([gardiens, nordlys], {
            'source-a': [
                episode(7, 701, 2500, 2600),
                episode(7, 702, 600, 2600, '2026-11-19T10:00:00Z'),
                episode(7, 703, 300, 2600, '2026-11-18T10:00:00Z'),
            ],
        });
        expect(text(cell('series:a:7'))).toBe('l’épisode 2 commencé');
        expect(text(cell('series:a:7'))).not.toMatch(COUNT_OF_WATCHED);
        expect(
            cell('series:a:7')?.querySelector('.library-list__ok')
        ).toBeNull();
        expect(text(cell('series:a:8'))).toBe('pas encore vu');
    });

    it('names the next episode to watch when none is started, in season and episode order', async () => {
        // Given out of order: the first not watched is episode 2, not 3.
        const veilleurs = series(
            'series:a:6',
            6,
            [
                [1, 3, 603],
                [1, 1, 601],
                [1, 2, 602],
            ],
            3
        );
        const { cell } = await render([veilleurs], {
            'source-a': [
                episode(6, 601, 2600, 2600),
                episode(6, 603, 2600, 2600),
            ],
        });
        expect(text(cell('series:a:6'))).toBe('l’épisode 2 à voir');
        expect(text(cell('series:a:6'))).not.toMatch(COUNT_OF_WATCHED);
    });

    it('says « Vu en entier » once every file of a series is watched', async () => {
        const fini = series(
            'series:a:4',
            4,
            [
                [1, 1, 401],
                [1, 2, 402],
            ],
            3
        );
        const { cell } = await render([fini], {
            'source-a': [
                episode(4, 401, 2600, 2600),
                episode(4, 402, 2600, 2600),
            ],
        });
        expect(text(cell('series:a:4'))).toBe('Vu en entier');
    });

    it('names the season too when the files span more than one', async () => {
        const canal = series(
            'series:a:5',
            5,
            [
                [1, 4, 504],
                [2, 1, 521],
            ],
            3
        );
        const { cell } = await render([canal], {
            'source-a': [episode(5, 521, 900, 2600)],
        });
        expect(text(cell('series:a:5'))).toBe(
            'l’épisode 1 de la saison 2 commencé'
        );
        expect(text(cell('series:a:5'))).not.toMatch(COUNT_OF_WATCHED);
    });

    it('names the season of the next episode to watch too', async () => {
        const suite = series(
            'series:a:2',
            2,
            [
                [1, 4, 204],
                [2, 1, 221],
            ],
            3
        );
        const { cell } = await render([suite], {
            'source-a': [episode(2, 204, 2600, 2600)],
        });
        expect(text(cell('series:a:2'))).toBe(
            'l’épisode 1 de la saison 2 à voir'
        );
    });

    it('never borrows another title’s position: other source, other series, a film’s number', async () => {
        const one = series('series:a:3', 3, [[1, 1, 301]], 3);
        const { cell } = await render(
            [movie(1, 101, 2, 'source-b'), one, movie(2, 302, 1)],
            {
                // Film 101 was watched on source-a, not on source-b.
                'source-a': [
                    vod(101, 6000, 6000),
                    // Episode 301 of ANOTHER series, and a film numbered 301.
                    episode(4, 301, 2600, 2600),
                    vod(301, 6000, 6000),
                    // An episode 302, not the film 302.
                    episode(3, 302, 2600, 2600),
                ],
                'source-b': [],
            }
        );
        expect(text(cell('movie:1'))).toBe('pas encore vu');
        expect(text(cell('series:a:3'))).toBe('pas encore vu');
        expect(text(cell('movie:2'))).toBe('pas encore vu');
    });

    it('leaves the cell empty for a TV archive, and while a source cannot be read', async () => {
        const { cell } = await render(
            [REPLAY, movie(1, 101, 2), movie(2, 201, 1, 'source-b')],
            {
                'source-a': new Error('read failed'),
                'source-b': [vod(201, 6000, 6000)],
            }
        );
        expect(text(cell('catchup:9'))).toBe('');
        expect(text(cell('movie:1'))).toBe('');
        expect(text(cell('movie:2'))).toBe('Vu en entier');
    });

    it('reads each source once, not once per row nor per change', async () => {
        const entities = [movie(1, 101, 3), movie(2, 102, 2)];
        const { fixture } = await render(entities, { 'source-a': [] });
        fixture.componentRef.setInput('entities', [...entities].reverse());
        await fixture.whenStable();
        expect(reads).toHaveBeenCalledTimes(1);
        expect(reads).toHaveBeenCalledWith('source-a');
    });

    // 5-TELECHARGEMENTS-DISQUE-PROGRESSION-DES-LA-1RE-IMAGE-F4: read again
    // from nothing at each visit, every cell and « Choisir ce qui est fini »
    // came after the page's first image.
    describe('from one visit to the next', () => {
        const STARTED = vod(101, 4435, 6720);
        const WATCHED = vod(101, 6700, 6720);
        const FILM = movie(1, 101, 3);

        /** From now on the database answers when the test says so. */
        function answersByHand() {
            const answers: {
                resolve: (rows: PlaybackPositionData[]) => void;
                reject: (error: Error) => void;
            }[] = [];
            reads.mockImplementation(
                () =>
                    new Promise((resolve, reject) =>
                        answers.push({ resolve, reject })
                    )
            );
            return answers;
        }

        /** The page opened again, stopped at its first image. */
        function visit(entities: readonly DownloadLibraryEntity[]) {
            const fixture = TestBed.createComponent(DownloadDiskTabComponent);
            fixture.componentRef.setInput('entities', entities);
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            const settle = async () => {
                await new Promise((resolve) => setTimeout(resolve));
                await fixture.whenStable();
            };
            return {
                root,
                settle,
                leave: () => fixture.destroy(),
                film: (id = 1) => text(cellOf(root, `movie:${id}`)),
            };
        }

        it('shows at once what the last visit read, then what the database says', async () => {
            const seen = movie(2, 102, 2);
            const { fixture } = await render([FILM, seen], {
                'source-a': [
                    STARTED,
                    vod(102, 6100, 6720),
                    // Watched in streaming, not downloaded yet.
                    vod(103, 4435, 6720),
                ],
            });
            fixture.destroy();
            const answers = answersByHand();

            const page = visit([FILM, seen, movie(3, 103, 1)]);
            expect(page.film(1)).toBe('reste 38 min');
            expect(page.film(2)).toBe('Vu en entier');
            // Downloaded since: known, never « pas encore vu » on a guess.
            expect(page.film(3)).toBe('reste 38 min');
            expect(
                page.root.querySelector(
                    '[data-test-id="downloads-disk-finished"]'
                )
            ).not.toBeNull();

            // The database keeps the last word, asked once at each visit.
            answers[0].resolve([WATCHED]);
            await page.settle();
            expect(page.film(1)).toBe('Vu en entier');
            expect(page.film(2)).toBe('pas encore vu');
            expect(reads).toHaveBeenCalledTimes(2);
        });

        it('keeps an answer that lands once the page is left, never an older one, and what it shows when a read fails', async () => {
            const { fixture } = await render([FILM], {
                'source-a': [STARTED],
            });
            fixture.destroy();
            const answers = answersByHand();

            // Two visits, the second answered first.
            visit([FILM]).leave();
            const second = visit([FILM]);
            answers[1].resolve([WATCHED]);
            await second.settle();
            answers[0].resolve([STARTED]);
            await second.settle();
            expect(second.film()).toBe('Vu en entier');
            second.leave();

            // Left before its answer: the next visit opens on it.
            const third = visit([FILM]);
            third.leave();
            answers[2].resolve([STARTED]);
            await new Promise((resolve) => setTimeout(resolve));
            const last = visit([FILM]);
            expect(last.film()).toBe('reste 38 min');

            answers[3].reject(new Error('read failed'));
            await last.settle();
            expect(last.film()).toBe('reste 38 min');
        });
    });

    // Idea 140 (Hugo's pick): « un bouton « Choisir ce qui est fini » coche
    // ces films ; tu vois la place que ça libère, tu confirmes ».
    describe('« Choisir ce qui est fini »', () => {
        const FILM = movie(1, 101, 3_200_000_000);
        const STARTED = movie(2, 102, 1_000_000_000);
        const SEEN = series(
            'series:a:4',
            4,
            [
                [1, 1, 401],
                [1, 2, 402],
            ],
            2_400_000_000
        );
        // Its first episode alone was watched: the row would take the second.
        const HALF_SEEN = series(
            'series:a:5',
            5,
            [
                [1, 1, 501],
                [1, 2, 502],
            ],
            2_000_000_000
        );
        const POSITIONS = {
            'source-a': [
                vod(101, 6500, 6540),
                vod(102, 600, 6000),
                episode(4, 401, 2600, 2600),
                episode(4, 402, 2600, 2600),
                episode(5, 501, 2600, 2600),
            ],
        };

        function byTestId(root: HTMLElement, id: string): HTMLElement | null {
            return root.querySelector(`[data-test-id="${id}"]`);
        }

        function ticked(root: HTMLElement): (string | null)[] {
            return [
                ...root.querySelectorAll<HTMLInputElement>(
                    '[data-test-id="library-list-check"]'
                ),
            ]
                .filter((check) => check.checked)
                .map((check) => check.getAttribute('aria-label'));
        }

        it('ticks what he watched to the end, from the posters too, and says what it frees', async () => {
            const { fixture, root } = await render(
                [FILM, STARTED, SEEN, HALF_SEEN, REPLAY],
                POSITIONS,
                'posters'
            );
            const removed = jest.fn();
            fixture.componentInstance.removeMany.subscribe(removed);
            const finished = () => byTestId(root, 'downloads-disk-finished');
            expect(root.querySelector('app-download-library-list')).toBeNull();
            expect(text(finished())).toBe('Choisir ce qui est fini');
            expect(finished()?.getAttribute('aria-pressed')).toBe('false');

            finished()?.click();
            await fixture.whenStable();
            expect(ticked(root)).toEqual(['Choisir Film 1', 'Choisir Série 4']);
            expect(text(byTestId(root, 'library-list-chosen'))).toBe(
                '2 choisis · 5,2 Go'
            );
            expect(finished()?.getAttribute('aria-pressed')).toBe('true');
            // The view kept for the next visit is still the one he chose.
            expect(localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY)).toBe(
                'posters'
            );
            byTestId(root, 'library-list-remove-chosen')?.click();
            expect(
                removed.mock.calls[0][0].map(({ id }: DownloadItem) => id)
            ).toEqual([1, 40, 41]);

            finished()?.click();
            await fixture.whenStable();
            expect(ticked(root)).toEqual([]);
            expect(byTestId(root, 'library-list-bar')).toBeNull();
        });

        it('keeps what he ticked by hand, and ticks only what is on the screen', async () => {
            const { fixture, root } = await render(
                [FILM, STARTED, SEEN],
                POSITIONS
            );
            const press = async (id: string) => {
                byTestId(root, id)?.click();
                await fixture.whenStable();
            };
            root.querySelector<HTMLInputElement>(
                '[data-test-id="library-list-row-movie:2"] input'
            )?.click();
            await fixture.whenStable();
            await press('downloads-disk-finished');
            expect(ticked(root)).toHaveLength(3);
            await press('downloads-disk-finished');
            expect(ticked(root)).toEqual(['Choisir Film 2']);

            await press('downloads-disk-kind-movies');
            await press('downloads-disk-finished');
            await press('downloads-disk-kind-all');
            expect(ticked(root)).toEqual(['Choisir Film 1', 'Choisir Film 2']);

            // Back to the posters: the ticks leave with the list, as before.
            await press('downloads-disk-view-posters');
            await press('downloads-disk-view-list');
            expect(ticked(root)).toEqual([]);
        });

        it('ticks nothing on a guess, and goes when nothing on the screen is finished', async () => {
            const { fixture, root } = await render(
                [FILM, HALF_SEEN, movie(3, 301, 1, 'source-b')],
                { ...POSITIONS, 'source-b': new Error('read failed') }
            );
            byTestId(root, 'downloads-disk-finished')?.click();
            await fixture.whenStable();
            expect(ticked(root)).toEqual(['Choisir Film 1']);

            byTestId(root, 'downloads-disk-kind-series')?.click();
            await fixture.whenStable();
            expect(byTestId(root, 'downloads-disk-finished')).toBeNull();
        });
    });
});
