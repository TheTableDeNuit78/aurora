import type {
    StalkerVodItem,
    VodDetailsItem,
    XtreamVodItem,
} from '@iptvnator/shared/interfaces';
import { vodTmdbMatch } from './vod-tmdb-match.util';

// C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
// suivent »): the shared movie sheet gives « Corriger la correspondance TMDB »
// the name its choice is kept under — the list's name for Xtream (the card's),
// the provider's for Stalker (as its TMDB pass reads it).
describe('vodTmdbMatch', () => {
    const xtream = {
        type: 'xtream',
        playlistId: 'source-a',
        vodId: 650020,
        data: {
            info: { name: 'The Odyssey', tmdb_id: 1033462 },
            movie_data: { stream_id: 650020, name: 'FR - The Odyssey (2026)' },
        },
    } as unknown as XtreamVodItem;

    const stalker = {
        type: 'stalker',
        playlistId: 'portal-b',
        cmd: '/media/42.mpg',
        data: {
            id: '42',
            cmd: '/media/42.mpg',
            info: {
                name: "L'Odyssée",
                tmdb_provider_info: { name: 'RU - Одиссея (2026)' },
            },
        },
    } as unknown as StalkerVodItem;

    it('keeps an Xtream film choice under its list name', () => {
        expect(vodTmdbMatch(xtream, 'The Odyssey')).toEqual({
            identity: {
                provider: 'xtream',
                playlistId: 'source-a',
                mediaType: 'movie',
                itemId: '650020',
                title: 'FR - The Odyssey (2026)',
            },
            title: 'The Odyssey',
            tmdbId: 1033462,
        });
    });

    it('keeps an enriched Stalker film choice under the provider name', () => {
        expect(vodTmdbMatch(stalker, "L'Odyssée")?.identity).toEqual({
            provider: 'stalker',
            catalog: 'vod',
            playlistId: 'portal-b',
            mediaType: 'movie',
            itemId: '42',
            title: 'RU - Одиссея (2026)',
        });
    });

    it('reads the Stalker name itself before enrichment', () => {
        const plain = {
            ...stalker,
            data: { ...stalker.data, info: { name: 'RU - Одиссея (2026)' } },
        } as unknown as VodDetailsItem;
        expect(vodTmdbMatch(plain, 'x')?.identity.title).toBe(
            'RU - Одиссея (2026)'
        );
    });

    it('keeps the choice for the item alone without a list name', () => {
        const nameless = {
            ...xtream,
            data: { ...xtream.data, movie_data: { stream_id: 650020 } },
        } as unknown as VodDetailsItem;
        expect(
            vodTmdbMatch(nameless, 'The Odyssey')?.identity.title
        ).toBeNull();
    });
});
