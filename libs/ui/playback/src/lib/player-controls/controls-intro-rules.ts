import { sessionKeyParts } from './controls-title-memory';
import type { PlayerTimelineSegment } from './player-controls.model';

/** An opening, in seconds from the start of the episode. */
export interface PlayerIntro {
    readonly start: number;
    /** Where « Passer le générique » takes the viewer. */
    readonly end: number;
}

/** Shorter is a click gone astray; longer is no opening one skips. */
export const INTRO_MIN_SECONDS = 5;
export const INTRO_MAX_SECONDS = 5 * 60;
/** « Revoir le générique » stays this long after an automatic skip. */
export const INTRO_REWATCH_SECONDS = 8;
/** A second before its end, skipping gains nothing: the button leaves. */
const INTRO_TAIL_SECONDS = 1;
/** Seasons kept on this device; the oldest marked is forgotten first. */
export const INTRO_MEMORY_LIMIT = 400;
export const INTRO_MEMORY_STORAGE_KEY = 'aurora:player:intro-marks';

export type IntroError =
    'unreadable' | 'endBeforeStart' | 'tooShort' | 'tooLong';

/** What is wrong with an opening the viewer marks; null when it holds. */
export function introError(start: number, end: number): IntroError | null {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) {
        return 'unreadable';
    }
    if (end <= start) {
        return 'endBeforeStart';
    }
    if (end - start < INTRO_MIN_SECONDS) {
        return 'tooShort';
    }
    return end - start > INTRO_MAX_SECONDS ? 'tooLong' : null;
}

/** The button shows during the opening, and leaves a second before its end. */
export function inIntro(intro: PlayerIntro | null, seconds: number): boolean {
    return (
        intro !== null &&
        seconds >= intro.start &&
        seconds < intro.end - INTRO_TAIL_SECONDS
    );
}

/** Chapter titles of an opening, as files name them. */
const OPENING_CHAPTER_TITLE =
    /\bintro\b|\bopening\b|générique|genérico|vorspann|sigla|заставка/i;
/** Anime chapter lists mark the opening theme as `OP` / `OP1`. */
const OPENING_THEME_TITLE = /^\s*OP\d*\s*$/;
/** Only the episode's first third: a closing « Générique » never counts. */
const OPENING_CHAPTER_MAX_RATIO = 1 / 3;

/**
 * The opening the file's chapters name — IPTVnator reads them only for the
 * closing credits (`creditsStartSeconds`). The first matching chapter that
 * starts in the episode's first third, if it lasts like an opening.
 */
export function introFromChapters(
    segments: readonly PlayerTimelineSegment[] | null,
    durationSeconds: number | null
): PlayerIntro | null {
    if (!segments?.length || !durationSeconds) {
        return null;
    }
    const latest = durationSeconds * OPENING_CHAPTER_MAX_RATIO;
    const chapter = segments.find(
        (segment) =>
            !!segment.title &&
            (OPENING_CHAPTER_TITLE.test(segment.title) ||
                OPENING_THEME_TITLE.test(segment.title)) &&
            segment.startSeconds < latest
    );
    if (!chapter) {
        return null;
    }
    const intro = { start: chapter.startSeconds, end: chapter.endSeconds };
    return introError(intro.start, intro.end) === null ? intro : null;
}

/**
 * Where a season's opening lives — its source, series and season, each
 * prefixed with its length like the session key —; null outside an episode
 * whose series and season are known.
 */
export function introSeasonKey(sessionKey: string | null): string | null {
    const parts = sessionKey ? sessionKeyParts(sessionKey) : null;
    if (parts?.[0] !== 'episode' || !parts[3] || !parts[4]) {
        return null;
    }
    return [parts[1], parts[3], parts[4]]
        .map((part) => `${part.length}:${part}`)
        .join('|');
}

export interface IntroMemoryStore {
    read(seasonKey: string): PlayerIntro | null;
    write(seasonKey: string, intro: PlayerIntro): void;
    forget(seasonKey: string): void;
}

/** Stored as `[start, end, when]`: the oldest go past the limit. */
type StoredIntro = readonly [number, number, number];

/** `localStorage`, bounded to the {@link INTRO_MEMORY_LIMIT} newest seasons. */
export function localIntroMemoryStore(
    storage: () => Storage | null = () =>
        typeof localStorage === 'undefined' ? null : localStorage,
    now: () => number = Date.now
): IntroMemoryStore {
    const readAll = (): Record<string, StoredIntro> => {
        try {
            const raw = storage()?.getItem(INTRO_MEMORY_STORAGE_KEY);
            const parsed: unknown = raw ? JSON.parse(raw) : {};
            return parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
                ? (parsed as Record<string, StoredIntro>)
                : {};
        } catch {
            return {};
        }
    };
    const writeAll = (all: Record<string, StoredIntro>): void => {
        const keys = Object.keys(all);
        if (keys.length > INTRO_MEMORY_LIMIT) {
            keys.sort((a, b) => (all[b][2] ?? 0) - (all[a][2] ?? 0))
                .slice(INTRO_MEMORY_LIMIT)
                .forEach((old) => delete all[old]);
        }
        try {
            storage()?.setItem(INTRO_MEMORY_STORAGE_KEY, JSON.stringify(all));
        } catch {
            // Storage full or refused: the mark lasts this playback.
        }
    };
    return {
        read: (key) => {
            const stored = readAll()[key];
            if (!Array.isArray(stored)) {
                return null;
            }
            const [start, end] = stored;
            return introError(start, end) === null ? { start, end } : null;
        },
        write: (key, intro) => {
            const all = readAll();
            all[key] = [intro.start, intro.end, now()];
            writeAll(all);
        },
        forget: (key) => {
            const all = readAll();
            delete all[key];
            writeAll(all);
        },
    };
}
