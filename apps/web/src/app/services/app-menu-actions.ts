import { DestroyRef, inject } from '@angular/core';
import { Router } from '@angular/router';

/**
 * Attach immediately. Electron's menu sends « settings » alone since
 * IPTVnator's updater left (C531 A): any other action is ignored.
 */
export function startAppMenuActions(): void {
    const router = inject(Router);
    const lifetime = inject(DestroyRef);
    const unsubscribe = window.electron?.onAppMenuAction?.(async (action) => {
        if (lifetime.destroyed || action !== 'settings') return;
        await router.navigateByUrl('/workspace/settings');
    });
    if (unsubscribe) lifetime.onDestroy(unsubscribe);
}
