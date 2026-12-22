import { Subject } from 'rxjs';
import type { XtreamNewTitlesToastData } from './xtream-new-titles-toast.component';

/*
 * Material's snack bar as the daily update's toasts meet it, for the specs.
 * Moved out of xtream-daily-update-runtime.spec.ts at the assembly of
 * 16 Dec 2026, with the searches he waits for (4-15) the spec passed its
 * 1200-line ceiling. A `.stub.ts`: kept out of the app's build
 * (apps/web/tsconfig.app.json).
 */

/** A toast's ref, as Material hands it: its button, its end. */
export function toastRef() {
    const action = new Subject<void>();
    const dismissed = new Subject<void>();
    return {
        action,
        dismissed,
        ref: {
            onAction: () => action.asObservable(),
            afterDismissed: () => dismissed.asObservable(),
            dismiss: () => dismissed.next(),
        },
    };
}

/**
 * Material as the new titles' toast meets it (C369 2 B): each toast opened
 * from the component, its config, its ref; `_openedSnackBarRef` what a test
 * says opened over it.
 */
export function newTitlesBar() {
    const toasts: {
        readonly data: XtreamNewTitlesToastData;
        readonly duration: number | undefined;
        readonly toast: ReturnType<typeof toastRef>;
        gone: boolean;
    }[] = [];
    const bar = {
        _openedSnackBarRef: null as unknown,
        openFromComponent: jest.fn(
            (
                _component: unknown,
                config: { data: XtreamNewTitlesToastData; duration?: number }
            ) => {
                const toast = toastRef();
                const entry = {
                    data: config.data,
                    duration: config.duration,
                    toast,
                    gone: false,
                };
                toast.dismissed.subscribe(() => (entry.gone = true));
                toasts.push(entry);
                return toast.ref;
            }
        ),
    };
    return {
        bar,
        toasts,
        /** What each toast says now. */
        texts: () => toasts.map(({ data }) => data.text()),
        last: () => toasts[toasts.length - 1],
    };
}
