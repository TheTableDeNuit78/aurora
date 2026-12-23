import type { MatDialogConfig } from '@angular/material/dialog';

/** The width presets of the UI kit's dialog shell. */
export type DialogSize = 'sm' | 'md' | 'lg';

/**
 * - `sm`: a confirmation or a PIN prompt; two actions fit side by side in
 *   every locale.
 * - `md`: a form or a list.
 * - `lg`: a picker with a grid, a table, or long text.
 */
export const DIALOG_WIDTHS: Readonly<Record<DialogSize, string>> = {
    sm: '440px',
    md: '560px',
    lg: '760px',
};

/**
 * A dialog leaves at once, as the old Aurora's did: Material keeps it 75 ms
 * for a fade, and everything the app does after the answer (`afterClosed`)
 * waits for it. `'0ms'`, never `'0'`: the CDK reads a bare zero as « no
 * animation at all », and the veil would open without its fade. Material then
 * takes the box and its veil away in its next task. Every dialog of the app
 * says it, through `dialogSize` or this constant (dialog-size.spec.ts).
 */
export const DIALOG_CLOSES_AT_ONCE = { exitAnimationDuration: '0ms' } as const;

/**
 * The part of a `MatDialogConfig` a size preset owns. Spread it before the
 * call site's own options, so `data`, `autoFocus` or a tighter `maxHeight`
 * still win. The import is type-only, and a service created with the app
 * imports this file through `@iptvnator/ui/components/dialog-size`: the
 * library barrel would carry its components onto the startup path.
 */
export function dialogSize(
    size: DialogSize
): Pick<
    MatDialogConfig,
    'width' | 'maxWidth' | 'maxHeight' | 'exitAnimationDuration'
> {
    return {
        ...DIALOG_CLOSES_AT_ONCE,
        width: DIALOG_WIDTHS[size],
        maxWidth: 'calc(100vw - 32px)',
        maxHeight: 'calc(100vh - 32px)',
    };
}
