import {
    ChangeDetectionStrategy,
    Component,
    inject,
    ViewEncapsulation,
} from '@angular/core';
import {
    MAT_DIALOG_DATA,
    MatDialogConfig,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { DIALOG_CLOSES_AT_ONCE } from '@iptvnator/ui/components/dialog-size';
import type { AccountFullSheet } from './account-full';

/** The dialog panel and its backdrop, styled by this component's sheet. */
export const ACCOUNT_FULL_PANEL = 'account-full-panel';
export const ACCOUNT_FULL_BACKDROP = 'account-full-backdrop';

/** « …déjà utilisé sur <b>…</b>. » — each device the sheet may name. */
const WHO_KEY: Readonly<
    Record<Exclude<AccountFullSheet['kind'], 'download'>, string>
> = {
    phone: 'XTREAM.ACCOUNT_FULL.YOUR_PHONE',
    pc: 'XTREAM.ACCOUNT_FULL.YOUR_PC',
    'other-device': 'XTREAM.ACCOUNT_FULL.ANOTHER_DEVICE',
};

/**
 * « Compte plein » — the mock-up Hugo validated on 17 Nov 2026 at 13:22
 * (`notes/maquettes-validees/compte-plein.html`): over the dimmed, blurred
 * page, the red « Compte plein » label, the one line that says who holds the
 * place — this app's download, with its small image, Hugo's phone or, on the
 * phone, his PC (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1), or another
 * device —, then « Lancer quand même » and « Annuler », nothing else.
 * Hugo changed it on 27 Nov 2026 (02:24, then 02:27 on
 * `notes/fenetre-1-26nov/1-k/proposition.png`): « le carré est trop grand
 * […] trop d'espace à droite » — the sheet is as wide as what it holds, no
 * longer a fixed 640 px (still its widest, for a long download title) —,
 * « de la couleur […] comme l'app » for the buttons, and the label no longer
 * « collé à la phrase ».
 * Closes with `true` to start anyway; Annuler, Escape or a click outside give
 * `false` or `undefined`.
 */
@Component({
    selector: 'app-account-full-sheet',
    imports: [TranslatePipe],
    templateUrl: './account-full-sheet.component.html',
    styleUrl: './account-full-sheet.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // The backdrop and the dialog surface live outside the component.
    encapsulation: ViewEncapsulation.None,
})
export class AccountFullSheetComponent {
    readonly sheet = inject<AccountFullSheet>(MAT_DIALOG_DATA);
    /** The device the one line names (a download names its title instead). */
    readonly whoKey =
        this.sheet.kind === 'download' ? '' : WHO_KEY[this.sheet.kind];
    private readonly ref =
        inject<MatDialogRef<AccountFullSheetComponent, boolean>>(MatDialogRef);

    start(): void {
        this.ref.close(true);
    }

    cancel(): void {
        this.ref.close(false);
    }
}

export function accountFullDialogConfig(
    sheet: AccountFullSheet
): MatDialogConfig<AccountFullSheet> {
    return {
        ...DIALOG_CLOSES_AT_ONCE,
        data: sheet,
        panelClass: ACCOUNT_FULL_PANEL,
        backdropClass: ACCOUNT_FULL_BACKDROP,
        // Inline, so Material's own 560 px cap on dialog panels never cuts it.
        width: 'fit-content',
        maxWidth: 'min(640px, calc(100vw - 32px))',
        role: 'alertdialog',
        ariaLabelledBy: 'account-full-label',
        ariaDescribedBy: 'account-full-phrase',
        autoFocus: 'first-tabbable',
        restoreFocus: true,
    };
}
