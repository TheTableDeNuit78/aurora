/**
 * T3 step 3: what the activity mirror's parts share — the PC rows, the
 * server states, the agreed memory and the time and position helpers
 * (`hosted-server-activity-mirror.ts` runs them).
 */
export type FavoriteKind = 'live' | 'movie' | 'series';

export interface PcFavoriteRow {
    favorite_id: number;
    xtream_id: number;
    type: FavoriteKind;
    title?: string | null;
    tmdb_id?: number | null;
    release_year?: number | null;
}

export interface PcRecentRow {
    /** The PC catalog's id of the title. */
    id: number;
    xtream_id: number;
    type: FavoriteKind;
    title?: string | null;
    /** SQLite `CURRENT_TIMESTAMP`: `YYYY-MM-DD HH:MM:SS`, UTC. */
    viewed_at: string;
}

export interface PcPositionRow {
    contentXtreamId: number;
    contentType: 'vod' | 'episode';
    seriesXtreamId?: number | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    positionSeconds: number;
    durationSeconds?: number | null;
    /** 5-TEL-FILM-SON-RETENU: the sound the relay read in the film. */
    audioCodec?: string | null;
    updatedAt?: string | null;
}

/** The PC's own database, through its worker. */
export interface PcActivityDb {
    favorites(pcId: string): Promise<PcFavoriteRow[]>;
    recents(pcId: string): Promise<PcRecentRow[]>;
    positions(pcId: string): Promise<PcPositionRow[]>;
    /** The PC catalog's id of a title, or null while the PC lacks it. */
    contentId(
        pcId: string,
        xtreamId: number,
        kind: FavoriteKind
    ): Promise<number | null>;
    addFavorite(pcId: string, contentId: number): Promise<boolean>;
    removeFavorite(pcId: string, favoriteId: number): Promise<void>;
    addRecent(pcId: string, contentId: number, viewedAt: string): Promise<void>;
    removeRecent(pcId: string, contentId: number): Promise<void>;
    savePosition(pcId: string, row: PcPositionRow): Promise<void>;
    clearPosition(
        pcId: string,
        xtreamId: number,
        type: 'vod' | 'episode'
    ): Promise<void>;
}

export interface Agreed<T> {
    incarnation: string;
    items: Record<string, T>;
}

/** What both sides last agreed on, for one PC account. */
export interface AccountAgreed {
    /** r: the server's revision; m: a favourite. */
    favorites?: Agreed<{ r: number; m: boolean }>;
    /** r: the item's revision; v: shown; ms: when it was viewed (PC precision). */
    history?: Agreed<{ r: number; v: boolean; ms: number | null }>;
    /** r: the server's revision; fp: the PC's position (see `positionPrint`). */
    activity?: Agreed<{ r: number; fp: string | null }>;
}

/** PC account id → what was agreed for it. */
export type ActivityMirrorState = Record<string, AccountAgreed>;

export interface ActivityMirrorDeps {
    apiUrl: string;
    code: string;
    instanceId: string;
    deviceId: string;
    /** The PC's Xtream accounts on the server: PC id and the server's id. */
    accounts(): Promise<{ pcId: string; remoteId: string }[]>;
    db: PcActivityDb;
    state(): ActivityMirrorState;
    keepState(state: ActivityMirrorState): void;
    fetch?: typeof fetch;
}

export interface ActivityMirrorResult {
    /** The kinds the PC's database took from the server. */
    toPc: { favorites: number; history: number; positions: number };
    toServer: { favorites: number; history: number; positions: number };
    /** One line per account that failed (the others still went through). */
    errors: string[];
}

export interface ServerEntry<S> {
    address: { content: Record<string, string> };
    state: S;
}

export interface FavoriteServerState {
    revision: number;
    member: boolean;
}

export interface ActivityServerState {
    revision: number;
    resume: { positionSeconds: number; durationSeconds?: number } | null;
    watched: boolean;
    updatedAt?: string;
    positionMetadata?: {
        contentXtreamId?: number;
        seriesXtreamId?: number;
        seasonNumber?: number;
        episodeNumber?: number;
        audioCodec?: string;
    };
}

export interface HistoryServerItem {
    reference: { provider: string; kind: string; id: string };
    revision: number;
    removed: boolean;
    viewedAt: number;
}

