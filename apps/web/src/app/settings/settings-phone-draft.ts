import { FormControl, type FormGroup } from '@angular/forms';
import { phoneApp } from '@iptvnator/shared/interfaces';

const DRAFT_KEY = 'aurora.settings.draft';

/**
 * The settings changed and not saved yet, kept while the page lives (the
 * mobile app, 4.61). A PC asks before it closes on them; Android closes the
 * app without a word, and the page it opens again finds them here. One place
 * for all the settings pages, never their history entries: a page left
 * behind would bring back what was saved or discarded since.
 */
export interface SettingsPhoneDraft {
    /** Stages again what was kept; nothing is kept before. */
    restore(): void;
    /** Keeps the values at these paths, or nothing when there is none. */
    keep(paths: readonly string[]): void;
}

export function createSettingsPhoneDraft(form: FormGroup): SettingsPhoneDraft {
    // Filling the form counts false changes: they would replace the draft.
    let filled = false;

    return {
        restore(): void {
            if (!phoneApp()) return;
            const draft = readDraft();
            filled = true;
            for (const path of Object.keys(draft)) {
                const control = form.get(path);
                // A setting this version no longer has.
                if (!(control instanceof FormControl)) continue;
                // Before the value: one saved since is no change, and the
                // form takes its mark back.
                control.markAsDirty();
                control.setValue(draft[path]);
            }
        },
        keep(paths: readonly string[]): void {
            if (!filled) return;
            const draft: Record<string, unknown> = {};
            for (const path of paths) draft[path] = form.get(path)?.value;
            try {
                if (paths.length === 0) localStorage.removeItem(DRAFT_KEY);
                else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
            } catch {
                // No room left: as before, only the page holds them.
            }
        },
    };
}

function readDraft(): Record<string, unknown> {
    try {
        return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}');
    } catch {
        return {};
    }
}
