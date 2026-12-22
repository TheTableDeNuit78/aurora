/**
 * 4-23 — the arrows inside « ⋯ » (the old Aurora's D602, `lienVise`; W3C
 * APG "Disclosure Navigation Menu", where they are optional): ↓ on the
 * button of an open panel goes to its first entry; on an entry, ↓ ↑ Home
 * End go from one entry to another without leaving the list (no wrap, as
 * the APG says). Any other key stays with whoever has it.
 */

/** The entry the key goes to, or `null` when the key is not ours. */
export function moreEntryTarget(
    key: string,
    here: number,
    onButton: boolean,
    count: number
): number | null {
    if (count === 0) {
        return null;
    }
    if (onButton) {
        return key === 'ArrowDown' ? 0 : null;
    }
    if (here < 0) {
        return null;
    }
    switch (key) {
        case 'ArrowDown':
            return Math.min(here + 1, count - 1);
        case 'ArrowUp':
            return Math.max(here - 1, 0);
        case 'Home':
            return 0;
        case 'End':
            return count - 1;
        default:
            return null;
    }
}

/**
 * The panel's entries the keyboard can reach, in their order: its screens
 * and pages (a greyed screen has no link and is skipped, as Tab skips it),
 * then the keyboard list's button — the old Aurora's arrows only knew its
 * links, so its last entry was out of their reach.
 */
export function moreEntries(panel: HTMLElement): HTMLElement[] {
    return Array.from(
        panel.querySelectorAll<HTMLElement>(
            'a.rail-more-link[href]:not([aria-disabled="true"]),' +
                ' button.rail-more-link:not([disabled])'
        )
    );
}

/**
 * Moves the focus for a key pressed in « ⋯ »'s zone while its panel is
 * open. True when the key was used: the caller then stops its default (the
 * page would scroll, a player's volume would move). A modified key is never
 * ours (Shift+Home selects, Alt+↓ is the browser's).
 */
export function moveMoreFocus(
    event: KeyboardEvent,
    button: HTMLElement | null,
    panel: HTMLElement
): boolean {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return false;
    }
    const entries = moreEntries(panel);
    const active = panel.ownerDocument.activeElement;
    const target = moreEntryTarget(
        event.key,
        entries.indexOf(active as HTMLElement),
        button !== null && active === button,
        entries.length
    );
    if (target === null) {
        return false;
    }
    entries[target].focus();
    return true;
}
