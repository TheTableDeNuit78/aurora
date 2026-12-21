import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { DialogShellComponent } from '../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../dialog-shell/dialog-shell.directives';
import { DIALOG_WIDTHS } from '../dialog-shell/dialog-size';

/**
 * `destructive` renders the confirm action with the app-wide error styling
 * (`.app-destructive-button`). Use it whenever confirming removes or discards
 * user data; Material's `warn` color input has no effect with the M3 theme.
 */
export type ConfirmDialogTone = 'default' | 'destructive';

/** What the footer measures when its two actions wrap. */
export interface ConfirmFooterMetrics {
    /** The overlay pane, the box `MatDialogRef.updateSize` sets. */
    readonly paneWidth: number;
    /** The footer's border box: the pane minus the surface's own edges. */
    readonly footerWidth: number;
    readonly footerPaddingInline: number;
    readonly gap: number;
    /**
     * The row's items in order, each at the least it needs: the shell's
     * empty spacer before the actions is one of them (`leastItemWidth`).
     */
    readonly itemWidths: readonly number[];
}

/**
 * The pane width that holds the row on one line and no more: the pane's
 * own edges, the footer's paddings, the row's items and the gaps between
 * them — the spacer's too — rounded up, as the boxes are fractional (a
 * hundredth more, for the computed widths' last decimal). Never the pane's
 * own width or less: the actions wrap there, so a smaller answer is a
 * misreading.
 */
export function oneLineDialogWidth(metrics: ConfirmFooterMetrics): number {
    const row =
        metrics.itemWidths.reduce((sum, width) => sum + width, 0) +
        metrics.gap * Math.max(0, metrics.itemWidths.length - 1);
    const needed = Math.ceil(
        metrics.paneWidth -
            metrics.footerWidth +
            metrics.footerPaddingInline +
            row +
            0.01
    );
    return Math.max(needed, Math.floor(metrics.paneWidth) + 1);
}

/**
 * The least a row item needs, margins included: an action at its laid-out
 * width; an item that grows (the footer's spacer) at its min width — on a
 * wrapped row it has filled what the actions left, which they do not need.
 */
export function leastItemWidth(
    style: Parameters<typeof laidOutWidth>[0] &
        Pick<
            CSSStyleDeclaration,
            'marginLeft' | 'marginRight' | 'minWidth' | 'flexGrow'
        >
): number {
    const px = (value: string) => parseFloat(value) || 0;
    const margins = px(style.marginLeft) + px(style.marginRight);
    return (
        (px(style.flexGrow) > 0 ? px(style.minWidth) : laidOutWidth(style)) +
        margins
    );
}

/**
 * The flex items of a row: a `display: contents` wrapper (the shell's
 * footer slots) adds no box, its children are the items; a hidden one
 * is none.
 */
function rowItems(row: Element): Element[] {
    const items: Element[] = [];
    for (const child of Array.from(row.children)) {
        const display = getComputedStyle(child).display;
        if (display === 'contents') items.push(...rowItems(child));
        else if (display !== 'none') items.push(child);
    }
    return items;
}

/**
 * A box's laid-out border-box width, from its computed style: unlike
 * `getBoundingClientRect`, no transform changes it — the open animation
 * scales the dialog while this runs (seen in the e2e at 21:10 and 21:17).
 */
export function laidOutWidth(
    style: Pick<
        CSSStyleDeclaration,
        | 'width'
        | 'boxSizing'
        | 'paddingLeft'
        | 'paddingRight'
        | 'borderLeftWidth'
        | 'borderRightWidth'
    >
): number {
    const px = (value: string) => parseFloat(value) || 0;
    const width = px(style.width);
    return style.boxSizing === 'border-box'
        ? width
        : width +
              px(style.paddingLeft) +
              px(style.paddingRight) +
              px(style.borderLeftWidth) +
              px(style.borderRightWidth);
}

export interface ConfirmDialogData {
    title: string;
    message: string;
    width?: string;
    /**
     * Translated verb that names the action ("Remove playlist", "Clear").
     * Required so a confirmation never falls back to an ambiguous "Yes".
     */
    confirmLabel: string;
    /** Translated dismiss label; defaults to "Cancel". */
    cancelLabel?: string;
    tone?: ConfirmDialogTone;
    /** Run the action in the dialog; only Close/backdrop/Escape dismiss it. */
    keepOpenOnConfirm?: boolean;
    onConfirm: () => void;
}

