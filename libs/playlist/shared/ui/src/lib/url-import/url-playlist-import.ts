import { DestroyRef, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { applyPlaylistEpgImportPreference } from '@iptvnator/shared/m3u-utils';
import { DataService, type PlaylistImportRecovery } from '@iptvnator/services';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';

export interface UrlPlaylistDraft {
    autoImportEpg?: boolean;
    playlistUrl: string;
    playlistName?: string;
    userAgent?: string;
}

/**
 * The open dialog owns acquisition; abandoned responses never reach the store.
 * `landing`: passed by the welcome only (C353 a), so its list opens the
 * Accueil; without it, the action sent is the add dialog's, unchanged.
 */
export function createUrlPlaylistImport(
    options: { landing?: 'dashboard' } = {}
) {
    const data = inject(DataService);
    const store = inject(Store);
    const destroyRef = inject(DestroyRef);
    const pending = signal(false);
    const errorKey = signal<string | null>(null);
    const recovery = signal<PlaylistImportRecovery | null>(null);
    let generation = 0;
    const cancel = () => {
        generation++;
        pending.set(false);
        recovery.set(null);
    };
    destroyRef.onDestroy(cancel);

    async function submit(
        draft: UrlPlaylistDraft,
        completed: () => void,
        retry?: () => void
    ) {
        if (pending() || destroyRef.destroyed) return;
        const owned = ++generation;
        const current = () => owned === generation && !destroyRef.destroyed;
        pending.set(true);
        errorKey.set(null);
        recovery.set(null);
        try {
            const fetched = await data.fetchPlaylistDefinition(
                draft.playlistUrl.trim(),
                draft.userAgent?.trim() || undefined
            );
            if (!current()) return;
            const playlist = applyPlaylistEpgImportPreference(
                fetched,
                draft.autoImportEpg
            );
            const title = draft.playlistName?.trim();
            measureRendererPerformancePhase(
                RENDERER_PERFORMANCE_PHASE.M3U_IMPORT_DISPATCH,
                () =>
                    store.dispatch(
                        PlaylistActions.handleAddingPlaylistByUrl({
                            isTemporary: false,
                            playlist: title
                                ? { ...playlist, title, filename: title }
                                : playlist,
                            ...(options.landing
                                ? { landing: options.landing }
                                : {}),
                        })
                    )
            );
            completed();
        } catch (error) {
            if (!current()) return;
            const plain = await plainFailureKey(error);
            if (!current()) return;
            errorKey.set(plain ?? importErrorKey(error));
            const action = data.playlistImportRecovery?.(error, () => {
                if (current()) retry?.();
            });
            if (action) {
                errorKey.set(action.messageKey);
                recovery.set({
                    ...action,
                    run: () => {
                        if (current()) action.run();
                    },
                });
            }
        } finally {
            if (current()) pending.set(false);
        }
    }
    const clearError = () => {
        if (!pending()) {
            generation++;
            errorKey.set(null);
            recovery.set(null);
        }
    };
    return {
        pending,
        errorKey,
        recovery,
        submit,
        cancel,
        clearError,
    };
}

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14: « C »;
 * his go at 14:55): a list whose name is not found, or whose provider is
 * silent, said in plain words, the same on the PC and the phone as its toast
 * (`playlistFailureKey`) — no longer IPTVnator's raw code after the sentence
 * (#2041, « … (ETIMEDOUT) »), which the PC never had. Loaded with the first
 * failure, off the startup path (the welcome is on it: the initial-bytes
 * ratchet); a helper that did not load keeps the import's own sentence.
 * Through a module of this project (3R-LINT-IMPORT-DYNAMIQUE-INTERFACES-F4):
 * see plain-failure-key.ts.
 */
function plainFailureKey(error: unknown): Promise<string | null> {
    return import('./plain-failure-key')
        .then(({ playlistFailureKey }) => playlistFailureKey(error))
        .catch(() => null);
}

function importErrorKey(error: unknown): string {
    const details = error as {
        status?: number;
        response?: { status?: number };
        message?: string;
    } | null;
    const status =
        details?.status ??
        details?.response?.status ??
        Number(
            (typeof details?.message === 'string' ? details.message : '').match(
                /(?:status code|HTTP Error|Status:)\s*(\d{3})/i
            )?.[1]
        );
    return `HOME.URL_UPLOAD.${
        [401, 403, 404, 413].includes(status)
            ? `ERROR_${status}`
            : 'ERROR_FETCH_FAILED'
    }`;
}
