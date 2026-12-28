import { DestroyRef, signal } from '@angular/core';
import { onEscapeUnderTooltip } from '@iptvnator/services';
import { EpgDateNavigationDirection } from '../epg-date';

export interface EpgGuideFocus {
    readonly row: number;
    /** Block index inside the row, or null when the whole row is focused. */
    readonly block: number | null;
}

export interface EpgGuideKeyboardHost {
    rowCount(): number;
    blockCount(row: number): number;
    /** Index of the playing channel's row, or -1. */
    activeRow(): number;
    /** The block ← or → enters the row on, none of it being focused. */
    entryBlock(row: number): number;
    /** True while a dialog owns the keyboard. */
    isBlocked(): boolean;
    /**
     * True when the key belongs to the guide: the listener is on the document,
     * so a target that is neither inside the guide nor an unfocused page keeps
     * its own keys (the docked player, the header).
     */
    isOwnedTarget(target: EventTarget | null): boolean;
    play(row: number): void;
    details(row: number, block: number): void;
    /**
     * Scroll the focus moved by an arrow key into view. N and the day keys
     * scroll on their own; a reveal after them would cancel their scroll.
     */
    revealFocus(): void;
    jumpNow(): void;
    stepDay(direction: EpgDateNavigationDirection): void;
    close(): void;
    /**
     * C65 A (4): close what the guide opened beside itself — the programme's
     * sheet beside the image, which is not modal — and say whether there was
     * one; Escape then leaves the guide open.
     */
    dismiss?(): boolean;
}

/**
 * Whether a key aimed at `target` belongs to the guide. The listener is on
 * the document, so anything focused elsewhere — the docked player, the
 * header — keeps its own keys; only the guide's own subtree and an
 * unfocused page are ours. `document.body` is the target right after the
 * `G` shortcut opened the guide, and a synthetic event carries no target
 * at all.
 */
export function guideOwnsTarget(
    guide: HTMLElement,
    target: EventTarget | null
): boolean {
    if (target === null) return true;
    if (!(target instanceof Node)) return false;
    return (
        target === document.body ||
        target === document.documentElement ||
        guide.contains(target)
    );
}

/**
 * Controls the guide must not steal keys from: form fields, buttons, menu and
 * listbox items, links and editable content — anywhere the browser or a
 * Material overlay already gives the key a meaning.
 */
const INTERACTIVE_SELECTOR =
    'input, textarea, select, button, [role="button"], [role="menuitem"],' +
    ' [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"],' +
    ' a[href], [contenteditable=""], [contenteditable="true"]';

/**
 * The guide's own grid surfaces (channel cells and programme cards) carry
 * `role="button"` for assistive technology, so they match the selector above
 * even though the guide owns their keys. They opt back in with
 * `data-epg-guide-grid`; a real control nested inside one (the catch-up
 * button) is the closest match and still wins.
 */
const GUIDE_GRID_ATTRIBUTE = 'data-epg-guide-grid';

function isForeignInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target.isContentEditable) {
        return true;
    }
    const interactive = target.closest(INTERACTIVE_SELECTOR);
    return (
        interactive !== null && !interactive.hasAttribute(GUIDE_GRID_ATTRIBUTE)
    );
}

/**
 * Where Escape already means something to the control itself: typing (the
 * toolbar fields clear, then blur, on their own Escape) and the items of a
 * menu or a listbox, whose overlay closes first. A plain button or link gives
 * Escape no meaning, so there it still closes the guide — the « Affichage »
 * menu hands the focus back to its button when it closes (TESTS.md, Guide TV,
 * seen in the app on 20 Nov 2026).
 */
const ESCAPE_OWNER_SELECTOR =
    'input, textarea, select, [role="menuitem"], [role="menuitemcheckbox"],' +
    ' [role="menuitemradio"], [role="option"], [contenteditable=""],' +
    ' [contenteditable="true"]';

function ownsEscape(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    return (
        target.isContentEditable ||
        target.closest(ESCAPE_OWNER_SELECTOR) !== null
    );
}

/** The strip beside the image: it takes its own Escape, and keeps it. */
const NOW_PLAYING_STRIP = 'app-epg-guide-now-playing';

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/**
 * Roving focus for the guide grid. ↑/↓ move between rows, ←/→ between the
 * focused row's programmes, Enter plays the row, I opens details, N jumps to
 * now, PgUp/PgDn change the day, Esc closes (an open sheet first, C65 A (4)).
 * Every key but Esc requires the
 * host to own the event's target. Returns whether the event was consumed so
 * the caller can `preventDefault()`.
 */
