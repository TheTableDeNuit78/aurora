import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';

/**
 * 3R-TEL-FAVORIS-VIDE-F5 (the phone's mock-ups, Hugo, 9 Dec 2026 at 03:02 :
 * « apres tes taches fini tu termines les maquettes du telephone »): the
 * empty Favourites as `favoris-vide.html` draws them — « Voir les films »,
 * « Par où commencer », each way with the bottom bar's icon and a chevron —
 * and the host's mark by which the phone's sheet hides the field and the
 * pills. The PC hides the new pieces, the phone's sheet draws them
 * (`unified-collection-page-phone.spec.ts`).
 */
const REPO = join(__dirname, '../../../../../../../..');
const i18n = (lang: 'fr' | 'en') =>
    JSON.parse(
        readFileSync(
            join(REPO, `apps/web/src/assets/i18n/${lang}.json`),
            'utf8'
        )
    );
const BOTTOM_BAR = readFileSync(
    join(
        REPO,
        'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-bottom-bar/workspace-shell-bottom-bar.component.html'
    ),
    'utf8'
).replace(/\s+/g, ' ');

describe('UnifiedCollectionPageComponent — the empty Favourites on a phone', () => {
    const bed = unifiedCollectionPageBed();
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;
    const host = () => fixture.nativeElement as HTMLElement;
    const seeMovies = () =>
        host().querySelector<HTMLButtonElement>('.fav-empty__see-movies');

    beforeEach(async () => {
        fixture = await bed.setUp();
    });

    afterEach(() => window.history.replaceState({}, document.title));

    async function show(
        items: UnifiedCollectionItem[],
        portalType = 'xtream',
        /** `null`: no active account (`undefined` would take the default). */
        playlistId: string | null = 'playlist-1'
    ): Promise<void> {
        fixture.componentRef.setInput('portalType', portalType);
        fixture.componentRef.setInput('playlistId', playlistId ?? undefined);
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set(items);
        fixture.detectChanges();
    }

    it('« Voir les films » leads to the account’s films, and only where it has some', async () => {
        await show([], 'xtream', 'playlist-1');
        expect(seeMovies()?.textContent?.trim()).toBe(
            'WORKSPACE.HISTORY.SEE_MOVIES'
        );
        seeMovies()?.click();
        expect(bed.router.navigate).toHaveBeenLastCalledWith([
            '/workspace',
            'xtreams',
            'playlist-1',
            'vod',
        ]);

        // Another account reloads the page: read again, each time.
        await show([], 'stalker', 'playlist-1');
        seeMovies()?.click();
        expect(bed.router.navigate).toHaveBeenLastCalledWith([
            '/workspace',
            'stalker',
            'playlist-1',
            'vod',
        ]);

        // An M3U playlist has no films; no active account, nowhere to go —
        // while the three ways are still drawn.
        await show([], 'm3u', 'playlist-1');
        expect(host().querySelectorAll('.fav-empty__gesture')).toHaveLength(3);
        expect(seeMovies()).toBeNull();
        await show([], 'xtream', null);
        expect(host().querySelectorAll('.fav-empty__gesture')).toHaveLength(3);
        expect(seeMovies()).toBeNull();
        expect(bed.router.navigate).toHaveBeenCalledTimes(2);

        // The words: the history's own « Voir les films », in both languages.
        expect(i18n('fr').WORKSPACE.HISTORY.SEE_MOVIES).toBe('Voir les films');
        expect(i18n('en').WORKSPACE.HISTORY.SEE_MOVIES).toBe('See films');
    });

    it('« Par où commencer » over the three ways, each with the bottom bar’s icon, its words and a chevron', async () => {
        await show([]);
        const start = host().querySelector('h2.fav-empty__start');
        expect(start?.textContent?.trim()).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.START_HERE'
        );
        expect(i18n('fr').WORKSPACE.GLOBAL_FAVORITES.START_HERE).toBe(
            'Par où commencer'
        );
        expect(i18n('en').WORKSPACE.GLOBAL_FAVORITES.START_HERE).toBe(
            'Where to start'
        );
        // Right above the list of the ways.
        expect(start?.nextElementSibling?.classList).toContain(
            'fav-empty__gestures'
        );

        const ways = Array.from(
            host().querySelectorAll<HTMLButtonElement>('.fav-empty__gesture')
        );
        expect(ways).toHaveLength(3);
        const marks = {
            live: 'M8 3l4 4 4-4',
            movie: 'M3 9h18M8 4v5M16 4v5',
            series: 'M6 4h12',
        };
        ways.forEach((way, index) => {
            const key = (['live', 'movie', 'series'] as const)[index];
            expect(way.classList).toContain(`fav-empty__gesture--${key}`);
            // In order: the PC's dot, the phone's icon, the words, the chevron.
            expect(
                Array.from(way.children).map((child) =>
                    child.getAttribute('class')
                )
            ).toEqual([
                'fav-empty__dot',
                'fav-empty__icon',
                'fav-empty__gesture-body',
                'fav-empty__chevron',
            ]);
            const icon = way.querySelector('.fav-empty__icon');
            expect(icon?.getAttribute('aria-hidden')).toBe('true');
            // The bottom bar's icon, word for word: its rectangle and its mark.
            const rect = icon?.querySelector('svg rect');
            const drawn = `<rect x="${rect?.getAttribute('x')}" y="${rect?.getAttribute('y')}" width="${rect?.getAttribute('width')}" height="${rect?.getAttribute('height')}" rx="${rect?.getAttribute('rx')}" /> <path d="${icon?.querySelector('svg path')?.getAttribute('d')}" />`;
            expect(icon?.querySelector('svg path')?.getAttribute('d')).toBe(
                marks[key]
            );
            expect(BOTTOM_BAR).toContain(drawn);
            const body = way.querySelector('.fav-empty__gesture-body');
            expect(
                Array.from(body?.children ?? []).map((child) => child.className)
            ).toEqual([
                'fav-empty__gesture-title',
                'fav-empty__gesture-detail',
            ]);
            const chevron = way.querySelector('svg.fav-empty__chevron');
            expect(chevron?.getAttribute('aria-hidden')).toBe('true');
            expect(chevron?.querySelector('path')?.getAttribute('d')).toBe(
                'M9 5l7 7-7 7'
            );
        });
        // The words stay the app's (C471): each way's name is still its title.
        expect(
            ways.map(
                (way) =>
                    way.querySelector('.fav-empty__gesture-title')?.textContent
            )
        ).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_LIVE_TITLE',
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_MOVIES_TITLE',
            'WORKSPACE.GLOBAL_FAVORITES.GESTURE_SERIES_TITLE',
        ]);
    });

    it('marks the page empty only once read, with no favourite and no search, in Favourites', async () => {
        const marked = () => host().classList.contains('is-fav-empty');
        fixture.componentInstance.isLoading.set(true);
        fixture.detectChanges();
        expect(marked()).toBe(false);

        await show([]);
        expect(marked()).toBe(true);

        const dune: UnifiedCollectionItem = {
            uid: 'xtream::playlist-1::dune',
            name: 'Dune',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
        };
        fixture.componentInstance.allItems.set([dune]);
        fixture.detectChanges();
        expect(marked()).toBe(false);

        fixture.componentInstance.allItems.set([]);
        fixture.detectChanges();
        expect(marked()).toBe(true);
        // While reloading, nothing is known yet: the field and pills stay.
        fixture.componentInstance.isLoading.set(true);
        fixture.detectChanges();
        expect(marked()).toBe(false);
        fixture.componentInstance.isLoading.set(false);
        fixture.detectChanges();
        expect(marked()).toBe(true);

        // A search with no match is not an empty list: its field stays.
        bed.setRouteQueryParams({ q: 'dune' });
        fixture.detectChanges();
        expect(marked()).toBe(false);
        bed.setRouteQueryParams({});
        fixture.detectChanges();
        expect(marked()).toBe(true);

        // The history has its own words for nothing (never this mark).
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        expect(marked()).toBe(false);
    });
});
