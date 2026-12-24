import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { sheetRowExtras, type SheetRowAddress } from './sheet-row-extras';

/**
 * H26 4-8 (27 Nov 2026): under Electron a sheet's head takes the backdrop and
 * year its own database row keeps, read once it opens — never another
 * title's, never on the web, never a thrown read.
 */
describe.each(Array.from({ length: 20 }, (_, i) => i + 1))('sheetRowExtras, passage %i', () => {
    const film: SheetRowAddress = {
        playlistId: 'playlist-1',
        xtreamId: 650020,
        type: 'movie',
    };

    function setup(sqlite: boolean, lookup: jest.Mock, start = film) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: sqlite },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getContentByXtreamId: lookup },
                },
            ],
        });
        const address = signal<SheetRowAddress | null>(start);
        const extras = TestBed.runInInjectionContext(() =>
            sheetRowExtras(() => address())
        );
        return { address, extras };
    }

    // No timer: the read ends in microtasks. A real setTimeout let a machine
    // that froze for Jest's 15 s fail a test that waits for nothing.
    const settle = async () => {
        for (let turn = 0; turn < 6; turn += 1) {
            TestBed.tick();
            for (let step = 0; step < 10; step += 1) await Promise.resolve();
        }
    };

    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((done) => (resolve = done));
        return { promise, resolve };
    }

    it("reads the open title's row once, and gives its backdrop and year", async () => {
        const lookup = jest.fn().mockResolvedValue({
            xtream_id: 650020,
            backdrop_url: 'kept-backdrop.jpg',
            release_year: 2026,
        });
        const { extras } = setup(true, lookup);

        expect(extras()).toBeNull();
        await settle();

        expect(extras()).toEqual({
            backdrop_url: 'kept-backdrop.jpg',
            release_year: 2026,
        });
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledWith(650020, 'playlist-1', 'movie');
    });

    it('gives the name, poster, rating and date its row keeps (3B-FICHE-SANS-DETAIL-NOM)', async () => {
        const lookup = jest.fn().mockResolvedValue({
            xtream_id: 650020,
            title: 'EN - The Odyssey (TELESYNC)',
            poster_url: 'row-poster.jpg',
            rating: '6.1',
            added: '1764000000',
            backdrop_url: null,
            release_year: null,
        });
        const { extras } = setup(true, lookup);
        await settle();

        expect(extras()).toEqual({
            backdrop_url: null,
            release_year: null,
            title: 'EN - The Odyssey (TELESYNC)',
            poster_url: 'row-poster.jpg',
            rating: '6.1',
            added: '1764000000',
        });
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it("never shows another title's answer", async () => {
        const first = deferred<object>();
        const second = deferred<object>();
        const lookup = jest
            .fn()
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const { address, extras } = setup(true, lookup);
        await settle();

        address.set({ ...film, xtreamId: 650021 });
        first.resolve({ backdrop_url: 'first.jpg', release_year: 2001 });
        await settle();
        expect(extras()).toBeNull();

        second.resolve({ backdrop_url: 'second.jpg', release_year: 2002 });
        await settle();
        expect(extras()).toEqual({
            backdrop_url: 'second.jpg',
            release_year: 2002,
        });
        expect(lookup).toHaveBeenLastCalledWith(650021, 'playlist-1', 'movie');
    });

    it('drops the answer once the head no longer asks', async () => {
        const lookup = jest.fn().mockResolvedValue({
            backdrop_url: 'kept.jpg',
            release_year: 2026,
        });
        const { address, extras } = setup(true, lookup);
        await settle();
        expect(extras()).not.toBeNull();

        address.set(null);
        await settle();

        expect(extras()).toBeNull();
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it('reads nothing on the web: its list rows carry what the provider sent', async () => {
        const lookup = jest.fn();
        const { extras } = setup(false, lookup);
        await settle();

        expect(extras()).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('gives nothing for a title without a row, or a read that failed', async () => {
        const missing = setup(true, jest.fn().mockResolvedValue(null));
        await settle();
        expect(missing.extras()).toBeNull();

        TestBed.resetTestingModule();
        const failed = setup(
            true,
            jest.fn().mockRejectedValue(new Error('database closed'))
        );
        await settle();
        expect(failed.extras()).toBeNull();
    });
});
