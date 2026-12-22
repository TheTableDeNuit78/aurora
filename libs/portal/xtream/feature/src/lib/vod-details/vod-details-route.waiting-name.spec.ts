import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    IXtreamDataSource,
    XTREAM_DATA_SOURCE,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    XtreamVodDetails,
    XtreamVodInfo,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { ContentHeroComponent } from '@iptvnator/ui/components';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';
import { VodDetailsSelectionService } from './vod-details-selection.service';

type RowLookup = IXtreamDataSource['getContentByXtreamId'];

/**
 * 3B-FICHE-ATTENTE-NOM (4 Dec 2026): a film's sheet opened before the film
 * list loaded (a link, the search, Home) showed the loading screen while its
 * provider's detail was on its way — when the film's own database row, read
 * for this very sheet (3B-FICHE-SANS-DETAIL-NOM), had its name and poster.
 * Under Electron the waiting head now takes them from the row, the detail
 * then fills it; no second read, never another film's row, nothing on the web.
 */
describe('VodDetailsRouteComponent — the waiting head named from its row (3B-FICHE-ATTENTE-NOM)', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const lookup = jest.fn<ReturnType<RowLookup>, Parameters<RowLookup>>();

    async function setup(sqlite: boolean): Promise<void> {
        await configureVodDetailsRouteTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: sqlite },
            },
            {
                provide: XTREAM_DATA_SOURCE,
                useValue: { getContentByXtreamId: lookup } satisfies Pick<
                    IXtreamDataSource,
                    'getContentByXtreamId'
                >,
            },
        ]);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    }

    /** The film's own row, as the local database answers it. */
    const row = (
        xtreamId: number,
        title: string,
        poster = 'row-poster.jpg'
    ): XtreamContentItem => ({
        id: xtreamId - 650000,
        category_id: 235,
        title,
        rating: '6.1',
        added: '1764000000',
        poster_url: poster,
        xtream_id: xtreamId,
        type: 'movie',
    });
    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((done) => (resolve = done));
        return { promise, resolve };
    }

    beforeEach(() => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        lookup.mockReset();
        lookup.mockImplementation(async (id) =>
            id === 650020 ? row(650020, 'The Odyssey (TELESYNC)') : null
        );
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        // The list is not loaded: the harness's reset keeps its playlist id.
        stubs.vodStreamsPlaylistId.set(null);
        stubs.vodStreams.set([]);
    });

    afterEach(() => {
        fixture?.destroy();
        restoreLogging?.();
    });

    const host = () => fixture.nativeElement as HTMLElement;
    /** The head's name, as drawn. */
    const headName = () =>
        host().querySelector('.details__title')?.textContent ?? null;
    /** The head's poster, as drawn. */
    const headPoster = () =>
        host().querySelector('img.poster__image')?.getAttribute('src') ?? null;
    const skeleton = () =>
        host().querySelector('[data-test-id="hero-skeleton"]');
    const hero = () =>
        fixture.debugElement.query(By.directive(ContentHeroComponent))
            .componentInstance as ContentHeroComponent;
    const selection = () =>
        fixture.debugElement.injector.get(VodDetailsSelectionService);
    const settle = async (until: () => boolean) => {
        for (let attempt = 0; attempt < 30 && !until(); attempt += 1) {
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
    };
    const detailInfo: XtreamVodInfo = {
        kinopoisk_url: '',
        tmdb_id: '',
        name: 'The Odyssey',
        o_name: '',
        cover_big: 'cover.jpg',
        movie_image: 'cover.jpg',
        releasedate: '2026-07-17',
        episode_run_time: 0,
        youtube_trailer: '',
        director: '',
        actors: '',
        cast: '',
        description: 'A long way home.',
        plot: '',
        age: '',
        mpaa_rating: '',
        rating_count_kinopoisk: 0,
        country: '',
        genre: '',
        backdrop_path: [],
        duration_secs: 0,
        duration: '',
        video: [],
        audio: [],
        bitrate: 0,
        rating: '',
    };
    const loadedFilm = (): XtreamVodDetails => ({
        info: detailInfo,
        movie_data: {
            stream_id: 650020,
            name: 'The Odyssey (TELESYNC)',
            added: '1764000000',
            category_id: '235',
            container_extension: 'mp4',
            custom_sid: null,
            direct_source: '',
        },
    });

    describe('under Electron', () => {
        beforeEach(async () => {
            await setup(true);
        });

        it("draws the row's name and poster while the detail is on its way, with one read", async () => {
            fixture.detectChanges();
            await settle(() => headName() !== null);

            expect(headName()).toBe('The Odyssey (TELESYNC)');
            expect(headPoster()).toBe('row-poster.jpg');
            expect(skeleton()).toBeNull();
            // The rest keeps its grey place until the detail comes.
            expect(hero().pending()).toBe(true);
            expect(lookup).toHaveBeenCalledTimes(1);
            expect(lookup).toHaveBeenCalledWith(650020, 'playlist-1', 'movie');
        });

        it('lets the detail win once it arrives, still with one read', async () => {
            fixture.detectChanges();
            await settle(() => headName() !== null);
            expect(headName()).toBe('The Odyssey (TELESYNC)');

            stubs.selectedItem.set(loadedFilm());
            await settle(() => headName() === 'The Odyssey');

            expect(headName()).toBe('The Odyssey');
            expect(hero().pending()).toBe(false);
            expect(selection().catalogPreview()).toBeNull();
            expect(lookup).toHaveBeenCalledTimes(1);
        });

        it('draws no head for a row with a blank title — never « VOD <id> »', async () => {
            lookup.mockResolvedValue(row(650020, '  '));
            fixture.detectChanges();
            await settle(() => false);

            expect(lookup).toHaveBeenCalledTimes(1);
            expect(selection().catalogPreview()).toBeNull();
            expect(skeleton()).not.toBeNull();
            expect(headName()).toBeNull();
            expect(host().textContent).not.toContain('VOD 650020');
        });

        it("keeps the loaded list's name and poster over the row's", async () => {
            const listItem: Partial<XtreamVodStream> & {
                xtream_id: number;
                title: string;
                poster_url: string;
            } = {
                xtream_id: 650020,
                title: 'Liste Odyssey',
                poster_url: 'list-poster.jpg',
            };
            stubs.vodStreamsPlaylistId.set('playlist-1');
            stubs.vodStreams.set([listItem]);
            fixture.detectChanges();
            await settle(() => lookup.mock.calls.length > 0);
            // The row answered (it brings the backdrop and year): the list stays.
            await settle(() => false);

            expect(headName()).toBe('Liste Odyssey');
            expect(headPoster()).toBe('list-poster.jpg');
        });

        it("never keeps the first film's row once another film opens", async () => {
            const second = deferred<XtreamContentItem | null>();
            lookup.mockImplementation((id) =>
                id === 650020
                    ? Promise.resolve(row(650020, 'The Odyssey (TELESYNC)'))
                    : second.promise
            );
            fixture.detectChanges();
            await settle(() => headName() !== null);
            expect(headName()).toBe('The Odyssey (TELESYNC)');

            stubs.routeParams.next({ vodId: '650021', categoryId: '235' });
            await settle(() => lookup.mock.calls.length > 1);
            await settle(() => false);

            expect(lookup).toHaveBeenLastCalledWith(
                650021,
                'playlist-1',
                'movie'
            );
            expect(headName()).not.toBe('The Odyssey (TELESYNC)');
            expect(headPoster()).not.toBe('row-poster.jpg');
            expect(skeleton()).not.toBeNull();
        });

        it("never names the film after another film's row answered late", async () => {
            const first = deferred<XtreamContentItem | null>();
            lookup.mockImplementation((id) =>
                id === 650020 ? first.promise : Promise.resolve(null)
            );
            fixture.detectChanges();
            await settle(() => lookup.mock.calls.length > 0);

            stubs.routeParams.next({ vodId: '650021', categoryId: '235' });
            await settle(() => lookup.mock.calls.length > 1);
            first.resolve(row(650020, 'The Odyssey (TELESYNC)'));
            await settle(() => false);

            expect(lookup).toHaveBeenCalledTimes(2);
            expect(headName()).not.toBe('The Odyssey (TELESYNC)');
            expect(selection().catalogPreview()).toBeNull();
            expect(skeleton()).not.toBeNull();
        });

        it("keeps the row's head and says the failure under it once the detail failed (C487 C)", async () => {
            // 3R-FICHE-HORS-LIGNE-F5 (Hugo, 10 Dec 2026 at 20:54: « impossible
            // de charger cette fiche. C'est quand je n'ai pas de connexion »).
            fixture.detectChanges();
            await settle(() => headName() !== null);
            expect(headName()).toBe('The Odyssey (TELESYNC)');
            const reads = lookup.mock.calls.length;

            stubs.detailsError.set('HTTP Error: Not Found');
            fixture.detectChanges();

            expect(host().querySelector('.error-title')).toBeNull();
            expect(headName()).toBe('The Odyssey (TELESYNC)');
            expect(selection().catalogPreview()).not.toBeNull();
            expect(
                host()
                    .querySelector('[data-testid="vod-detail-failure-text"]')
                    ?.textContent?.trim()
            ).toBe('PORTALS.DETAIL.LOAD_FAILED');
            // The same row, read once.
            expect(lookup.mock.calls.length).toBe(reads);
        });

        it('leaves nothing behind when the sheet closes during the wait', async () => {
            const first = deferred<XtreamContentItem | null>();
            lookup.mockReturnValue(first.promise);
            const errors = jest.spyOn(console, 'error');
            try {
                fixture.detectChanges();
                await settle(() => lookup.mock.calls.length > 0);

                fixture.destroy();
                first.resolve(row(650020, 'The Odyssey (TELESYNC)'));
                await new Promise<void>((resolve) => setTimeout(resolve));

                expect(lookup).toHaveBeenCalledTimes(1);
                expect(errors).not.toHaveBeenCalled();
            } finally {
                errors.mockRestore();
            }
        });
    });

    describe('on the web', () => {
        beforeEach(async () => {
            await setup(false);
        });

        it('reads nothing and waits as before', async () => {
            fixture.detectChanges();
            await settle(() => false);

            expect(lookup).not.toHaveBeenCalled();
            expect(selection().catalogPreview()).toBeNull();
            expect(skeleton()).not.toBeNull();
            expect(headName()).toBeNull();
        });
    });
});
