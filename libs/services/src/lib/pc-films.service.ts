import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import {
    AURORA_PC_FILMS_PATH,
    parseAuroraPcFilms,
    type AuroraPcFilm,
    type LocalFilmCopy,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, timeout } from 'rxjs';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import {
    isSourceBackendRequest,
    sourceConnection,
} from './source-sync/source-connection';

/** The PC looks at each file on its disk: past this, as if it had none. */
const PC_FILMS_TIMEOUT_MS = 10_000;

/**
 * Idea 137: on the phone, the films and episodes downloaded on its PC, played
 * from there — the account keeps its place at the provider. Empty on the PC,
 * which has its own downloads, and on a page no PC serves.
 */
@Injectable({ providedIn: 'root' })
export class PcFilmsService {
    private readonly http = inject(HttpClient, { optional: true });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly list = signal<readonly AuroraPcFilm[]>([]);
    private asking: Promise<void> | null = null;

    /** The one finished last first. */
    readonly films = this.list.asReadonly();

    /** Asked again by each screen that shows them; never throws. */
    refresh(): Promise<void> {
        this.asking ??= this.read().finally(() => (this.asking = null));
        return this.asking;
    }

    find(
        contentType: AuroraPcFilm['contentType'],
        xtreamId: number,
        playlistId: string | undefined
    ): AuroraPcFilm | undefined {
        return this.list().find(
            (film) =>
                film.xtreamId === xtreamId &&
                film.contentType === contentType &&
                film.playlistId === playlistId
        );
    }

    /** `null`: deleted since, or the PC is gone — the provider's plays. */
    async open(film: AuroraPcFilm): Promise<LocalFilmCopy | null> {
        const url = this.url();
        if (!url || !this.http) return null;
        try {
            const { path } = await firstValueFrom(
                this.http
                    .post<{ path: string }>(`${url}/${film.id}`, null)
                    .pipe(timeout(PC_FILMS_TIMEOUT_MS))
            );
            return {
                // No path of the PC's disk: the phone could do nothing of it.
                localFile: `pc:${film.id}`,
                streamUrl: url.replace(AURORA_PC_FILMS_PATH, path),
            };
        } catch {
            return null;
        }
    }

    private async read(): Promise<void> {
        const url = this.url();
        if (!url || !this.http) return;
        try {
            this.list.set(
                parseAuroraPcFilms(
                    await firstValueFrom(
                        this.http
                            .get<unknown>(url)
                            .pipe(timeout(PC_FILMS_TIMEOUT_MS))
                    )
                )
            );
        } catch {
            // The PC is asleep or gone: nothing of it can be watched.
            this.list.set([]);
        }
    }

    /** `null` on the PC, and on a page no PC serves. */
    private url(): string | null {
        if (this.runtime.supportsDownloads) return null;
        const server = sourceConnection();
        const url = server && `${server.apiUrl}${AURORA_PC_FILMS_PATH}`;
        return url && isSourceBackendRequest(url) ? url : null;
    }
}
