import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import {
    ownSeriesSelection,
    type StoredSerieSelection,
} from './serial-own-selection';

/**
 * 3R-TEL-MINI-AUTRE-FICHE (la 5, 8 Dec 2026): a series sheet waiting behind
 * the phone's mini-player keeps its series while another sheet empties the
 * store's selection, then fills it with its own.
 */
describe('ownSeriesSelection', () => {
    const stored = (id: number | string, name: string): StoredSerieSelection =>
        ({
            info: { name },
            episodes: {},
            seasons: [],
            series_id: id,
        }) as unknown as StoredSerieSelection;
    const view = (id: number, name: string): XtreamSerieDetailsView =>
        ({
            ...stored(id, name),
            series_id: id,
        }) as XtreamSerieDetailsView;

    it('takes the store series when the route addresses it, its id made a number', () => {
        const next = ownSeriesSelection(stored('5', 'Five'), null, '5');
        expect(next?.series_id).toBe(5);
        expect(next?.info.name).toBe('Five');
    });

    it('keeps its own series while the store is empty or holds another one', () => {
        const five = view(5, 'Five');
        expect(ownSeriesSelection(null, five, '5')).toBe(five);
        expect(ownSeriesSelection(stored(9, 'Nine'), five, '5')).toBe(five);
    });

    it('takes the newer store series for its own id', () => {
        const next = ownSeriesSelection(
            stored(5, 'Five, newer'),
            view(5, 'Five'),
            '5'
        );
        expect(next?.info.name).toBe('Five, newer');
    });

    it('shows what the store holds, as before, once the route addresses another series', () => {
        const five = view(5, 'Five');
        expect(ownSeriesSelection(null, five, '9')).toBeNull();
        expect(
            ownSeriesSelection(stored(9, 'Nine'), five, '9')?.series_id
        ).toBe(9);
        // No series id in the route: never a kept one.
        expect(ownSeriesSelection(null, five, undefined)).toBeNull();
    });
});
