import {
    AURORA_HOME_HIDDEN_CAP,
    auroraHomeHiddenAdd,
    auroraHomeHiddenMarksOf,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
} from './aurora-home-hidden-sync';
import {
    AURORA_OWN_LIST_NAMES,
    mergeAuroraOwnList,
    type AuroraOwnListMerge,
} from './aurora-own-lists';
import {
    auroraTitleListsHoldMore,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
} from './aurora-title-lists';

/**
 * Two texts of one of his lists made one, by the same rule for the PC's base
 * (`backup-setting-merge.ts`) and for the app of the phone, which sends its
 * lists itself (the mobile app, 5.1). With a rule each, the two could answer
 * each other for ever.
 *
 * In the entry `aurora-sync`, off the startup path.
 */
export const AURORA_MERGED_LIST_NAMES = [
    'homeHidden',
    'titleLists',
    ...AURORA_OWN_LIST_NAMES,
] as const;
export type AuroraMergedListName = (typeof AURORA_MERGED_LIST_NAMES)[number];

/** `theirs`: the text another device holds; `[]` when it holds none. */
export function mergeAuroraBackupList(
    name: AuroraMergedListName,
    mine: string,
    theirs: string
): AuroraOwnListMerge {
    if (name === 'homeHidden') return mergeHomeHidden(mine, theirs);
    if (name === 'titleLists') return mergeTitleLists(mine, theirs);
    return mergeAuroraOwnList(name, mine, theirs);
}

/** Whether `mine` holds a shared mark newer than the one `theirs` holds. */
function holdsMore(
    mine: AuroraHomeHiddenMarks,
    theirs: AuroraHomeHiddenMarks
): boolean {
    for (const account of Object.keys(mine)) {
        const titles = mine[account];
        for (const title of Object.keys(titles)) {
            if (!((theirs[account]?.[title] ?? 0) >= titles[title]))
                return true;
        }
    }
    return false;
}

function mergeHomeHidden(mine: string, theirs: string): AuroraOwnListMerge {
    const their = auroraHomeHiddenMarksOf(parseAuroraHomeHiddenStore(theirs));
    const { store, added } = auroraHomeHiddenAdd(
        parseAuroraHomeHiddenStore(mine),
        their,
        AURORA_HOME_HIDDEN_CAP
    );
    return {
        text: added > 0 ? JSON.stringify(store) : null,
        // Never at the cap: each side drops its own oldest marks, and the two
        // could send for ever.
        more:
            store.length < AURORA_HOME_HIDDEN_CAP &&
            holdsMore(auroraHomeHiddenMarksOf(store), their),
    };
}

function mergeTitleLists(mine: string, theirs: string): AuroraOwnListMerge {
    const own = parseAuroraTitleLists(mine);
    const their = parseAuroraTitleLists(theirs);
    const text = auroraTitleListsText(mergeAuroraTitleLists(own, their));
    return {
        text: text === auroraTitleListsText(own) ? null : text,
        more: auroraTitleListsHoldMore(own, their),
    };
}
