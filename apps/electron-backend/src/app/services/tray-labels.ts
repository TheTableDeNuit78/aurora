/** What Aurora's icon near the clock says: its menu, and its text under the mouse. */
import { readFileSync } from 'node:fs';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces/language';
import type { IconProgress } from '../events/database/download-icon-progress';
import { appTranslationDirectory } from './app-icon';
import { localeTranslationFile } from './application-menu';

export interface TrayLabels {
    open: string;
    quit: string;
    /** Under the mouse, `{{percent}}` to be filled in. */
    downloading: string;
    downloadStarting: string;
    downloadPaused: string;
    downloadFailed: string;
}

const ENGLISH_LABELS: TrayLabels = {
    open: 'Open Aurora',
    quit: 'Quit Aurora',
    downloading: 'Downloading: {{percent}}%',
    downloadStarting: 'Downloading…',
    downloadPaused: 'Download paused: {{percent}}%',
    downloadFailed: 'A download failed',
};

/** The tray menu in Aurora's language, like the application menu. */
export function readTrayLabels(directory: string, locale: string): TrayLabels {
    try {
        const strings = JSON.parse(
            readFileSync(localeTranslationFile(directory, locale), 'utf8')
        );
        const labels: TrayLabels = {
            open: strings.TRAY?.OPEN,
            quit: strings.TRAY?.QUIT,
            downloading: strings.TRAY?.DOWNLOADING,
            downloadStarting: strings.TRAY?.DOWNLOAD_STARTING,
            downloadPaused: strings.TRAY?.DOWNLOAD_PAUSED,
            downloadFailed: strings.TRAY?.DOWNLOAD_FAILED,
        };
        if (Object.values(labels).every((text) => typeof text === 'string')) {
            return labels;
        }
    } catch {
        // A missing or unreadable file falls back to English below.
    }
    return ENGLISH_LABELS;
}

/**
 * The tray menu Aurora shows: its interface is French only (Hugo, 17 Nov 2026
 * at 01:25: « moi je veux que du français »), so is this menu, whatever
 * Windows' language.
 */
export function auroraTrayLabels(): TrayLabels {
    return readTrayLabels(appTranslationDirectory(), DEFAULT_APP_LANGUAGE);
}

/** What the icon says under the mouse. */
export function trayToolTip(
    labels: TrayLabels,
    downloads: IconProgress | null
): string {
    if (!downloads) return 'Aurora';
    const text = {
        normal: labels.downloading,
        indeterminate: labels.downloadStarting,
        paused: labels.downloadPaused,
        error: labels.downloadFailed,
    }[downloads.mode];
    const percent = String(Math.round(downloads.value * 100));
    return `Aurora — ${text.replace('{{percent}}', percent)}`;
}
