import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CatalogSheetService } from './catalog-sheet.service';

describe('CatalogSheetService', () => {
    /** A component's `DestroyRef`, destroyed by hand. */
    function owner() {
        const ends: (() => void)[] = [];
        return {
            ref: {
                onDestroy: (end: () => void) => {
                    ends.push(end);
                    return () => undefined;
                },
            } as unknown as DestroyRef,
            destroy: () => ends.forEach((end) => end()),
        };
    }

    it('is open for as long as a sheet is on the page', () => {
        const sheets = TestBed.inject(CatalogSheetService);
        expect(sheets.isOpen()).toBe(false);

        const first = owner();
        sheets.hold(first.ref);
        expect(sheets.isOpen()).toBe(true);

        // The next sheet is drawn before the last one is destroyed.
        const second = owner();
        sheets.hold(second.ref);
        first.destroy();
        expect(sheets.isOpen()).toBe(true);

        second.destroy();
        expect(sheets.isOpen()).toBe(false);
    });
});
