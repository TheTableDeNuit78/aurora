/**
 * What the journal of errors listens to (IDEE-199): the console of this
 * process and of the page, the processes that fall, the threads of the
 * database and of the guide. Nothing changes for any of them: each word still
 * goes where it went, an error still stops what it stopped.
 *
 * No `crashReporter`: a picture of the memory may hold his passwords.
 */
import type { App, WebContents } from 'electron';
import type { Worker } from 'node:worker_threads';
import { describeForReport } from '@iptvnator/shared/logging/describe-for-report';
import { auroraBuild } from './aurora-build';
import { ErrorJournal, type ErrorJournalLevel } from './error-journal';

const PAGE_LEVELS: Readonly<Record<string, ErrorJournalLevel | undefined>> = {
    error: 'erreur',
    warning: 'attention',
};

let journal: ErrorJournal | null = null;

/** Null in an instance that did not start: another one owns the profile. */
export function errorJournal(): ErrorJournal | null {
    return journal;
}

/** Once, by the instance that owns the profile. */
export function installErrorJournal(app: App): ErrorJournal {
    if (journal) return journal;
    const kept = new ErrorJournal(app.getPath('userData'), () =>
        auroraBuild(app)
    );
    journal = kept;

    listenToConsole(kept, 'error', 'erreur');
    listenToConsole(kept, 'warn', 'attention');

    // Heard before the app decides anything, whatever it decides.
    process.on('uncaughtExceptionMonitor', (error) => {
        kept.note('erreur', 'PC', () =>
            describeForReport(['Pas rattrapée :', error])
        );
        kept.flushSync();
    });
    // A database's or a guide's thread writes there, not to this console.
    process.on('worker', (worker: Worker) => {
        worker.stderr.on('data', (words: Buffer | string) =>
            kept.note('erreur', 'tâche de fond', () => String(words).trimEnd())
        );
    });

    app.on('web-contents-created', (_event, contents) =>
        listenToPage(kept, contents)
    );
    app.on('render-process-gone', (_event, _contents, { reason, exitCode }) => {
        if (reason === 'clean-exit') return;
        kept.note('erreur', 'page', () => `Tombée : ${reason} (${exitCode})`);
        kept.flushSync();
    });
    app.on('child-process-gone', (_event, { type, reason, exitCode }) => {
        if (reason === 'clean-exit') return;
        kept.note('erreur', type, () => `Tombé : ${reason} (${exitCode})`);
    });

    // Not « will-quit »: a film on the TV may hold that one, and give it up.
    app.on('quit', () => kept.close());
    // Windows shutting down says no « quit ».
    app.on('browser-window-created', (_event, window) =>
        window.on('session-end', () => kept.close())
    );
    return kept;
}

function listenToConsole(
    kept: ErrorJournal,
    method: 'error' | 'warn',
    level: ErrorJournalLevel
): void {
    const original = console[method];
    console[method] = (...args: unknown[]) => {
        original.apply(console, args);
        kept.note(level, 'PC', () => describeForReport(args));
    };
}

function listenToPage(kept: ErrorJournal, contents: WebContents): void {
    contents.on('console-message', (details) => {
        const level = PAGE_LEVELS[details.level];
        if (!level) return;
        const { message, sourceId, lineNumber } = details;
        kept.note(level, 'page', () =>
            sourceId ? `${message}\n    at ${sourceId}:${lineNumber}` : message
        );
    });
}
