import { DestroyRef, inject, Injector, signal } from '@angular/core';
import { AbstractControl } from '@angular/forms';
import {
    XtreamConnectionTestResult,
    XtreamConnectionTestService,
    XtreamTestConnection,
} from './xtream-connection-test.service';

/**
 * Form-owned access test of the first screen; closing or editing invalidates
 * work. It tests the typed address only: no form offers a test button any more
 * (3R-ENLEVER-TESTER-HTTPS-HTTP-F4), and nothing rewrites the address.
 */
export function createXtreamConnectionTestState(form: AbstractControl) {
    const injector = inject(Injector);
    const destroyRef = inject(DestroyRef);
    const testing = signal(false);
    const result = signal<XtreamConnectionTestResult | null>(null);
    let generation = 0;
    const changes = form.valueChanges.subscribe(() => {
        generation++;
        result.set(null);
        testing.set(false);
    });
    destroyRef.onDestroy(() => {
        generation++;
        changes.unsubscribe();
    });

    return {
        testing,
        result,
        async test(): Promise<void> {
            if (testing()) return;
            const connection = form.getRawValue() as XtreamTestConnection;
            if (!connection.username?.trim() || !connection.password?.trim()) {
                result.set(null);
                return;
            }
            if (form.invalid) return;
            const owned = ++generation;
            const isCurrent = () =>
                owned === generation && !destroyRef.destroyed;
            testing.set(true);
            result.set(null);
            try {
                const response = await injector
                    .get(XtreamConnectionTestService)
                    .test(connection, isCurrent);
                if (!isCurrent()) return;
                result.set(response);
            } catch {
                if (isCurrent())
                    result.set({
                        status: 'unavailable',
                        serverUrl: connection.serverUrl,
                    });
            } finally {
                if (isCurrent()) testing.set(false);
            }
        },
    };
}
