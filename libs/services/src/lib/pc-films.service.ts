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
import { onSourceVerified } from './source-sync/source-authorization';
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
    /** The same films read again: nothing that shows them is drawn again. */
    private readonly list = signal<readonly AuroraPcFilm[]>([], {
        equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    });
    private asking: Promise<boolean> | null = null;

    /** The one finished last first. */
    readonly films = this.list.asReadonly();

    /** Told each time this page has checked its PC's server. */
    readonly onChecked = onSourceVerified;

    /** Whether this page's films are its PC's. */
    available(): boolean {
        return this.url() !== null;
    }

    /**
     * Asked again by each screen that shows them; false when the PC did not
     * answer. Never throws.
     */
    refresh(): Promise<boolean> {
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

    private async read(): Promise<boolean> {
        const url = this.url();
        if (!url || !this.http) return false;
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
            return true;
        } catch {
            // The PC is asleep or gone: nothing of it can be watched.
            this.list.set([]);
            return false;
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
