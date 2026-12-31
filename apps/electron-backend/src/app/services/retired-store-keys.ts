/**
 * Keys that players Aurora no longer has kept in the main-process config
 * file. The embedded MPV player's: its frame-copy opt-in, its extra libmpv
 * options and its auto-reconnect (it left with C318 c, Hugo, 3 Dec 2026).
 * The outside MPV and VLC's: their paths, their extra arguments and their
 * reuse of one window (they left with 3R-LECTEURS-P18F-2-3). IPTVnator's
 * update channel: Aurora has no updater (Hugo #434, 16 Nov 2026 at 23:35:
 * « Et sup les maj auto aussi »), and the channel's code left with
 * 3R-CODE-MORT-MAJ-DEBRANCHEES-F1. The remote control's switch and port (it
 * left with 3R-TELECOMMANDE-SUPPRIMER-F5, Hugo, 12 Dec 2026: « La
 * télécommande, supprime-la. »). What the PC and its server last agreed on for
 * the titles that did not answer (3R-ENLEVER-NE-REPONDENT-PAS-F4) and the
 * window's zoom level (3R-ENLEVER-ZOOM-APP-F4), both gone on Hugo's word of
 * 18 Dec 2026 at 23:19. The switch of the pause of a portal that does not
 * answer: the pause is always on (OPTION-SUSPENDRE-REQUETES-F5, Hugo, 30 Dec
 * 2026, #3332). The settings bootstrap deletes them at start, so the file
 * keeps nothing that no code reads.
 */
export const RETIRED_STORE_KEYS: readonly string[] = [
    'APP_UPDATE_CHANNEL',
    'EMBEDDED_MPV_FRAME_COPY',
    'EMBEDDED_MPV_EXTRA_OPTIONS',
    'EMBEDDED_MPV_AUTO_RECONNECT',
    'HOSTED_MIRROR_MUTED',
    'MPV_PLAYER_PATH',
    'MPV_PLAYER_ARGUMENTS',
    'MPV_REUSE_INSTANCE',
    'PORTAL_CONNECTIVITY_GUARD',
    'VLC_PLAYER_PATH',
    'VLC_PLAYER_ARGUMENTS',
    'VLC_REUSE_INSTANCE',
    'ZOOM_LEVEL',
    'remoteControl',
    'remoteControlPort',
];

/** What it needs of the config store (`store.service.ts`). */
export interface RetiredKeysStore {
    has(key: string): boolean;
    delete(key: string): void;
}

/**
 * Deletes each retired key still in the file. Only those: a delete rewrites
 * the whole file, so a start with nothing left to forget writes nothing.
 */
export function forgetRetiredStoreKeys(target: RetiredKeysStore): void {
    for (const key of RETIRED_STORE_KEYS) {
        if (target.has(key)) target.delete(key);
    }
}
