import { TestBed } from '@angular/core/testing';
import {
    MAT_SNACK_BAR_DATA,
    MatSnackBarRef,
} from '@angular/material/snack-bar';
import { Subject } from 'rxjs';
import { DashboardClearedToastComponent } from './dashboard-cleared-toast.component';

// The old Aurora's message after « Vider » (`accueil.md` 602-603): « Retiré
// de l'accueil », how many, then « Annuler » under them.
describe('DashboardClearedToastComponent', () => {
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
            imports: [DashboardClearedToastComponent],
            providers: [
                {
                    provide: MAT_SNACK_BAR_DATA,
                    useValue: {
                        message: 'Retiré de l’Accueil',
                        detail: '2 titres commencés',
                        undoLabel: 'Annuler',
                        closeLabel: 'Fermer',
                    },
                },
                { provide: MatSnackBarRef, useValue: ref },
            ],
        });
        const fixture = TestBed.createComponent(DashboardClearedToastComponent);
        fixture.detectChanges();
        element = fixture.nativeElement;
        document.body.appendChild(element);
    });

    afterEach(() => element.remove());

    it('says what left the Home page, how many, then offers « Annuler »', () => {
        const lines = Array.from(
            element.querySelectorAll('.cleared-toast__body > *')
        ).map((line) => line.textContent?.trim());

        expect(lines).toEqual([
            'Retiré de l’Accueil',
            '2 titres commencés',
            'Annuler',
        ]);
        expect(
            element
                .querySelector('.cleared-toast__icon')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
    });

    it('undoes, or closes from its cross', () => {
        element
            .querySelector<HTMLButtonElement>('.cleared-toast__undo')
            ?.click();
        expect(ref.dismissWithAction).toHaveBeenCalledTimes(1);

        const cross = element.querySelector<HTMLButtonElement>(
            '.cleared-toast__close'
        );
        expect(cross?.getAttribute('aria-label')).toBe('Fermer');
        cross?.click();
        expect(ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it('gives « Annuler » the focus the emptied row left nowhere', () => {
        (document.activeElement as HTMLElement | null)?.blur();
        opened.next();
        expect(document.activeElement).toBe(
            element.querySelector('.cleared-toast__undo')
        );
    });
});
