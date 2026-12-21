import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createSheetFavoriteTeller } from './sheet-favorite-told';

const settle = () => new Promise((done) => setTimeout(done, 0));

// H26 4-R10 (window 1, 27 Nov 2026 at 12:10): a sheet's star tells the
// Favoris page under it, as the grid's star does — when the sheet closes, so
// the list reloading under it never closes the sheet.
describe('createSheetFavoriteTeller (H26 4-R10)', () => {
    let heard: jest.Mock;
    let sheet: EnvironmentInjector;
    let teller: ReturnType<typeof createSheetFavoriteTeller>;
    beforeEach(() => {
        heard = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', heard);
        sheet = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        teller = runInInjectionContext(sheet, createSheetFavoriteTeller);
    });
    afterEach(() =>
        window.removeEventListener('iptvnator-favorites-changed', heard)
    );

    it.each([
        [true, false],
        [false, true],
    ])(
        'a star %p made %p: the event when the sheet closes, not at the click',
        async (before, after) => {
            teller.toggled(before, Promise.resolve(after));
            await settle();
            expect(heard).not.toHaveBeenCalled();
            sheet.destroy();
            await settle();
            expect(heard).toHaveBeenCalledTimes(1);
        }
    );

    it('closed before the write is done: told once it is written', async () => {
        let write!: (value: boolean) => void;
        teller.toggled(true, new Promise<boolean>((done) => (write = done)));
        sheet.destroy();
        await settle();
        expect(heard).not.toHaveBeenCalled();
        write(false);
        await settle();
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('taken off then put back: told once, the reload finds the same rows', async () => {
        teller.toggled(true, Promise.resolve(false));
        teller.toggled(false, Promise.resolve(true));
        sheet.destroy();
        await settle();
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('nothing when no star changed: no click, a failed write, a title not found, no toggle', async () => {
        const quiet = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        runInInjectionContext(quiet, createSheetFavoriteTeller);
        quiet.destroy();

        teller.toggled(true, Promise.resolve(true));
        teller.toggled(false, Promise.resolve(false));
        teller.toggled(true, Promise.reject(new Error('disk')));
        teller.toggled(true, undefined as unknown as Promise<boolean>);
        sheet.destroy();
        await settle();
        expect(heard).not.toHaveBeenCalled();
    });
});
