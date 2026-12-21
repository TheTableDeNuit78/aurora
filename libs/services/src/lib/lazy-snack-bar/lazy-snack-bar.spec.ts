import { TestBed } from '@angular/core/testing';
import {
    MAT_SNACK_BAR_DEFAULT_OPTIONS,
    MatSnackBar,
} from '@angular/material/snack-bar';
import { LazySnackBar, provideLazySnackBarDefaults } from './lazy-snack-bar';

describe('LazySnackBar', () => {
    const ref = { onAction: jest.fn() };
    let snackBar: { open: jest.Mock };

    beforeEach(() => {
        snackBar = { open: jest.fn(() => ref) };
        TestBed.configureTestingModule({
            providers: [{ provide: MatSnackBar, useValue: snackBar }],
        });
    });

    it('resolves the root MatSnackBar from the snack-bar chunk once', async () => {
        const service = TestBed.inject(LazySnackBar);
        const load = jest.spyOn(service, 'loadSnackBarModule');

        await expect(service.resolve()).resolves.toBe(snackBar);
        await expect(service.resolve()).resolves.toBe(snackBar);

        expect(load).toHaveBeenCalledTimes(1);
    });

    it('opens a text snack-bar with the same arguments and returns its ref', async () => {
        const service = TestBed.inject(LazySnackBar);

        await expect(
            service.open('Saved', 'Close', { duration: 2000 })
        ).resolves.toBe(ref);

        expect(snackBar.open).toHaveBeenCalledWith('Saved', 'Close', {
            duration: 2000,
        });
    });

    it('retries the chunk load after a failure instead of caching it', async () => {
        const service = TestBed.inject(LazySnackBar);
        const original = service.loadSnackBarModule;
        service.loadSnackBarModule = jest
            .fn()
            .mockRejectedValueOnce(new Error('chunk failed'))
            .mockImplementation(original);

        await expect(service.resolve()).rejects.toThrow('chunk failed');
        await expect(service.resolve()).resolves.toBe(snackBar);

        expect(service.loadSnackBarModule).toHaveBeenCalledTimes(2);
    });

    it('logs a failed chunk load from open and resolves to null', async () => {
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const service = TestBed.inject(LazySnackBar);
        service.loadSnackBarModule = jest
            .fn()
            .mockRejectedValue(new Error('chunk failed'));

        await expect(service.open('Saved')).resolves.toBeNull();

        expect(error).toHaveBeenCalledWith(
            'Could not open the snack-bar:',
            expect.any(Error)
        );
        expect(snackBar.open).not.toHaveBeenCalled();
    });
});

// 5-R5 (27 Nov 2026): the app's toast defaults (the old Aurora's bottom
// right) without @angular/material/snack-bar on the startup path.
describe("LazySnackBar — the app's toast defaults", () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideLazySnackBarDefaults({ horizontalPosition: 'end' }),
            ],
        });
    });

    it("writes them on Material's root options as soon as the injector starts", async () => {
        const service = TestBed.inject(LazySnackBar);
        const load = jest.spyOn(service, 'loadSnackBarModule');

        await service.loadModule();

        expect(TestBed.inject(MAT_SNACK_BAR_DEFAULT_OPTIONS)).toEqual(
            expect.objectContaining({ horizontalPosition: 'end' })
        );
        // The initializer started the load; this call reused it.
        expect(load).not.toHaveBeenCalled();
    });

    it('opens a MatSnackBar injected directly, as a lazy chunk does, at the end', async () => {
        await TestBed.inject(LazySnackBar).loadModule();

        const ref = TestBed.inject(MatSnackBar).open('Saved');

        expect(ref.containerInstance.snackBarConfig.horizontalPosition).toBe(
            'end'
        );
        ref.dismiss();
    });

    it('opens the very first toast after start at the end too', async () => {
        const ref = await TestBed.inject(LazySnackBar).open('Saved');

        expect(ref?.containerInstance.snackBarConfig.horizontalPosition).toBe(
            'end'
        );
        ref?.dismiss();
    });

    it("keeps a toast's own position", async () => {
        const ref = await TestBed.inject(LazySnackBar).open('Saved', '', {
            horizontalPosition: 'center',
        });

        expect(ref?.containerInstance.snackBarConfig.horizontalPosition).toBe(
            'center'
        );
        ref?.dismiss();
    });
});
