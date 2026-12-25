/**
 * Tells `changed` which card of `host` has the focus, null when none has;
 * returns what stops it.
 */
export function followFocusedCard(
    host: HTMLElement,
    changed: (card: HTMLElement | null) => void
): () => void {
    const onFocusIn = (event: Event) => {
        const target = event.target as HTMLElement | null;
        changed(target?.closest?.<HTMLElement>('mat-card') ?? null);
    };
    // The window losing the front leaves the focus on its card.
    const onFocusOut = (event: Event) => {
        if (host.ownerDocument.activeElement !== event.target) changed(null);
    };
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('focusout', onFocusOut);
    return () => {
        host.removeEventListener('focusin', onFocusIn);
        host.removeEventListener('focusout', onFocusOut);
    };
}
