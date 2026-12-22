import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import {
    type CatalogChoiceSheet,
    CatalogChoiceSheetComponent,
    catalogChoiceSheetConfig,
} from './catalog-choice-sheet.component';

// T-FEUILLES-OUTILS (Hugo, 7 Dec 2026 at 19:53, #2170; 21:10, #2184): the
// mock's sheet from the bottom (`films.html:269-297`) — its title, one row per
// choice, the chosen one with a ✓; a touch chooses and closes.
describe('CatalogChoiceSheetComponent', () => {
    let fixture: ComponentFixture<CatalogChoiceSheetComponent>;
    const close = jest.fn();
    const sheet: CatalogChoiceSheet<string | null> = {
        titleKey: 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_SHEET',
        options: [
            { value: null, labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL' },
            {
                value: 'unwatched',
                labelKey: 'WORKSPACE.REFINE_WATCH_UNWATCHED',
            },
            { value: 'watched', labelKey: 'WORKSPACE.REFINE_WATCH_WATCHED' },
        ],
        chosen: 'unwatched',
    };
    const rows = () =>
        Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLButtonElement>(
                '[data-test-id="catalog-choice-row"]'
            )
        );

    beforeEach(async () => {
        close.mockReset();
        await TestBed.configureTestingModule({
            imports: [CatalogChoiceSheetComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: sheet },
                {
                    provide: MatDialogRef,
                    useValue: { close } as Pick<MatDialogRef<unknown>, 'close'>,
                },
            ],
        })
            .overrideComponent(CatalogChoiceSheetComponent, {
                remove: { imports: [MatIcon] },
                add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(CatalogChoiceSheetComponent);
        fixture.detectChanges();
    });

    it('titles the sheet and lists one row per choice, in order', () => {
        const host = fixture.nativeElement as HTMLElement;
        const title = host.querySelector('h2#catalog-choice-sheet-title');
        expect(title?.textContent?.trim()).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_SHEET'
        );
        expect(rows().map((row) => row.textContent?.trim())).toEqual([
            'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL',
            'WORKSPACE.REFINE_WATCH_UNWATCHED',
            'WORKSPACE.REFINE_WATCH_WATCHED',
        ]);
        expect(rows().every((row) => row.type === 'button')).toBe(true);
    });

    it('marks the chosen row only: its ✓, aria-current and its class', () => {
        const [all, unwatched, watched] = rows();
        expect(unwatched.getAttribute('aria-current')).toBe('true');
        expect(unwatched.classList).toContain('is-chosen');
        expect(
            unwatched
                .querySelector('mat-icon.catalog-choice-sheet__check')
                ?.getAttribute('svgIcon')
        ).toBe('check');
        for (const other of [all, watched]) {
            expect(other.hasAttribute('aria-current')).toBe(false);
            expect(other.classList).not.toContain('is-chosen');
            expect(other.querySelector('mat-icon')).toBeNull();
        }
    });

    it('closes with the row touched, « Tous les films » as null', () => {
        rows()[2].click();
        expect(close).toHaveBeenCalledWith({ value: 'watched' });
        rows()[0].click();
        expect(close).toHaveBeenLastCalledWith({ value: null });
    });

    it('rises from the bottom on the whole width, its focus on the chosen row', () => {
        const config = catalogChoiceSheetConfig(sheet);
        expect(config.data).toBe(sheet);
        expect(config.position).toEqual({ bottom: '0' });
        expect(config.width).toBe('100vw');
        expect(config.maxWidth).toBe('100vw');
        expect(config.ariaLabelledBy).toBe('catalog-choice-sheet-title');
        expect(config.autoFocus).toBe('.catalog-choice-sheet__row.is-chosen');
        expect(config.restoreFocus).toBe(true);
    });
});
