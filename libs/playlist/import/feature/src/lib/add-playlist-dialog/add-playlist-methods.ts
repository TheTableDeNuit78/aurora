import type { PlaylistType } from '@iptvnator/playlist/shared/ui';
import { ProviderImportCandidate } from '@iptvnator/shared/interfaces';

/**
 * Flat connection-method model: each entry selects one form without nesting.
 */
export interface PlaylistMethodOption {
    value: PlaylistType;
    labelKey: string;
    subKey: string;
}

/** The methods that add an M3U playlist. */
export const M3U_METHODS: readonly PlaylistType[] = ['url', 'file', 'text'];

/** The import form a picked auto-detect candidate prefills. */
export const METHOD_BY_CANDIDATE_KIND: Record<
    ProviderImportCandidate['kind'],
    PlaylistType
> = {
    xtream: 'xtream',
    stalker: 'stalker',
    'm3u-url': 'url',
    'm3u-text': 'text',
};

// Order matches the v0.22 mockup left-to-right: URL first (Most common),
// then File, Xtream credentials, Stalker portal, raw text paste. Each
// entry stands on its own — no nested subtypes. Labels are short and
// sentence-cased; the "Add via …" / "Add Xtreme Code" wording from the
// old tab labels is redundant inside a dialog already titled "Add
// playlist". (Out of the dialog's component since 3R-STALKER-REGLAGE-D-F1,
// which kept it under its 400 lines.)
export const PLAYLIST_METHOD_OPTIONS: readonly PlaylistMethodOption[] = [
    {
        value: 'url',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_URL_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_URL_SUB',
    },
    {
        value: 'file',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_FILE_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_FILE_SUB',
    },
    {
        value: 'xtream',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_SUB',
    },
    {
        value: 'stalker',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_STALKER_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_STALKER_SUB',
    },
    {
        value: 'text',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_TEXT_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_TEXT_SUB',
    },
    {
        value: 'auto',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_AUTO_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_AUTO_SUB',
    },
];

/** The methods drawn: Stalker's and M3U's, each while it shows. */
export function drawnMethods(
    stalker: boolean,
    m3u: boolean
): PlaylistMethodOption[] {
    return PLAYLIST_METHOD_OPTIONS.filter(({ value }) =>
        value === 'stalker' ? stalker : m3u || !M3U_METHODS.includes(value)
    );
}
