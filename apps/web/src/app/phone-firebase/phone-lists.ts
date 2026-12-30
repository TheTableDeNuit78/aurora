/**
 * The lists the phone shares with Hugo's PCs, set against the backup's (the
 * mobile app, 5.1): the titles taken off his Home page, his own lists of
 * films, the channels he hides, the versions he chose, the searches he waits
 * for. Joined by the PC's own rule (`mergeAuroraBackupList`).
 *
 * The app's own settings are not among them: the phone's are the phone's
 * (`phone-backup-settings`).
 */
import {
    AURORA_MERGED_LIST_NAMES,
    mergeAuroraBackupList,
    type AuroraMergedListName,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { readWindowLists } from '../backup-lists';

const NONE = '[]';

/**
 * Those that say more here than the backup just read: what he did before this
 * phone sent its lists, or while its storage was full.
 *
 * @param theirs the backup's texts, by name (`PhoneSettings.lists`).
 */
export function listsSayingMore(
    theirs: Readonly<Record<string, unknown>>
): AuroraMergedListName[] {
    const mine = readWindowLists(localStorage);
    return AURORA_MERGED_LIST_NAMES.filter((name) => {
        const [own, other] = [mine[name], theirs[name]];
        return (
            own !== undefined &&
            mergeAuroraBackupList(
                name,
                own,
                typeof other === 'string' ? other : NONE
            ).more
        );
    });
}

/** The text to write; `null`: the backup's says it all already. */
export function joinedList(id: string, theirs: string | null): string | null {
    const name = AURORA_MERGED_LIST_NAMES.find((known) => known === id);
    const own = name && readWindowLists(localStorage)[name];
    if (name === undefined || own === undefined) return null;
    const { text, more } = mergeAuroraBackupList(name, own, theirs ?? NONE);
    return more ? (text ?? own) : null;
}
