import type { TranslateFn } from './workspace-shell-search-labels';

export type XtreamRefreshPreparationPhase =
    | 'collecting-user-data'
    | 'deleting-content'
    | 'deleting-categories'
    | string
    | null
    | undefined;

export function buildXtreamRefreshPreparationPhaseLabel(
    phase: XtreamRefreshPreparationPhase,
    translate: TranslateFn
): string {
    switch (phase) {
        case 'collecting-user-data':
            return translate('WORKSPACE.SHELL.XTREAM_REFRESH_COLLECTING_DATA');
        case 'deleting-content':
            return translate('WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CONTENT');
        case 'deleting-categories':
            return translate(
                'WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CATEGORIES'
            );
        default:
            return translate('WORKSPACE.SHELL.XTREAM_REFRESH_COLLECTING_DATA');
    }
}

export function buildXtreamImportPhaseLabel(
    phase: string | null | undefined,
    translate: TranslateFn
): string {
    switch (phase) {
        case 'loading-cached':
            return translate('WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED');
        case 'preparing-content':
            return translate('WORKSPACE.SHELL.XTREAM_IMPORT_PREPARING');
        case 'loading-categories':
        case 'loading-live':
        case 'loading-movies':
        case 'loading-series':
            return translate('WORKSPACE.SHELL.XTREAM_IMPORT_LOADING');
        case 'saving-categories':
        case 'saving-content':
            return translate('WORKSPACE.SHELL.XTREAM_IMPORT_SAVING');
        case 'restoring-favorites':
            return translate(
                'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_FAVORITES'
            );
        case 'restoring-recently-viewed':
            return translate('WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_RECENT');
        default:
            return '';
    }
}

export function formatLocalizedNumber(
    value: number,
    currentLang: string | null | undefined,
    defaultLang: string | null | undefined
): string {
    const locale = currentLang || defaultLang || 'en';
    return new Intl.NumberFormat(locale).format(value);
}
