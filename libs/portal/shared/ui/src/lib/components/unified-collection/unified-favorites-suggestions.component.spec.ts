import { ComponentFixture } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';

/**
 * « Tu regardes souvent ça » (C93 A, Hugo, 20 Nov 2026 at 03:33;
 * `notes/ecrans-ancien/favoris.md` § 4, old app `FavoritesPage.tsx:224-260`):
 * the empty Favourites screen shows up to eight rows of the history, 16/9,
 * named, a click opening the row as the history does. Never while favourites
 * are on screen, nothing without a history, no time watched (C90 A). Tested
 * through the page, which places `app-unified-favorites-suggestions` in that
 * screen and opens what it hands back.
 */
describe('UnifiedCollectionPageComponent — « Tu regardes souvent ça » (C93 A)', () => {
    const bed = unifiedCollectionPageBed();
    const { favoritesData, recentData, router } = bed;
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    const film = (
        index: number,
        extra: Partial<UnifiedCollectionItem> = {}
    ): UnifiedCollectionItem => ({
        uid: `xtream::playlist-1::${index}`,
        name: `Film ${index}`,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'playlist-1',
        playlistName: 'Playlist One',
        xtreamId: index,
        posterUrl: `https://example.com/film-${index}.jpg`,
        ...extra,
    });

    beforeEach(async () => {
        fixture = await bed.setUp();
        favoritesData.getFavorites.mockResolvedValue([]);
        recentData.getRecentItems.mockResolvedValue([]);
    });

    /** Until the favourites and then the history have answered. */
    async function settle(): Promise<void> {
        for (let i = 0; i < 6; i++) {
            fixture.detectChanges();
            await fixture.whenStable();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        fixture.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const section = () =>
        host().querySelector('[data-test-id="favorites-suggestions"]');
    const thumbnails = () =>
        Array.from(
            host().querySelectorAll<HTMLButtonElement>('.fav-suggestions__item')
        );

    it('draws up to eight of the history’s rows under the empty screen, newest first, named', async () => {
        recentData.getRecentItems.mockResolvedValue([
            film(1, { posterUrl: null, logo: null, name: 'Canal Plus' }),
            ...Array.from({ length: 9 }, (_, i) => film(i + 2)),
        ]);
        await settle();

        expect(host().querySelector('.fav-empty')).not.toBeNull();
        expect(recentData.getRecentItems).toHaveBeenLastCalledWith(
            'all',
            undefined,
            undefined
        );
        expect(
            section()
                ?.querySelector('h3.fav-suggestions__title')
                ?.textContent?.trim()
        ).toBe('WORKSPACE.GLOBAL_FAVORITES.SUGGESTIONS_TITLE');
        expect(
            section()
                ?.querySelector('.fav-suggestions__note')
                ?.textContent?.trim()
        ).toBe('WORKSPACE.GLOBAL_FAVORITES.SUGGESTIONS_NOTE');

        const shown = thumbnails();
        expect(shown).toHaveLength(8);
        expect(
            shown.map((button) =>
                button
                    .querySelector('.fav-suggestions__name')
                    ?.textContent?.trim()
            )
        ).toEqual([
            'Canal Plus',
            'Film 2',
            'Film 3',
            'Film 4',
            'Film 5',
            'Film 6',
            'Film 7',
            'Film 8',
        ]);
        expect(shown[1].getAttribute('title')).toBe('Film 2');
        // No picture: its initials alone, as the old thumbnail — the same
        // initials as Direct's tiles (`channelInitials`).
        expect(shown[0].querySelector('img')).toBeNull();
        expect(
            shown[0]
                .querySelector('.fav-suggestions__initials')
                ?.textContent?.trim()
        ).toBe('CA');
        // A picture covers its initials once it has loaded.
        const image = shown[1].querySelector('img') as HTMLImageElement;
        expect(image.getAttribute('src')).toBe(
            'https://example.com/film-2.jpg'
        );
        expect(image.classList).not.toContain('is-loaded');
        image.dispatchEvent(new Event('load'));
        expect(image.classList).toContain('is-loaded');
        // Never how long nor how many: the row says nothing else (C90 A).
        expect(section()?.textContent).not.toMatch(/\d+\s*(min|h|%)/u);
    });

    it('draws no row without a history, the empty screen unchanged', async () => {
        await settle();

        expect(host().querySelector('.fav-empty')).not.toBeNull();
        expect(host().querySelectorAll('.fav-empty__gesture')).toHaveLength(3);
        expect(section()).toBeNull();
    });

    it('reads no history while favourites are on screen, and shows it on a kind’s empty pill', async () => {
        favoritesData.getFavorites.mockResolvedValue([film(42)]);
        recentData.getRecentItems.mockResolvedValue([film(1), film(2)]);
        await settle();

        expect(host().querySelector('.fav-empty')).toBeNull();
        expect(recentData.getRecentItems).not.toHaveBeenCalled();
        expect(section()).toBeNull();

        host()
            .querySelector<HTMLButtonElement>('.fav-pill[data-pill="series"]')
            ?.click();
        await settle();

        expect(host().querySelector('.fav-empty')).not.toBeNull();
        expect(recentData.getRecentItems).toHaveBeenCalledTimes(1);
        expect(thumbnails()).toHaveLength(2);
    });

    it('keeps a foreign-language title out under « French content only »', async () => {
        recentData.getRecentItems.mockResolvedValue([
            film(1, { name: 'DE - Der Film' }),
            film(2, { name: 'FR - Le Film' }),
        ]);
        await settle();

        expect(
            thumbnails().map((button) => button.getAttribute('title'))
        ).toEqual(['FR - Le Film']);
    });

    // C142 a (Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film en
    // fr »): one the listening heard in French stays, as in the catalog.
    it('keeps a foreign title the listening heard in French', async () => {
        const electron = window as { electron?: unknown };
        const saved = electron.electron;
        electron.electron = {
            ...(saved as object),
            dbGetAppState: jest.fn(async (key: string) =>
                key === 'aurora:heard-french:playlist-1'
                    ? JSON.stringify({
                          'movie:1': {
                              f: true,
                              v: 'french',
                              n: 'DE - Der Film',
                              t: 1,
                          },
                      })
                    : null
            ),
        };
        try {
            recentData.getRecentItems.mockResolvedValue([
                film(1, { name: 'DE - Der Film' }),
                film(2, { name: 'FR - Le Film' }),
                film(3, { name: 'AR - Al Film' }),
            ]);
            await settle();

            expect(
                thumbnails().map((button) => button.getAttribute('title'))
            ).toEqual(['DE - Der Film', 'FR - Le Film']);
        } finally {
            electron.electron = saved;
        }
    });

    it('opens a row as the history does', async () => {
        const dune = film(7, { name: 'Dune' });
        recentData.getRecentItems.mockResolvedValue([dune]);
        await settle();
        router.navigate.mockClear();

        thumbnails()[0].click();

        expect(router.navigate).toHaveBeenCalledTimes(1);
        const [link, extras] = router.navigate.mock.calls[0];
        expect(link).toEqual(['/workspace', 'global-favorites']);
        expect(JSON.stringify(extras?.state)).toContain('"name":"Dune"');
    });

    it('reads the history again when it changes elsewhere', async () => {
        recentData.getRecentItems.mockResolvedValue([film(1)]);
        await settle();
        expect(thumbnails()).toHaveLength(1);
        const reads = recentData.getRecentItems.mock.calls.length;

        recentData.getRecentItems.mockResolvedValue([]);
        window.dispatchEvent(new Event('iptvnator-history-changed'));
        await settle();

        expect(recentData.getRecentItems.mock.calls.length).toBe(reads + 1);
        expect(section()).toBeNull();
    });

    it('reads no history on the history page itself', async () => {
        fixture.componentRef.setInput('mode', 'recent');
        await settle();

        expect(section()).toBeNull();
        expect(recentData.getRecentItems).toHaveBeenCalledTimes(1);
    });
});
