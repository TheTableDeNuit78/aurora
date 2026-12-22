/** The class Material gives a tooltip while it shows. */
const SHOWN_TOOLTIP = '.mat-mdc-tooltip-show';
const OVERLAYS = '.cdk-overlay-container';

/**
 * Escape, for what is open in the page itself, although a tooltip shows.
 *
 * A shown tooltip takes Escape on `<body>` to hide itself, and stops it there
 * (Material): a panel that listens on the document never hears it. A mouse
 * resting on a button is enough, and the first press closed the tooltip
 * alone. Dialogs and menus have their own answer, `EscapePastTooltips`.
 *
 * While a tooltip shows, the key is read here on its way down. `close` says
 * whether it closed something: the key is then used up (one press, one
 * level); otherwise the tooltip has it, as before. A key typed inside an
 * overlay (a dialog opened over the page) is that overlay's.
 *
 * Returns what stops the listening.
 */
export function onEscapeUnderTooltip(
    close: (event: KeyboardEvent) => boolean
): () => void {
    const listener = (event: KeyboardEvent): void => {
        if (
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            !document.querySelector(SHOWN_TOOLTIP) ||
            (event.target as Element | null)?.closest?.(OVERLAYS) ||
            !close(event)
        ) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    };
    document.addEventListener('keydown', listener, true);
    return () => document.removeEventListener('keydown', listener, true);
}
