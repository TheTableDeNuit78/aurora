import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from '../unified-collection-page.component';

/**
 * Each Favourites and History tab says how many it holds (Hugo, 17 Nov 2026
 * at 03:51, night task 6), on the page suite's own fixture: kept apart so the
 * suite stays under the file-length budget.
 */
export function registerTabCountCases(
    getFixture: () => ComponentFixture<UnifiedCollectionPageComponent>
): void {
    it('draws each tab’s count in its label’s own colour, never faded', () => {
        // The e2e contrast guard measures the tab, not its count: a faded or
        // recoloured count would slip under 4.5:1 unseen.
        const styles = readFileSync(
            join(__dirname, '..', 'unified-collection-page.component.scss'),
            'utf8'
        );
        const rule = styles.match(/\n\.content-toggle__count \{([^}]*)\}/)?.[1];

        expect(rule).toContain('font-variant-numeric: tabular-nums');
        expect(rule).not.toMatch(/opacity|color/);
    });

    const item = (
        uid: string,
        contentType: 'live' | 'movie' | 'series'
    ): UnifiedCollectionItem => ({
        uid,
        name: uid,
        contentType,
        sourceType: 'm3u',
        playlistId: 'playlist-1',
        playlistName: 'Playlist One',
        streamUrl: `https://example.com/${uid}.m3u8`,
    });
    const sixItems = () => [
        item('a', 'live'),
        item('b', 'live'),
        item('c', 'movie'),
        item('d', 'series'),
        item('e', 'series'),
        item('f', 'series'),
    ];

    async function show(
        fixture: ComponentFixture<UnifiedCollectionPageComponent>,
        mode: 'favorites' | 'recent',
        items: UnifiedCollectionItem[]
    ): Promise<void> {
        fixture.componentRef.setInput('mode', mode);
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set(items);
        fixture.detectChanges();
    }

    // The history counts nothing any more (Hugo, 20 Nov 2026 at 04:11:
    // « Même dire j'ai regardé combien de films, etc. J'en veux plus »): the
    // old app's pills replace IPTVnator's counted tabs (T16), uncounted.
    it('never counts what the history holds, on its pills or its header', async () => {
        const fixture = getFixture();
        await show(fixture, 'recent', sixItems());
        const host = fixture.nativeElement as HTMLElement;

        expect(host.querySelector('.content-toggle')).toBeNull();
        expect(host.querySelector('.content-toggle__count')).toBeNull();
        const chips = Array.from(
            host.querySelectorAll<HTMLElement>('.hist-toolbar .hist-chip')
        );
        expect(chips.map((chip) => chip.getAttribute('data-pill'))).toEqual([
            'all',
            'movie',
            'series',
            'live',
        ]);
        expect(host.querySelector('.hist-clear')).not.toBeNull();
        expect(host.querySelector('.hist-toolbar')?.textContent).not.toMatch(
            /\d/
        );
        expect(
            host.querySelector('.collection-header')?.textContent
        ).not.toMatch(/\d/);
    });

    it('counts Favourites on the old app’s pills, « Tout » every one, and never an empty kind', async () => {
        const fixture = getFixture();
        // `favoris.md` § 1 point 3: the count only when there is one.
        await show(fixture, 'favorites', [
            item('a', 'live'),
            item('b', 'live'),
            item('d', 'series'),
        ]);
        const host = fixture.nativeElement as HTMLElement;

        expect(host.querySelector('.content-toggle')).toBeNull();
        const pills = Array.from(
            host.querySelectorAll<HTMLElement>('.fav-pills .fav-pill')
        );
        expect(
            pills.map((pill) => {
                const count = pill.querySelector('.fav-pill__count');
                return [
                    pill.getAttribute('data-pill'),
                    count?.textContent?.trim() ?? null,
                    count?.getAttribute('aria-hidden') ?? null,
                ];
            })
        ).toEqual([
            ['all', '3', 'true'],
            ['live', '2', 'true'],
            ['movie', null, null],
            ['series', '1', 'true'],
        ]);
        const styles = readFileSync(
            join(__dirname, '..', 'unified-collection-page.component.scss'),
            'utf8'
        );
        expect(styles.match(/\n\.fav-pill__count \{([^}]*)\}/)?.[1]).toContain(
            'opacity: 0.6'
        );
    });
}
