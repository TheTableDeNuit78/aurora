import {
    CATALOG_FEATURED_NEW_DAYS,
    pickCatalogFeatured,
} from './catalog-featured';

const NOW = 1_800_000_000;
const DAY = 86_400;

describe('pickCatalogFeatured', () => {
    it('features nothing over an empty page', () => {
        expect(pickCatalogFeatured([], NOW)).toBeNull();
    });

    it('features the most recently added title that has artwork', () => {
        const featured = pickCatalogFeatured(
            [
                { xtream_id: 1, title: 'Old', cover: 'a.jpg', added: NOW - 9 * DAY },
                { xtream_id: 2, title: 'Newest, no art', added: NOW - DAY },
                { xtream_id: 3, title: 'New', poster_url: 'b.jpg', added: NOW - 2 * DAY },
            ],
            NOW
        );

        expect(featured?.item.xtream_id).toBe(3);
        expect(featured?.title).toBe('New');
        expect(featured?.poster).toBe('b.jpg');
        expect(featured?.recentlyAdded).toBe(true);
    });

    it('reads Xtream unix seconds given as text and Stalker date strings', () => {
        const xtream = pickCatalogFeatured(
            [{ title: 'X', stream_icon: 'x.png', added: String(NOW - DAY) }],
            NOW
        );
        const stalker = pickCatalogFeatured(
            [
                {
                    name: 'S',
                    cover: 's.png',
                    added: new Date((NOW - DAY) * 1000).toISOString(),
                },
            ],
            NOW
        );

        expect(xtream?.recentlyAdded).toBe(true);
        expect(stalker?.recentlyAdded).toBe(true);
        expect(stalker?.title).toBe('S');
    });

    it(`is no longer recently added after ${CATALOG_FEATURED_NEW_DAYS} days, nor with a date in the future`, () => {
        const old = pickCatalogFeatured(
            [{ title: 'Old', cover: 'a.jpg', added: NOW - CATALOG_FEATURED_NEW_DAYS * DAY }],
            NOW
        );
        const future = pickCatalogFeatured(
            [{ title: 'Later', cover: 'a.jpg', added: NOW + DAY }],
            NOW
        );

        expect(old?.recentlyAdded).toBe(false);
        expect(future?.recentlyAdded).toBe(false);
    });

    it('skips blank provider artwork and falls back to the first title without any', () => {
        const featured = pickCatalogFeatured(
            [
                { title: 'First', stream_icon: 'http://x/blank-icon.png' },
                { title: 'Second', cover: '  ' },
            ],
            NOW
        );

        expect(featured?.title).toBe('First');
        expect(featured?.poster).toBeNull();
        expect(featured?.recentlyAdded).toBe(false);
    });

    it('shows the year and the rating the provider gives, and nothing for stand-ins', () => {
        const withFacts = pickCatalogFeatured(
            [{ title: 'Dune (2021)', cover: 'd.jpg', rating_imdb: '8.04', rating: '6' }],
            NOW
        );
        const ownYear = pickCatalogFeatured(
            [{ title: 'Dune', cover: 'd.jpg', year: 2024, rating: 'N/A' }],
            NOW
        );
        const none = pickCatalogFeatured(
            [{ title: 'Dune', cover: 'd.jpg', rating: '0' }],
            NOW
        );

        expect(withFacts?.year).toBe('2021');
        expect(withFacts?.rating).toBe('8.0');
        expect(ownYear?.year).toBe('2024');
        expect(ownYear?.rating).toBeNull();
        expect(none?.year).toBeNull();
        expect(none?.rating).toBeNull();
    });

    it('prefers title, then the original name, then the name', () => {
        expect(
            pickCatalogFeatured([{ o_name: 'Original', name: 'N', cover: 'c' }], NOW)
                ?.title
        ).toBe('Original');
        expect(pickCatalogFeatured([{ cover: 'c' }], NOW)?.title).toBe('');
    });
});