@Component({
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        TranslateModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <app-dialog-shell
            [heading]="dialogData.title"
            [iconTone]="isDestructive ? 'warn' : 'default'"
        >
            {{ dialogData.message }}
            <!-- Hugo, 29 Nov 2026 at 19:29: the action to the left of
                 « Annuler », on one line — as his validated « compte plein »
                 mock-up lays its two buttons out. The focus still starts on
                 « Annuler », the safe answer. -->
            <div appDialogFooter>
                @if (dialogData.keepOpenOnConfirm) {
                    <button
                        mat-flat-button
                        data-test-id="confirm-dialog-confirm"
                        [class.app-destructive-button]="isDestructive"
                        (click)="dialogData.onConfirm()"
                    >
                        {{ dialogData.confirmLabel }}
                    </button>
                } @else {
                    <button
                        mat-flat-button
                        data-test-id="confirm-dialog-confirm"
                        [class.app-destructive-button]="isDestructive"
                        [mat-dialog-close]="true"
                    >
                        {{ dialogData.confirmLabel }}
                    </button>
                }
                <button
                    mat-button
                    mat-dialog-close
                    cdkFocusInitial
                    data-test-id="confirm-dialog-cancel"
                >
                    {{ dialogData.cancelLabel || ('CANCEL' | translate) }}
                </button>
            </div>
        </app-dialog-shell>
    `,
})
export class ConfirmDialogComponent {
    readonly dialogData!: ConfirmDialogData;
    readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
    private readonly dialogRef = inject(MatDialogRef);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

    constructor() {
        this.dialogData = this.data;
        afterNextRender(() => this.widenIfTheActionsWrap());
    }

    /**
     * Hugo, 29 Nov 2026 at 19:29: « Retirer du gestionnaire de
     * téléchargements » went under « Annuler » — too long for the 440 px of
     * a confirmation, so the footer wrapped. Two actions that do not fit on
     * one line widen the dialog, whatever the label or the language; a
     * caller's own wider width stays.
     *
     * Hugo, 29 Nov 2026 at 20:15: « j'avais trop de vide à gauche du bouton
     * rouge » — the jump to the 560 px preset left 118 px empty before the
     * red action. The dialog now grows to the width its footer row needs
     * (450 px for that label), never past the `md` preset. It runs while the
     * open animation still scales the surface (about 80 % at first): the
     * widths come from the layout, never from the boxes on screen — read
     * there, the dialog came out 10 px too wide (the e2e at 21:10), and a
     * reading brought back by the scale left it too narrow (21:17). The row
     * holds the shell's empty spacer before the actions, and its gap: left
     * out, the dialog came out 8 px short (the boxes read at 21:31).
     */
    private widenIfTheActionsWrap(): void {
        const host = this.host.nativeElement;
        const actions = Array.from(
            host.querySelectorAll<HTMLElement>('[appDialogFooter] > button')
        );
        if (actions.length < 2) return;
        const tops = new Set(actions.map((action) => action.offsetTop));
        if (tops.size < 2) return;
        const widest = parseFloat(DIALOG_WIDTHS.md);
        const asked = parseFloat(this.dialogData.width ?? '');
        if (!Number.isNaN(asked) && asked >= widest) return;
        const footer = host.querySelector<HTMLElement>('.app-dialog__footer');
        const pane = host.closest<HTMLElement>('.cdk-overlay-pane');
        if (!footer || !pane) {
            this.dialogRef.updateSize(DIALOG_WIDTHS.md);
            return;
        }
        const style = getComputedStyle(footer);
        // Phone: the footer stacks its actions on purpose (dialog-shell.scss).
        if (style.flexDirection === 'column') return;
        const px = (value: string) => parseFloat(value) || 0;
        const laidOut = (element: Element) =>
            laidOutWidth(getComputedStyle(element));
        const width = oneLineDialogWidth({
            paneWidth: laidOut(pane),
            footerWidth: laidOutWidth(style),
            footerPaddingInline: px(style.paddingLeft) + px(style.paddingRight),
            gap: px(style.columnGap),
            itemWidths: rowItems(footer).map((item) =>
                leastItemWidth(getComputedStyle(item))
            ),
        });
        this.dialogRef.updateSize(`${Math.min(width, widest)}px`);
    }

    get isDestructive(): boolean {
        return this.dialogData.tone === 'destructive';
    }
}
