import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
    AURORA_PC_LIBRARY_PATH,
    parseAuroraPcLibrary,
    type PcLibraryBridge,
    type PcLibraryContents,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, timeout, type Observable } from 'rxjs';
import { RuntimeCapabilitiesService } from '../runtime-capabilities.service';
import { onSourceVerified } from '../source-sync/source-authorization';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '../source-sync/source-connection';

/** Past this, the PC is asleep or gone (as `pc-films.service.ts`). */
const PC_TIMEOUT_MS = 10_000;
/** A disk of the PC is being read: how soon its list is asked again. */
const READING_AGAIN_MS = 3_000;

/**
 * « Mes fichiers » of the PC that serves this page, read from its phone (Hugo,
 * 25 Dec 2026 at 16:49), without the account's place at the provider. Each
 * question throws when the PC does not answer: `PcLibraryService` says it.
 */
@Injectable({ providedIn: 'root' })
export class PcLibraryPhone {
    private readonly http = inject(HttpClient, { optional: true });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private moreCame: (() => void) | null = null;
    private again: ReturnType<typeof setTimeout> | undefined;

    /** Told each time this page has checked its PC's server. */
    readonly onChecked = onSourceVerified;

    private readonly pc: PcLibraryBridge = {
        pcLibraryGet: () => this.read(),
        pcLibraryOpen: async (id) => {
            const opened = await this.ask((http) =>
                http.post<{ path?: string } | null>(this.url(id, 'open'), null)
            );
            return opened?.path ? this.address(opened.path) : null;
        },
        pcLibrarySavePlace: async (id, place) => {
            await this.ask((http) => http.post(this.url(id, 'place'), place));
        },
        // The PC calls no phone: asked again while its disk is being read.
        onPcLibraryChanged: (callback) => {
            this.moreCame = callback;
            return () => (this.moreCame = null);
        },
    };

    /**
     * `null` on the PC, and on a page no PC serves. What a phone cannot do
     * (add a folder, open Windows' player) is absent from it.
     */
    bridge(): PcLibraryBridge | null {
        if (this.runtime.supportsDownloads || !this.http) return null;
        return sourceConnection() &&
            isSourceBackendRequest(this.address(AURORA_PC_LIBRARY_PATH))
            ? this.pc
            : null;
    }

    private async read(): Promise<PcLibraryContents> {
        const contents = parseAuroraPcLibrary(
            await this.ask((http) =>
                http.get<unknown>(this.address(AURORA_PC_LIBRARY_PATH))
            )
        );
        clearTimeout(this.again);
        if (contents.reading)
            this.again = setTimeout(() => this.moreCame?.(), READING_AGAIN_MS);
        return {
            ...contents,
            files: contents.files.map((file) => ({
                ...file,
                posterUrl: file.posterUrl && this.address(file.posterUrl),
            })),
        };
    }

    private ask<T>(question: (http: HttpClient) => Observable<T>): Promise<T> {
        if (!this.http) throw new Error('No PC serves this page');
        return firstValueFrom(question(this.http).pipe(timeout(PC_TIMEOUT_MS)));
    }

    private url(id: string, what: 'open' | 'place'): string {
        return this.address(
            `${AURORA_PC_LIBRARY_PATH}/${encodeURIComponent(id)}/${what}`
        );
    }

    /** Of the PC's server, where the phone reaches it. */
    private address(path: string): string {
        return `${sourceConnection()?.apiUrl ?? ''}${path}`;
    }
}