export interface HistoryServerState {
    revision: number;
    cleared: number;
    items: HistoryServerItem[];
}

export const KINDS = new Set<string>(['live', 'movie', 'series']);

/** `YYYY-MM-DD HH:MM:SS` (UTC, SQLite) or ISO → ms; NaN when unreadable. */
export function sqliteTime(value: string | null | undefined): number {
    if (!value) return NaN;
    return Date.parse(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
            ? `${value.replace(' ', 'T')}Z`
            : value
    );
}

/** ms → `YYYY-MM-DD HH:MM:SS`, UTC: how the PC's database keeps a time. */
export function sqliteStamp(ms: number): string {
    return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/** The portal's rule: a title is watched at 90 % (rounded). */
export function watchedAt(
    position: number,
    duration: number | null | undefined
) {
    return (
        !!duration &&
        duration > 0 &&
        Math.round((position / duration) * 100) >= 90
    );
}

/** The PC's position as compared between passes: watched, or pos/duration. */
export function positionPrint(row: PcPositionRow | undefined): string | null {
    if (!row) return null;
    return watchedAt(row.positionSeconds, row.durationSeconds)
        ? 'w'
        : `${Math.max(0, Math.floor(row.positionSeconds))}/${Math.max(
              0,
              Math.floor(row.durationSeconds ?? 0)
          )}`;
}

export function positionKey(row: {
    contentType: string;
    contentXtreamId: number | string;
    seriesXtreamId?: number | string | null;
}): string {
    return row.contentType === 'episode'
        ? `episode:${row.seriesXtreamId}:${row.contentXtreamId}`
        : `vod:${row.contentXtreamId}`;
}

/** The server's state written as the PC keeps it; null: no position. */
export function positionFromServer(
    key: string,
    state: ActivityServerState,
    current: PcPositionRow | undefined
): PcPositionRow | null {
    const [kind, first, second] = key.split(':');
    const meta = state.positionMetadata ?? {};
    const base: PcPositionRow = {
        contentXtreamId: Number(kind === 'episode' ? second : first),
        contentType: kind === 'episode' ? 'episode' : 'vod',
        ...(kind === 'episode' ? { seriesXtreamId: Number(first) } : {}),
        ...(meta.seasonNumber != null
            ? { seasonNumber: meta.seasonNumber }
            : current?.seasonNumber != null
              ? { seasonNumber: current.seasonNumber }
              : {}),
        ...(meta.episodeNumber != null
            ? { episodeNumber: meta.episodeNumber }
            : current?.episodeNumber != null
              ? { episodeNumber: current.episodeNumber }
              : {}),
        ...(meta.audioCodec ? { audioCodec: meta.audioCodec } : {}),
        positionSeconds: 0,
    };
    const resume = state.resume;
    if (state.watched) {
        if (resume && watchedAt(resume.positionSeconds, resume.durationSeconds))
            return {
                ...base,
                positionSeconds: resume.positionSeconds,
                durationSeconds: resume.durationSeconds,
            };
        // A watched row is "position === duration" on the PC
        // (`buildWatchedVodPosition`), 1 s when no runtime is known.
        const duration =
            resume?.durationSeconds ||
            (current?.durationSeconds && current.durationSeconds > 0
                ? current.durationSeconds
                : 1);
        return {
            ...base,
            positionSeconds: duration,
            durationSeconds: duration,
        };
    }
    if (!resume) return null;
    return {
        ...base,
        positionSeconds: resume.positionSeconds,
        ...(resume.durationSeconds
            ? { durationSeconds: resume.durationSeconds }
            : {}),
    };
}

/** One account in one pass: what each kind's mirror needs. */
export interface MirrorRun {
    call: <T>(path: string, body?: unknown) => Promise<T>;
    listAll: <S>(path: string) => Promise<ServerEntry<S>[]>;
    operation: () => { operationId: string; deviceId: string };
    result: ActivityMirrorResult;
    db: PcActivityDb;
    instanceId: string;
    pcId: string;
    remoteId: string;
    /** `remoteId`, as a path segment. */
    source: string;
    /** Mutated in place: the pass keeps it after each kind. */
    agreed: AccountAgreed;
}
