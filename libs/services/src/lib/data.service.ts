export interface PlaylistImportRecovery {
    messageKey: string;
    actionKey: string;
    run: () => void;
}

/** A list address checked while typed: its first bytes only. */
export interface PlaylistUrlProbe {
    ms: number;
    status: number;
    isM3u: boolean;
}

/** Why an Xtream request failed, as its ERROR result carries it. */
export interface XtreamRequestFailure {
    readonly message: string;
    readonly status?: number;
    readonly code?: string;
}

export abstract class DataService {
    /** The caller presents explicit recovery inside its own focus scope. */
    playlistImportRecovery(
        _error: unknown,
        _retry: () => void
    ): PlaylistImportRecovery | null {
        void _error;
        void _retry;
        return null;
    }
    /** Fetches a source snapshot without dispatching an import/navigation action. */
    fetchPlaylistDefinition(
        _url: string,
        _userAgent?: string
    ): Promise<import('@iptvnator/shared/interfaces').Playlist> {
        void _url;
        void _userAgent;
        return Promise.reject(new Error('Playlist fetching is unavailable'));
    }
    /**
     * Whether a list address answers and starts like a list, without
     * downloading it (3B-BIENVENUE-MAQUETTE). `null`: no such check here (the
     * list is checked when added). Rejects when the server does not answer.
     */
    probePlaylistUrl(
        _url: string,
        _userAgent?: string
    ): Promise<PlaylistUrlProbe | null> {
        void _url;
        void _userAgent;
        return Promise.resolve(null);
    }
    /**
     * Says the failure of an Xtream request sent quietly (`suppressErrorLog`)
     * as the request itself would have: nobody waited for it then, a sheet
     * does now (DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3).
     */
    sayXtreamFailure(_failure: XtreamRequestFailure): void | Promise<void> {
        void _failure;
    }
    abstract sendIpcEvent<T = unknown>(
        type: string,
        payload?: unknown,
        /** Renderer-local cancellation; never part of a serialized IPC payload. */
        signal?: AbortSignal
    ): T | Promise<T>;
    abstract removeAllListeners(type: string): void;
    abstract listenOn(
        command: string,
        callback: (...args: unknown[]) => void
    ): void;
    abstract getAppEnvironment(): string;
}
