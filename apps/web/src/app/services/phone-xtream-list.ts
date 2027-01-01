import { HttpErrorResponse, HttpParams } from '@angular/common/http';
import { XtreamCodeActions } from '@iptvnator/shared/interfaces';
import {
    type ListBody,
    ListCutError,
    NotAListError,
    readListRows,
} from '@iptvnator/shared/interfaces/phone-list-reader';
import { Observable } from 'rxjs';

/** A whole catalogue each: 56 MB for his films. */
const WHOLE_LISTS: ReadonlySet<string> = new Set([
    XtreamCodeActions.GetLiveStreams,
    XtreamCodeActions.GetVodStreams,
    XtreamCodeActions.GetSeries,
]);

/** Rows read in a row before the screen may move again. */
const SLICE_MS = 8;

type SendToBackend = (url: string, init: RequestInit) => Promise<Response>;

export const isWholeList = (action: string | undefined): boolean =>
    WHOLE_LISTS.has(action ?? '');

/**
 * One of the provider's three lists, in the phone's app (4.13): read as it
 * comes, never held whole as one text, then parsed in one go with the screen
 * still. The same answer, and the same failures, as Angular's own request;
 * unsubscribing stops the request.
 */
export function listAsItComes(
    url: string,
    params: Record<string, string>,
    send: SendToBackend
): Observable<unknown> {
    const address = `${url}?${new HttpParams({ fromObject: params })}`;
    return new Observable((caller) => {
        const left = new AbortController();
        ask(address, send, left.signal).then(
            (answer) => {
                caller.next(answer);
                caller.complete();
            },
            (error: unknown) => caller.error(error)
        );
        return () => left.abort();
    });
}

async function ask(
    url: string,
    send: SendToBackend,
    signal: AbortSignal
): Promise<unknown> {
    try {
        const response = await send(url, { signal });
        const { ok, status, statusText } = response;
        if (ok) return await takeAnswer(response.body as ListBody);
        const error = readable(await response.text());
        throw new HttpErrorResponse({ error, status, statusText, url });
    } catch (error) {
        // No answer, or one that stopped midway: what Angular says of it.
        if (error instanceof TypeError || error instanceof ListCutError)
            throw new HttpErrorResponse({ error, status: 0, url });
        if (error instanceof SyntaxError)
            throw new HttpErrorResponse({ error, status: 200, url });
        throw error;
    }
}

/** The error's body as Angular gives it: its JSON, or the text as it is. */
function readable(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

/** The list's rows; or what the app's server says when it is not a list. */
async function takeAnswer(body: ListBody): Promise<unknown> {
    const reader = body.getReader();
    const rows: unknown[] = [];
    /** What came before the first row: a refusal is read whole from there. */
    let before: Uint8Array[] | null = [];
    let sliceStart = performance.now();

    const read = async () => {
        const asked = performance.now();
        const piece = await reader.read();
        // Waiting for the network left the screen free as well.
        if (performance.now() - asked > 1) sliceStart = performance.now();
        if (piece.value) before?.push(piece.value);
        return piece;
    };
    const watched: ListBody = {
        getReader: () => ({ read, cancel: () => Promise.resolve() }),
    };

    try {
        for await (const some of readListRows(watched)) {
            before = null;
            for (const row of some) rows.push(row);
            if (performance.now() - sliceStart < SLICE_MS) continue;
            await letTheScreenMove();
            sliceStart = performance.now();
        }
        return { payload: rows };
    } catch (error) {
        if (!(error instanceof NotAListError) || !before) throw error;
        while (!(await read()).done);
        return JSON.parse(textOf(before));
    } finally {
        // Its own failure, or the request stopped, is already the one told.
        await reader.cancel().catch(() => undefined);
    }
}

function textOf(pieces: readonly Uint8Array[]): string {
    const decoder = new TextDecoder();
    const texts = pieces.map((piece) =>
        decoder.decode(piece, { stream: true })
    );
    return texts.join('') + decoder.decode();
}

/** Hidden, nothing moves, and Android holds back the timers of the page. */
function letTheScreenMove(): Promise<void> | void {
    if (globalThis.document?.hidden) return;
    return new Promise((resolve) => setTimeout(resolve, 0));
}
