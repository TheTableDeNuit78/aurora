import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    buildFavoritesEmptyGestures,
    buildFavoritesEmptySentence,
    FAVORITES_EMPTY_PILLS,
    LoadedCatalogSource,
    loadedCatalogSizes,
} from './unified-collection-favorites-empty';

describe('buildFavoritesEmptySentence (the old app sentence with the real sizes)', () => {
    const BODY = 'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY';
    const BODY_SIZES = 'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY_SIZES';

    it('names both sizes grouped as French writes them (« 106 174 films et 21 738 chaînes »)', () => {
        const sentence = buildFavoritesEmptySentence(
            { movies: 106174, channels: 21738 },
            'fr'
        );
        expect(sentence.key).toBe(BODY_SIZES);
        expect(sentence.sizes?.movies.key).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.MOVIES_COUNT_OTHER'
        );
        expect(sentence.sizes?.channels.key).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.CHANNELS_COUNT_OTHER'
        );
        // fr-FR groups with a narrow no-break space, never a comma or nothing.
        expect(sentence.sizes?.movies.count).toMatch(/^106\s174$/u);
        expect(sentence.sizes?.channels.count).toMatch(/^21\s738$/u);
    });

    it('groups in the app language: English writes a comma', () => {
        const sentence = buildFavoritesEmptySentence(
            { movies: 106174, channels: 21738 },
            'en'
        );
        expect(sentence.sizes?.movies.count).toBe('106,174');
        expect(sentence.sizes?.channels.count).toBe('21,738');
    });

    it('says one film and one channel in the singular', () => {
        const sentence = buildFavoritesEmptySentence(
            { movies: 1, channels: 1 },
            'fr'
        );
        expect(sentence.sizes?.movies).toEqual({
            key: 'WORKSPACE.GLOBAL_FAVORITES.MOVIES_COUNT_ONE',
            count: '1',
        });
        expect(sentence.sizes?.channels).toEqual({
            key: 'WORKSPACE.GLOBAL_FAVORITES.CHANNELS_COUNT_ONE',
            count: '1',
        });
    });

    it('keeps « tout le catalogue » while a size is unknown or empty: no number it has not got', () => {
        for (const sizes of [
            null,
            { movies: 0, channels: 21738 },
            { movies: 106174, channels: 0 },
        ]) {
            expect(buildFavoritesEmptySentence(sizes, 'fr')).toEqual({
                key: BODY,
                sizes: null,
            });
        }
    });
});

describe('loadedCatalogSizes (only what the active account already holds)', () => {
    function source(
        overrides: Partial<{
            playlistId: string | null;
            vodStreamsPlaylistId: string | null;
            movies: number;
            channels: number;
            live: string;
            vod: string;
        }> = {}
    ): LoadedCatalogSource {
        const o = {
            playlistId: 'p1',
            vodStreamsPlaylistId: 'p1',
            movies: 3,
            channels: 2,
            live: 'ready',
            vod: 'ready',
            ...overrides,
        };
        return {
            playlistId: () => o.playlistId,
            vodStreamsPlaylistId: () => o.vodStreamsPlaylistId,
            vodStreams: () => new Array(o.movies),
            liveStreams: () => new Array(o.channels),
            contentLoadStateByType: () => ({ live: o.live, vod: o.vod }),
        };
    }

    it('counts the films and channels of the account on screen once both lists are read', () => {
        expect(loadedCatalogSizes(source(), 'p1')).toEqual({
            movies: 3,
            channels: 2,
        });
    });

    it('gives nothing for another account, or with no active account', () => {
        expect(loadedCatalogSizes(source(), 'p2')).toBeNull();
        expect(loadedCatalogSizes(source(), undefined)).toBeNull();
        expect(
            loadedCatalogSizes(source({ vodStreamsPlaylistId: 'p2' }), 'p1')
        ).toBeNull();
    });

    it('gives nothing while a list is still loading or failed', () => {
        expect(loadedCatalogSizes(source({ vod: 'loading' }), 'p1')).toBeNull();
        expect(loadedCatalogSizes(source({ live: 'error' }), 'p1')).toBeNull();
    });
});

