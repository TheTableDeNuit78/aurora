import { app, clipboard, ipcMain } from 'electron';
import { ERROR_REPORT_COPY } from '@iptvnator/shared/interfaces';
import { auroraBuild } from '../services/aurora-build';
import { errorJournal } from '../services/error-journal-install';
import { errorReport } from '../services/error-report';

/**
 * « Copier le rapport » (IDEE-199): the text goes from here to the clipboard;
 * the page only learns how many errors it tells. Nothing is sent.
 */
export function registerErrorReportHandlers(): void {
    ipcMain.handle(ERROR_REPORT_COPY, async () => {
        const { text, errors } = await errorReport(
            errorJournal(),
            auroraBuild(app)
        );
        clipboard.writeText(text);
        // Another program may hold the clipboard, and nothing says it.
        const [title] = text.split('\n');
        return { success: clipboard.readText().startsWith(title), errors };
    });
}