export class EpgGuideKeyboardController {
    readonly focus = signal<EpgGuideFocus | null>(null);

    constructor(private readonly host: EpgGuideKeyboardHost) {}

    /**
     * A short programme shows its title in a tooltip: with the mouse on one,
     * the first Escape closed neither the sheet nor the guide. `press` is the
     * guide's own key handler, which prevents the default of a key it used.
     */
    watchTooltips(
        destroyRef: DestroyRef,
        press: (event: KeyboardEvent) => void
    ): void {
        const stop = onEscapeUnderTooltip((event) => {
            const target = event.target as Element | null;
            if (target?.closest?.(NOW_PLAYING_STRIP)) return false;
            press(event);
            return event.defaultPrevented;
        });
        destroyRef.onDestroy(stop);
    }

    handle(event: KeyboardEvent): boolean {
        if (
            event.defaultPrevented ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            this.host.isBlocked()
        ) {
            return false;
        }
        // Escape is the documented close key and works from anywhere on the
        // page, a focused button included, unless the target gives it its own
        // meaning; every other guide key applies only while the guide owns
        // the target, or it would be stolen from whatever else has the focus.
        if (event.key === 'Escape') {
            if (ownsEscape(event.target)) return false;
            if (!this.host.dismiss?.()) this.host.close();
            return true;
        }
        if (
            isForeignInteractiveTarget(event.target) ||
            !this.host.isOwnedTarget(event.target)
        ) {
            return false;
        }
        switch (event.key) {
            case 'ArrowDown':
                return this.moveRow(1);
            case 'ArrowUp':
                return this.moveRow(-1);
            case 'ArrowRight':
                return this.moveBlock(1);
            case 'ArrowLeft':
                return this.moveBlock(-1);
            case 'Enter':
                return this.play();
            case 'i':
            case 'I':
                return this.details();
            case 'n':
            case 'N':
                return this.jumpNow();
            case 'PageUp':
                this.host.stepDay('prev');
                return true;
            case 'PageDown':
                this.host.stepDay('next');
                return true;
            default:
                return false;
        }
    }

    private currentRow(): number {
        const focused = this.focus();
        if (focused) {
            return focused.row;
        }
        return this.host.activeRow();
    }

    private moveRow(delta: number): boolean {
        const count = this.host.rowCount();
        if (count === 0) {
            return false;
        }
        const current = this.currentRow();
        const next =
            current < 0
                ? delta > 0
                    ? 0
                    : count - 1
                : clamp(current + delta, 0, count - 1);
        this.focus.set({ row: next, block: null });
        this.host.revealFocus();
        return true;
    }

    private moveBlock(delta: number): boolean {
        const count = this.host.rowCount();
        if (count === 0) {
            return false;
        }
        const row = clamp(Math.max(0, this.currentRow()), 0, count - 1);
        const blocks = this.host.blockCount(row);
        const current =
            this.focus()?.row === row ? (this.focus()?.block ?? null) : null;
        const next =
            current === null ? this.host.entryBlock(row) : current + delta;
        this.focus.set({
            row,
            block: blocks === 0 ? null : clamp(next, 0, blocks - 1),
        });
        this.host.revealFocus();
        return true;
    }

    /**
     * The jump scrolls to the playing row, so the focus follows it there. Left
     * on a far row it would be recycled during the scroll, dropping the DOM
     * focus to the page, and the next arrow key would scroll all the way back.
     * Nothing playing, it keeps its row, not its programme: → would go back to
     * the hour just left.
     */
    private jumpNow(): boolean {
        const active = this.host.activeRow();
        const listed = active >= 0 && active < this.host.rowCount();
        const row = listed ? active : this.focus()?.row;
        if (row !== undefined) {
            this.focus.set({ row, block: null });
        }
        this.host.jumpNow();
        return true;
    }

    private play(): boolean {
        const row = this.currentRow();
        if (row < 0 || row >= this.host.rowCount()) {
            return false;
        }
        this.host.play(row);
        return true;
    }

    private details(): boolean {
        const focused = this.focus();
        if (!focused || focused.block === null) {
            return false;
        }
        this.host.details(focused.row, focused.block);
        return true;
    }
}
