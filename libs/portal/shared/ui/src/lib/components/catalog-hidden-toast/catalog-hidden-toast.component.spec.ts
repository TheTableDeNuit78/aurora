import { TestBed } from '@angular/core/testing';
import {
    MAT_SNACK_BAR_DATA,
    MatSnackBarRef,
} from '@angular/material/snack-bar';
import { Subject } from 'rxjs';
import { CatalogHiddenToastComponent } from './catalog-hidden-toast.component';

// The old toast (`ToastHost.tsx`, `MediaCard.tsx:251-261`): « Masqué », the
// name, where the list is, then « Annuler » under them.
describe('CatalogHiddenToastComponent', () => {
    let opened: Subject<void>;
    let ref: Record<string, unknown> & {
        dismiss: jest.Mock;
        dismissWithAction: jest.Mock;
    };
    let element: HTMLElement;

    beforeEach(() => {
        opened = new Subject<void>();
        ref = {
            afterOpened: () => opened,
            afterDismissed: () => new Subject<void>(),
            dismiss: jest.fn(),
            dismissWithAction: jest.fn(),
        };
        TestBed.configureTestingModule({
            imports: [CatalogHiddenToastComponent],
            providers: [
                {
                    provide: MAT_SNACK_BAR_DATA,
                    useValue: {
                        message: 'Hidden',
                        name: 'Dune',
                        hint: 'Settings ▸ General to see the list again.',
                        undoLabel: 'Undo',
                        closeLabel: 'Close',
                    },
                },
                { provide: MatSnackBarRef, useValue: ref },
            ],
        });
        const fixture = TestBed.createComponent(CatalogHiddenToastComponent);
        fixture.detectChanges();
        element = fixture.nativeElement;
        document.body.appendChild(element);
    });

    afterEach(() => element.remove());

    it('says what is hidden on three lines, then offers the undo under them', () => {
        const lines = Array.from(
            element.querySelectorAll('.hidden-toast__body > *')
        ).map((line) => line.textContent?.trim());

        expect(lines).toEqual([
            'Hidden',
            'Dune',
            'Settings ▸ General to see the list again.',
            'Undo',
        ]);
        expect(
            element
                .querySelector('.hidden-toast__icon')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
    });

    it('undoes, or closes from its cross', () => {
        element
            .querySelector<HTMLButtonElement>('.hidden-toast__undo')
            ?.click();
        expect(ref.dismissWithAction).toHaveBeenCalledTimes(1);

        const cross = element.querySelector<HTMLButtonElement>(
            '.hidden-toast__close'
        );
        expect(cross?.getAttribute('aria-label')).toBe('Close');
        cross?.click();
        expect(ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it('gives « Annuler » the focus the hidden card left nowhere', () => {
        (document.activeElement as HTMLElement | null)?.blur();
        opened.next();
        expect(document.activeElement).toBe(
            element.querySelector('.hidden-toast__undo')
        );
    });
});
