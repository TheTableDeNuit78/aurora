import { app, dialog } from 'electron';
import {
    DatabaseNotKeptError,
    DatabaseTooRecentError,
    databaseSetAsideAtOpen,
    setTooRecentDatabaseHandler,
    type DatabaseSetAsideReason,
    type TooRecentDatabaseChoice,
} from '@iptvnator/shared/database';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces';
import { nativeStrings, type NativeStrings } from './native-strings';

const SET_ASIDE_MESSAGE: Record<
    DatabaseSetAsideReason,
    (strings: NativeStrings) => string
> = {
    unreadable: (strings) => strings.databaseUnreadableMessage,
    'migration-failed': (strings) => strings.databaseMigrationFailedMessage,
    'too-recent': (strings) => strings.databaseTooRecentSetAsideMessage,
    // 4-24 c: never set aside at the open — the rebuild says its own box.
    damaged: (strings) => strings.databaseRebuiltMessage,
};

/**
 * 4-24 (idea 32): the open set the base aside (unreadable, or its update
 * failed) and started from a fresh one — said once, with the folder where it
 * is kept. Not awaited: the app goes on behind the box, as the old Aurora's
 * notification let it (`main/index.ts:122-131`).
 *
 * 3R-REPRENDRE-DONNEES-CATALOGUE-F5: his data taken back from a copy is not a
 * fresh base — the box said it was, right after « Reprendre tes données ».
 */
export function announceDatabaseSetAside(): void {
    const setAside = databaseSetAsideAtOpen();
    if (!setAside) return;
    const strings = nativeStrings();
    const { restoredFrom } = setAside;
    void dialog
        .showMessageBox({
            type: restoredFrom ? 'info' : 'warning',
            title: 'Aurora',
            message: restoredFrom
                ? strings.databaseRestoredMessage.replace('{{date}}', () =>
                      copyDay(restoredFrom)
                  )
                : SET_ASIDE_MESSAGE[setAside.reason](strings),
            detail: (restoredFrom
                ? strings.databaseRestoredDetail
                : strings.databaseSetAsideDetail
            ).replace('{{path}}', () => setAside.folder),
            buttons: [strings.ok],
            defaultId: 0,
            noLink: true,
        })
        .catch(() => undefined);
}

/**
 * A base to replace that could not be kept stays where it is, and the app
 * does not run on a fresh one over it: the box says why and where, then the
 * app quits. Returns `false` for any other error, which goes on as before.
 */
export async function explainDatabaseNotKept(error: unknown): Promise<boolean> {
    if (!(error instanceof DatabaseNotKeptError)) return false;
    const strings = nativeStrings();
    await dialog
        .showMessageBox({
            type: 'error',
            title: 'Aurora',
            message: strings.databaseNotKeptMessage,
            detail: strings.databaseNotKeptDetail.replace(
                '{{path}}',
                () => error.path
            ),
            buttons: [strings.quit],
            defaultId: 0,
            noLink: true,
        })
        .catch(() => undefined);
    app.quit();
    return true;
}

let tooRecentChoice: Promise<TooRecentDatabaseChoice> | null = null;

/**
 * 4-24 b (idea 32: « une base écrite par une version plus récente n'est
 * jamais ouverte en silence »): the base was written by a newer Aurora, and
 * nothing was written to it. The box waits for the answer — every database
 * call waits with it (`setTooRecentDatabaseHandler`). Quit (the default, and
 * Escape) leaves the base as it is and quits; « Start from a fresh
 * database » sets it aside whole in `base-plus-recente-<date>` (the next box says
 * where). 4-24 d: when the newer Aurora left a copy of his data taken before
 * its update (`restorableCopy`), « Reprendre tes données du <day> » sets the
 * base aside the same way, then takes that copy back into the fresh one.
 * Asked once per run: a later call gets the same answer.
 */
export function askAboutTooRecentDatabase(
    error?: DatabaseTooRecentError
): Promise<TooRecentDatabaseChoice> {
    if (tooRecentChoice) return tooRecentChoice;
    tooRecentChoice = (async () => {
        const strings = nativeStrings();
        const choices: TooRecentDatabaseChoice[] = ['quit'];
        const buttons = [strings.quit];
        const copy = error?.restorableCopy;
        if (copy) {
            choices.push('restore-copy');
            buttons.push(
                strings.databaseTooRecentRestore.replace('{{date}}', () =>
                    copyDay(copy.takenAt)
                )
            );
        }
        choices.push('start-fresh');
        buttons.push(strings.databaseStartFresh);
        const { response } = await dialog
            .showMessageBox({
                type: 'warning',
                title: 'Aurora',
                message: strings.databaseTooRecentMessage,
                detail: strings.databaseTooRecentDetail,
                buttons,
                defaultId: 0,
                cancelId: 0,
                noLink: true,
            })
            .catch(() => ({ response: 0 }));
        const choice = choices[response] ?? 'quit';
        if (choice === 'quit') app.quit();
        return choice;
    })();
    return tooRecentChoice;
}

/** « 16 décembre 2026 »: the day, in Aurora's language. */
function copyDay(takenAt: Date): string {
    return new Intl.DateTimeFormat(DEFAULT_APP_LANGUAGE, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    }).format(takenAt);
}

/** Before any database call: the question above answers for them all. */
export function installTooRecentDatabaseQuestion(): void {
    setTooRecentDatabaseHandler(askAboutTooRecentDatabase);
}

/** The open was refused for a base of a newer Aurora: Quit was chosen. */
export function isTooRecentDatabaseQuit(error: unknown): boolean {
    return error instanceof DatabaseTooRecentError;
}

/** For tests: the next call asks again. */
export function resetTooRecentChoiceForTests(): void {
    tooRecentChoice = null;
}
