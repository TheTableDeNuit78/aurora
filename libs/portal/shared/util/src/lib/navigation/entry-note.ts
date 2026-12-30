import { inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { clearNavigationStateKeys } from './workspace-portal-navigation';

export interface EntryNote<T> {
    /** What the page of the entry on screen was left with, if anything. */
    read(): T | undefined;
    /** Now: for a page that covers itself, without the router. */
    write(): void;
}

/**
 * What a page is left with, kept under `key` in its own history entry: a
 * Back or a Forward to it reads it again, whatever was opened from there
 * meanwhile, and a new visit, which has an entry of its own, never does.
 *
 * Written when the app opens another page, this one still there. Not on a
 * Back: the browser is then already on the entry it shows. `value` says null
 * for nothing to keep, undefined to leave the entry as it is.
 *
 * Must run in an injection context.
 */
export function injectEntryNote<T>(
    key: string,
    value: () => T | null | undefined
): EntryNote<T> {
    const read = (): T | undefined => window.history.state?.[key];
    const write = (): void => {
        const next = untracked(value);
        if (next === undefined || next === read()) return;
        if (next === null) {
            clearNavigationStateKeys([key]);
            return;
        }
        try {
            window.history.replaceState(
                { ...window.history.state, [key]: next },
                document.title
            );
        } catch {
            // A refused history write must never keep the next page shut.
        }
    };
    inject(Router)
        .events?.pipe(takeUntilDestroyed())
        .subscribe((event) => {
            if (
                event instanceof NavigationStart &&
                event.navigationTrigger !== 'popstate'
            ) {
                write();
            }
        });
    return { read, write };
}
