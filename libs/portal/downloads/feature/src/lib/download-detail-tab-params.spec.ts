import { detailTabParams } from './download-detail-tab-params';

const page = (filter: string | null) => ({
    routeFilter: () => filter,
});

describe('detailTabParams', () => {
    it('keeps « Enregistrements » on a recording opened from it', () => {
        expect(detailTabParams(page('recording'))).toEqual({
            queryParams: { filter: 'recording' },
        });
    });

    it('adds nothing under « Téléchargements », whatever its chip', () => {
        for (const filter of [null, 'all', 'movie', 'series', 'in-progress']) {
            const params = detailTabParams(page(filter));
            expect(params).toEqual({});
            // No `queryParams: undefined`: the address stays as it was.
            expect(Object.keys(params)).toEqual([]);
        }
    });

    // C215 a (Hugo, 29 Nov 2026 at 20:48): no way back to the Library page.
    it('never sends a detail to the gone Library page (`view=library`)', () => {
        const source = {
            routeFilter: () => null,
            // What the page used to hand over: ignored, whatever it says.
            libraryView: () => true,
        };
        expect(detailTabParams(source)).toEqual({});
        expect(
            JSON.stringify(detailTabParams(page('recording')))
        ).not.toContain('library');
    });
});
