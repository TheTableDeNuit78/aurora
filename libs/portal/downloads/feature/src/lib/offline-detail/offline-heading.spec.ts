import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { injectOfflineHeading } from './offline-heading';

// 3R-FICHE-TELECHARGEE-TITRE-ET-ETAT-BRUTS-F4 (20 Dec 2026): the sheet of a
// downloaded title said « FR - Orgueil et Préjugés (2026) (GB) ».
describe('injectOfflineHeading', () => {
    const electron = window.electron;
    const index = jest.fn().mockResolvedValue({ movie: [], series: [] });

    beforeEach(() => {
        window.electron = {
            dbTitlesToldApartByCountry: index,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                {
                    provide: Store,
                    useValue: {
                        selectSignal: () => signal([{ _id: 'playlist-a' }]),
                    },
                },
            ],
        });
    });

    afterEach(() => {
        window.electron = electron;
    });

    const heading = (
        playlistId: string,
        title: string,
        year?: number,
        kind: 'programme' | 'series' = 'series'
    ) =>
        TestBed.runInInjectionContext(() =>
            injectOfflineHeading(
                signal({ title, year }),
                signal({ id: 1, playlistId, title: 'UK - row' } as never),
                signal(kind)
            )
        )();

    it("drops the list's tag, the year its chip says and a country that tells nothing apart", () => {
        expect(
            heading('playlist-a', 'FR - Orgueil et Préjugés (2026) (GB)', 2026)
        ).toEqual({ title: 'Orgueil et Préjugés', language: 'FR' });
        expect(index).toHaveBeenCalledWith('playlist-a');
    });

    it('keeps another year, and the country of an account no longer there', () => {
        expect(
            heading('gone', 'FR - Orgueil et Préjugés (2005) (GB)', 2026).title
        ).toBe('Orgueil et Préjugés (2005) (GB)');
    });

    it("falls back on the download's own name", () => {
        expect(heading('playlist-a', '  ').title).toBe('row');
        // A replay's is the guide's: « UK » is what it is about (6.5).
        expect(heading('playlist-a', '', undefined, 'programme')).toEqual({
            title: 'UK - row',
            language: null,
        });
    });
});
