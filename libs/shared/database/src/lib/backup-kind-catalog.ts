import type { BackupKindModule } from './backup-kind';
import { BACKUP_CATEGORY_MODULE } from './backup-kind-category';
import { BACKUP_EPG_LINK_MODULE } from './backup-kind-epg-link';
import { BACKUP_PIN_MODULE } from './backup-kind-pin';

export { BACKUP_CATEGORY_MODULE, BACKUP_EPG_LINK_MODULE, BACKUP_PIN_MODULE };

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25 and 21:43: « tout ce qui
 * prend peu de place dans Firebase, sauf les téléchargements »): the three
 * small kinds of the catalog — the categories Hugo hid, the source pinned for
 * a film, the EPG links chosen by hand — in this order (`backup-kinds.ts`
 * lists them).
 */
export const BACKUP_CATALOG_MODULES: readonly BackupKindModule[] = [
    BACKUP_CATEGORY_MODULE,
    BACKUP_PIN_MODULE,
    BACKUP_EPG_LINK_MODULE,
];
