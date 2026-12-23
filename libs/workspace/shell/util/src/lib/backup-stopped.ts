import { InjectionToken, signal, type WritableSignal } from '@angular/core';

/**
 * Why the Firebase backup no longer runs: `sign-in`, it waits for Hugo's
 * password; `silent`, nothing has left this PC for three days.
 */
export type BackupStop = 'sign-in' | 'silent';

/**
 * Idea 166: the backup's stop, null while it runs. Written by the page that
 * follows the backup (`firebase-stopped-notice.ts`), read by the bar, which
 * puts a dot on Settings. Always null without the desktop app.
 */
export const BACKUP_STOPPED = new InjectionToken<
    WritableSignal<BackupStop | null>
>('BACKUP_STOPPED', { providedIn: 'root', factory: () => signal(null) });
