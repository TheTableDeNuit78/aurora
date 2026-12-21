import { signal } from '@angular/core';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';
describe('durable live favorites', () => {
    it('changes live membership only after the local write is acknowledged and retains kind on removal', () => {
        const item = {
            id: '90042',
            name: 'Synthetic live favorite',
            cmd: 'synthetic-command',
        } as Parameters<StalkerLiveStreamLayoutComponent['toggleFavorite']>[0];
        const target = Object.create(
            StalkerLiveStreamLayoutComponent.prototype
        );
        const add = jest.fn();
        const remove = jest.fn();
        Object.assign(target, {
            favorites: new Map(),
            favoriteIds: signal(new Set<string>()),
            stalkerStore: { addToFavorites: add, removeFromFavorites: remove },
            toPlayableChannel: () => item,
            cdr: { markForCheck: jest.fn() },
        });
        target.toggleFavorite(item);
        expect(target.favorites.has('90042')).toBe(false);
        add.mock.calls[0][1]();
        expect(target.favorites.has('90042')).toBe(true);
        // The all-channels tiles draw their stars from this set.
        expect([...target.favoriteIds()]).toEqual(['90042']);
        target.toggleFavorite(item);
        expect(target.favorites.has('90042')).toBe(true);
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): a live favorite
        // is always saved and removed as a TV channel.
        expect(add.mock.calls[0][0]).toEqual(
            expect.objectContaining({ id: '90042', category_id: 'itv' })
        );
        expect(remove.mock.calls[0][2]).toEqual(
            expect.objectContaining({ id: '90042', category_id: 'itv' })
        );
        remove.mock.calls[0][1]();
        expect(target.favorites.has('90042')).toBe(false);
        expect([...target.favoriteIds()]).toEqual([]);
    });
});
