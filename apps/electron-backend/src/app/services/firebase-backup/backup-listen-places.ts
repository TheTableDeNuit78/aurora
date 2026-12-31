/**
 * 3R-FIREBASE-ECOUTE-DIRECT: how deep a kind's places are under its branch.
 * What an event changed (`heardChange`, `placesOf`, `treeOf`) moved to the
 * library the app of the phone listens with too (5.1); importers keep this
 * path.
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';

export {
    heardChange,
    placesOf,
    treeOf,
} from '@iptvnator/shared/firebase-backup';
export type {
    HeardChange,
    HeardPlace,
} from '@iptvnator/shared/firebase-backup';

/** 1: `<key>` (the accounts, the sealed kinds); 3: `<account>/<type>/<id>`. */
export function placeDepth(kind: string): number {
    if (kind === 'account') return 1;
    for (const module of BACKUP_KIND_MODULES)
        if (module.kind === kind) return module.shape === 'sealed' ? 1 : 3;
    return 3;
}
