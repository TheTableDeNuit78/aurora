import {
    PlaylistMeta,
    resolvePlaylistSourceKind,
    SourceStatus,
} from '@iptvnator/shared/interfaces';
import { SourceDisplayFields, sourceDisplayUrl } from './source-display';

/** `TranslateService.instant` or a test double. */
export type SourceTranslate = (
    key: string,
    params?: Record<string, unknown>
) => string;

export interface SourceFormatContext {
    translate: SourceTranslate;
    /** A BCP 47 locale for `Intl`, e.g. from `normalizeDateLocale`. */
    locale: string;
    now: number;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function toDate(value: string | number | undefined | null): Date | null {
    if (value === undefined || value === null || value === '') {
        return null;
    }
    const date =
        typeof value === 'number' || /^\d+$/.test(value)
            ? new Date(Number(value))
            : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function dateFormat(
    locale: string,
    options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
    try {
        return new Intl.DateTimeFormat(locale, options);
    } catch {
        return new Intl.DateTimeFormat('en', options);
    }
}

/**
 * A short date in the UI language: day and month, the year only when it is
 * not the current one, and the time when asked for.
 */
export function formatSourceDate(
    value: string | number | undefined | null,
    locale: string,
    now: number,
    withTime = false
): string | null {
    const date = toDate(value);
    if (!date) {
        return null;
    }
    const sameYear = date.getFullYear() === new Date(now).getFullYear();
    return dateFormat(locale, {
        day: 'numeric',
        month: 'short',
        ...(sameYear ? {} : { year: 'numeric' }),
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(date);
}

/** "3 days" / "5 hours" in the UI language; null under an hour. */
export function formatSourceDuration(
    since: number,
    locale: string,
    now: number
): string | null {
    const elapsed = now - since;
    const [unit, amount] =
        elapsed >= DAY_MS
            ? (['day', Math.floor(elapsed / DAY_MS)] as const)
            : (['hour', Math.floor(elapsed / HOUR_MS)] as const);
    if (amount < 1) {
        return null;
    }
    // The app's TypeScript lib (es2018) predates unit formatting; every
    // supported runtime has it.
    const options = {
        style: 'unit',
        unit,
        unitDisplay: 'long',
    } as unknown as Intl.NumberFormatOptions;
    try {
        return new Intl.NumberFormat(locale, options).format(amount);
    } catch {
        return new Intl.NumberFormat('en', options).format(amount);
    }
}

export type SourceMetaPartKind = 'channels' | 'url' | 'updated';

export interface SourceMetaPart {
    kind: SourceMetaPartKind;
    text: string;
}

export type SourceMetaFields = SourceDisplayFields &
    Partial<Pick<PlaylistMeta, 'count' | 'importDate' | 'updateDate'>>;

/**
 * A card's grey line, in the old Aurora's order: « N chaînes · the address ·
 * updated », with empty parts left out. Only M3U playlists know their channel
 * count. The old card always dated its list (« · maj <date> »): before a
 * first refresh, the import is when the list was last fetched, so a list just
 * added reads « mis à jour » with its import date.
 */
export function sourceMetaParts(
    playlist: SourceMetaFields,
    context: SourceFormatContext
): SourceMetaPart[] {
    const { translate, locale, now } = context;
    const parts: SourceMetaPart[] = [];
    const isM3u = resolvePlaylistSourceKind(playlist) === 'm3u';
    if (isM3u && (playlist.count ?? 0) > 0) {
        const count = new Intl.NumberFormat(locale).format(playlist.count ?? 0);
        parts.push({
            kind: 'channels',
            text: translate(
                playlist.count === 1
                    ? 'WORKSPACE.SOURCES.ROW.CHANNELS_ONE'
                    : 'HOME.PLAYLISTS.CHANNELS_COUNT',
                { count }
            ),
        });
    }
    const url = sourceDisplayUrl(playlist);
    if (url) {
        parts.push({ kind: 'url', text: url });
    }
    const updated = formatSourceDate(
        playlist.updateDate || playlist.importDate,
        locale,
        now,
        true
    );
    if (updated) {
        parts.push({
            kind: 'updated',
            text: translate('WORKSPACE.SOURCES.ROW.UPDATED', { date: updated }),
        });
    }
    return parts;
}

export interface SourceStatusTag {
    label: string;
    tone: 'danger' | 'neutral';
}

/** The tag after the name. A source that answers has none. */
export function sourceStatusTag(
    status: SourceStatus | null,
    context: SourceFormatContext
): SourceStatusTag | null {
    const { translate, locale, now } = context;
    switch (status?.reachability) {
        case 'bad': {
            const duration =
                status.failingSince !== undefined
                    ? formatSourceDuration(status.failingSince, locale, now)
                    : null;
            return {
                tone: 'danger',
                label: duration
                    ? translate('WORKSPACE.SOURCES.ROW.UNREACHABLE_FOR', {
                          duration,
                      })
                    : translate('WORKSPACE.SOURCES.ROW.UNREACHABLE'),
            };
        }
        case 'expired':
            return {
                tone: 'danger',
                label: translate('WORKSPACE.SOURCES.ROW.EXPIRED'),
            };
        case 'unknown':
            return {
                tone: 'neutral',
                label: translate('SOURCE_HEALTH.REASON.unknown'),
            };
        default:
            return null;
    }
}