describe('buildFavoritesEmptyGestures (Aurora empty favourites)', () => {
    it('leads an Xtream account to its live, vod and series pages, in that order', () => {
        const gestures = buildFavoritesEmptyGestures('xtream', 'p1');
        expect(gestures.map((g) => g.key)).toEqual(['live', 'movie', 'series']);
        expect(gestures.map((g) => g.path)).toEqual([
            ['/workspace', 'xtreams', 'p1', 'live'],
            ['/workspace', 'xtreams', 'p1', 'vod'],
            ['/workspace', 'xtreams', 'p1', 'series'],
        ]);
        expect(gestures.map((g) => g.titleKey)).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_LIVE_TITLE',
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_MOVIES_TITLE',
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_SERIES_TITLE',
        ]);
        expect(gestures[2].detailKey).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_SERIES_DETAIL'
        );
    });

    /**
     * 3R-FAVORIS-VIDE-ETOILE-FAUSSE-F6: the old app's words sent to « the
     * top of each poster » and « the end of each row », where the star no
     * longer is. One text for the PC and the phone (C471), so each names
     * a place true on both; the star is read there, in the code.
     */
    it('says where the star is, on the PC as on a phone', () => {
        const repo = join(__dirname, '../../../../../../../..');
        const read = (path: string) =>
            readFileSync(join(repo, path), 'utf8').replace(/\s+/g, ' ');
        const words = (lang: 'fr' | 'en') => {
            const { GESTURE_LIVE_DETAIL, GESTURE_MOVIES_DETAIL } = JSON.parse(
                read(`apps/web/src/assets/i18n/${lang}.json`)
            ).WORKSPACE.GLOBAL_FAVORITES;
            return [GESTURE_LIVE_DETAIL, GESTURE_MOVIES_DETAIL];
        };
        expect(words('fr')).toEqual([
            'l’étoile est à droite de chaque chaîne, dans Direct',
            'l’étoile est sur la fiche de chaque film',
        ]);
        expect(words('en')).toEqual([
            'the star is on the right of each channel, in Live TV',
            "the star is on each movie's page",
        ]);

        // Direct: the PC's tiles, then the phone's rows.
        const grid = 'libs/portal/shared/ui/src/lib/components/grid-list';
        expect(read(`${grid}/grid-list-tiles.scss`)).toMatch(
            /\.grid-card-fav \{ top: 8px; right: 8px;/
        );
        expect(read(`${grid}/grid-list-channels-phone.scss`)).toMatch(
            /\.grid-card-fav \{[^}]*justify-self: end;/
        );
        // A film's page, Xtream's then Stalker's; the poster is no place to
        // name: the phone's sheet hides its star.
        for (const page of [
            'libs/portal/xtream/feature/src/lib/vod-details/vod-details-route.component.html',
            'libs/ui/playback/src/lib/vod-details/vod-details.component.html',
        ]) {
            expect(read(page)).toContain('testId="vod-favorite-toggle"');
        }
        expect(read(`${grid}/grid-list-phone.scss`)).toMatch(
            /\.grid-card-fav-zone \{ display: none;/
        );
    });

    it('uses the itv section for a Stalker account', () => {
        const [live, movie] = buildFavoritesEmptyGestures('stalker', 's1');
        expect(live.path).toEqual(['/workspace', 'stalker', 's1', 'itv']);
        expect(movie.path).toEqual(['/workspace', 'stalker', 's1', 'vod']);
    });

    it('gives an M3U playlist only its channels: no movies, no series', () => {
        expect(
            buildFavoritesEmptyGestures('m3u', 'm1').map((g) => g.path)
        ).toEqual([['/workspace', 'playlists', 'm1', 'all'], null, null]);
    });

    it('disables every card without an active account', () => {
        expect(
            buildFavoritesEmptyGestures(undefined, undefined).map((g) => g.path)
        ).toEqual([null, null, null]);
        expect(
            buildFavoritesEmptyGestures('xtream', undefined).map((g) => g.path)
        ).toEqual([null, null, null]);
    });

    it('lists the four pills of the old app: All, Channels, Movies, Series', () => {
        expect(FAVORITES_EMPTY_PILLS.map((p) => p.key)).toEqual([
            'all',
            'live',
            'movie',
            'series',
        ]);
    });
});
