import {
    startAuroraHomeHiddenSync,
    type AuroraHomeHiddenSyncDeps,
} from './aurora-home-hidden-sync';
import type { AuroraPageSyncWindow } from './aurora-page-sync';
import { startAuroraTitleListsSync } from './aurora-title-lists-sync';

/**
 * What the phone's page keeps in its storage and shares with the PC: the
 * titles taken off the Home (C277 b1), and his lists of films and series
 * (idea 122). One file for the launch to load.
 */
export function startAuroraListsSync(
    win: AuroraPageSyncWindow,
    deps: AuroraHomeHiddenSyncDeps
): void {
    startAuroraHomeHiddenSync(win, deps);
    startAuroraTitleListsSync(win, deps);
}
