import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from '../unified-collection-page.component';

/**
 * C97 point 2 (Hugo, 20 Nov 2026 at 20:49: a regression): under « Films »,
 * the history gave IPTVnator's grid back 16 px from the edge, under a title
 * and pills at the page's gutter, and its « clear this kind » bin sat by the
 * title, where the old app had nothing (`historique.md` § 0 point 1). Kept
 * apart so the page suite stays under the file-length budget.
 */
export function registerHistoryKindCases(
    getFixture: () => ComponentFixture<UnifiedCollectionPageComponent>
): void {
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

    async function show(
        fixture: ComponentFixture<UnifiedCollectionPageComponent>,
        mode: 'favorites' | 'recent'
    ): Promise<HTMLElement> {
        fixture.componentRef.setInput('mode', mode);
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set([
            item('a', 'live'),
            item('c', 'movie'),
            item('d', 'movie'),
            item('e', 'series'),
        ]);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    // The registry's icon name (C99 A: no icon font, so no ligature text).
    const binIn = (host: HTMLElement, selector: string) =>
        host.querySelector(
            `${selector} mat-icon[data-mat-icon-name="delete_sweep"]`
        ) !== null;

    it('puts the history’s « clear this kind » beside « Tout vider », never by its title', async () => {
        const fixture = getFixture();
        const host = await show(fixture, 'recent');
        const page = fixture.componentInstance;

        // « Tout »: « Tout vider » alone, as the old app.
        expect(page.favorites.showingAll()).toBe(true);
        expect(host.querySelector('.hist-clear-kind')).toBeNull();
        expect(host.querySelector('.hist-clear')).not.toBeNull();
        expect(binIn(host, '.collection-header-actions')).toBe(false);

        page.favorites.choose('movie');
        fixture.detectChanges();

        expect(binIn(host, '.collection-header-actions')).toBe(false);
        const kind = host.querySelector<HTMLButtonElement>(
            '.collection-header-toggles .hist-clear-kind'
        );
        expect(kind).not.toBeNull();
        expect(kind?.type).toBe('button');
        // The bin alone: its icon, no words.
        expect(kind?.textContent?.trim()).toBe('');
        expect(
            kind?.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')
        ).toBe('delete_sweep');
        // Its name says what it clears (IPTVnator's words), unlike « Tout vider ».
        expect(kind?.getAttribute('aria-label')).toBe(
            'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_TYPE'
        );
        expect(kind?.nextElementSibling?.classList).toContain('hist-clear');

        const clear = jest
            .spyOn(page, 'clearAllCurrent')
            .mockImplementation(() => undefined);
        kind?.click();
        expect(clear).toHaveBeenCalledTimes(1);

        page.favorites.choose('all');
        fixture.detectChanges();
        expect(host.querySelector('.hist-clear-kind')).toBeNull();
    });

    it('keeps Favourites’ « clear this kind » by their title, which has no « Tout vider »', async () => {
        const fixture = getFixture();
        const host = await show(fixture, 'favorites');

        fixture.componentInstance.favorites.choose('movie');
        fixture.detectChanges();

        expect(binIn(host, '.collection-header-actions')).toBe(true);
        expect(host.querySelector('.hist-clear-kind')).toBeNull();
        expect(host.querySelector('.hist-clear')).toBeNull();
    });

    it('draws the bin in « Tout vider »’s frame, 39 px square, its ink soft until hovered', () => {
        const bar = readFileSync(
            join(__dirname, '..', '_unified-history-bar.scss'),
            'utf8'
        );
        // The shared frame first, then its own rule.
        const pieces = bar.split('\n    .hist-clear-kind {');
        const rule = pieces[pieces.length - 1].split('}')[0];

        // `\s+`: git may write the file with CRLF line ends.
        expect(bar).toMatch(/\.hist-clear,\s+\.hist-clear-kind \{/);
        expect(pieces).toHaveLength(3);
        // 15 px icon + 2 × 11 px + 2 × 1 px border = 39 px, « Tout vider »'s
        // height (14 px × 1.5 + 2 × 8 px + 2 px).
        expect(rule).toContain('padding: 11px;');
        expect(rule).toContain('color: $dim;');
    });

    it('gives IPTVnator’s grid the page’s gutter, as its title and pills', () => {
        const grid = readFileSync(
            join(__dirname, '..', 'unified-grid-tab.component.scss'),
            'utf8'
        );
        const rule = grid.match(/\n\.grid-container \{([^}]*)\}/)?.[1];

        expect(rule).toContain(
            'padding: 16px var(--app-favorites-gutter, clamp(24px, 4.2vw, 100px));'
        );
    });
}
