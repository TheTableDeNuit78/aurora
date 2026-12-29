import { Settings } from '@iptvnator/shared/interfaces';
import {
    DEFAULT_SETTINGS,
    normalizeSettingsPatch,
    snapshotSettings,
} from './settings-store.defaults';

/**
 * 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »): the
 * top bar's order is a stored setting like the others — in the defaults,
 * normalized on every write, saved whole.
 */
describe('settings store — the top bar order (4-20)', () => {
    const origin = [
        'home',
        'movies',
        'series',
        'live',
        'favorites',
        'downloads',
        'history',
    ];

    it('starts in the order of origin', () => {
        expect(DEFAULT_SETTINGS.barOrder).toEqual(origin);
    });

    it('normalizes a written order, and leaves it alone when not written', () => {
        // Repeats and unknown names dropped; « Historique », missing, back
        // after « Téléchargements », the screen it follows at origin.
        expect(
            normalizeSettingsPatch({
                barOrder: ['downloads', 'home', 'home', 'accounts'] as never,
            }).barOrder
        ).toEqual([
            'downloads',
            'history',
            'home',
            'movies',
            'series',
            'live',
            'favorites',
        ]);
        expect(
            'barOrder' in normalizeSettingsPatch({ showCaptions: true })
        ).toBe(false);
    });

    it('saves the whole order, an older profile without one as the origin', () => {
        const chosen = ['live', ...origin.filter((key) => key !== 'live')];
        expect(
            snapshotSettings({
                ...DEFAULT_SETTINGS,
                barOrder: chosen,
            } as Settings).barOrder
        ).toEqual(chosen);
        const older = { ...DEFAULT_SETTINGS } as Partial<Settings>;
        delete older.barOrder;
        expect(snapshotSettings(older as Settings).barOrder).toEqual(origin);
    });
});
