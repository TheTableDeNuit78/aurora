import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    verifySourceInstance,
} from '@iptvnator/services/source-sync/authorization';
import {
    HttpErrorResponse,
    type HttpEvent,
    type HttpInterceptorFn,
} from '@angular/common/http';
import {
    catchError,
    exhaustMap,
    first,
    from,
    Observable,
    switchMap,
    throwError,
    timer,
} from 'rxjs';
import { isGatewayOutage } from '@iptvnator/services';
import {
    invalidateSourceVerification,
    sourceConnection,
    sourceVerificationEpoch,
} from '@iptvnator/services/source-sync/connection';

let pending: { epoch: number; promise: Promise<void> } | undefined;

/**
 * The instance checks the PC did not answer at all — no connection, or none
 * within the check's 5 s —, as `fetch` threw them: told apart from a check
 * the PC answered (refused, or another instance).
 */
const unanswered = new WeakSet<object>();

/** The same mark `PwaService.backendFetch` puts (request-failure-toast.ts). */
const PC_NO_ANSWER = Symbol.for('aurora.pcNoAnswer');

export { invalidateSourceVerification } from '@iptvnator/services/source-sync/connection';
export function sourceProxyHeaders(url: string): Record<string, string> {
    assertSourceRequestAllowed(url);
    return sourceAuthorization(url);
}

/** An outage revokes the identity proof for both provider transports. */
export async function ensureSourceProxy(url: string): Promise<void> {
    try {
        assertSourceRequestAllowed(url);
        return;
    } catch {
        const connection = sourceConnection();
        const epoch = sourceVerificationEpoch();
        if (!pending || pending.epoch !== epoch) {
            const promise = (async () => {
                const response = await fetch(
                    `${connection!.apiUrl}/v1/instance`,
                    {
                        redirect: 'error',
                        cache: 'no-store',
                        signal: AbortSignal.timeout(5000),
                    }
                ).catch((error: unknown) => {
                    if (error instanceof Object) {
                        unanswered.add(error);
                        // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: a request by
                        // `fetch` (Stalker's) fails here as it is, not as
                        // Angular's status 0 below: its toast reads the mark.
                        (error as Record<symbol, unknown>)[PC_NO_ANSWER] = true;
                    }
                    throw error;
                });
                if (!response.ok) throw new Error('SOURCE_SYNC.OFFLINE');
                verifySourceInstance(await response.json(), connection, epoch);
            })();
            pending = { epoch, promise };
            void promise
                .finally(() => {
                    if (pending?.promise === promise) pending = undefined;
                })
                .catch(() => undefined);
        }
        await pending.promise;
        assertSourceRequestAllowed(url);
    }
}

/** A request to the PC still unanswered this long asks whether it answers. */
export const PC_FIRST_LOOK_MS = 2000;
/** Then again while it waits: a PC can go during a long download. */
export const PC_NEXT_LOOK_MS = 10_000;

let look: Promise<boolean> | undefined;

/**
 * Whether the PC answers at all — any status, within 5 s, as the check
 * above —, one look shared by every request waiting at that moment.
 */
function pcAnswers(): Promise<boolean> {
    const connection = sourceConnection();
    if (!connection) return Promise.resolve(true);
    look ??= fetch(`${connection.apiUrl}/v1/instance`, {
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
    })
        .then(
            () => true,
            () => false
        )
        .finally(() => {
            look = undefined;
        });
    return look;
}

/**
 * 3R-TEL-BANDEAU-PC-QUITTE-FICHE-OUVERTE-F5 (Hugo, 10 Dec 2026 at 19:31: no
 * « Ton PC ne répond pas » at the bottom, the sheet's summary loading with
 * no end): Aurora quit, the PC's
 * firewall drops the phone's packets without refusing them (its rules
 * follow aurora.exe), so a request already verified waited for the phone's
 * own connect timeout — minutes. Requests keep no overall timeout (a
 * healthy PC may send a catalog for more than 30 s:
 * `pwa-xtream-long-download.spec.ts`); one still unanswered after 2 s asks
 * whether the PC answers at all, then every 10 s while it waits. No answer:
 * it fails as Angular's request without an answer (status 0) — the phone
 * says « Ton PC ne répond pas » — and its own wait is cancelled.
 */
function failIfPcSilent(
    response: Observable<HttpEvent<unknown>>,
    url: string
): Observable<HttpEvent<unknown>> {
    return new Observable<HttpEvent<unknown>>((subscriber) => {
        const answer = response.subscribe({
            next: (event) => subscriber.next(event),
            error: (error: unknown) => subscriber.error(error),
            complete: () => subscriber.complete(),
        });
        if (subscriber.closed) return answer;
        const watch = timer(PC_FIRST_LOOK_MS, PC_NEXT_LOOK_MS)
            .pipe(
                exhaustMap(() => pcAnswers()),
                first((answers) => !answers)
            )
            .subscribe(() =>
                subscriber.error(
                    new HttpErrorResponse({
                        error: new Error('The PC did not answer'),
                        status: 0,
                        url,
                    })
                )
            );
        return () => {
            watch.unsubscribe();
            answer.unsubscribe();
        };
    });
}

export const interceptSourceProxy: HttpInterceptorFn = (request, next) =>
    from(ensureSourceProxy(request.url)).pipe(
        switchMap(() => {
            assertSourceRequestAllowed(request.url);
            return failIfPcSilent(
                next(
                    request.clone({
                        setHeaders: sourceAuthorization(request.url),
                    })
                ),
                request.url
            );
        }),
        catchError((error: unknown) => {
            if (
                error instanceof HttpErrorResponse &&
                (error.status === 0 ||
                    isGatewayOutage(
                        error.status,
                        error.headers.get('content-type')
                    ))
            )
                invalidateSourceVerification();
            return throwError(() => error);
        }),
        // 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 Dec 2026 at 15:45: « Je
        // n'ai pas vu le bandeau en bas de mon écran »): once the PC had gone,
        // the film's 2nd request failed here, at its check, with `fetch`'s
        // « Failed to fetch » and no status — the phone's toast read 500 and
        // said « Échec de la requête Xtream : Failed to fetch », in place of
        // the 1st one's « Ton PC ne répond pas ». It now fails as the request
        // itself would have without an answer: Angular's status 0.
        catchError((error: unknown) =>
            throwError(() =>
                unanswered.has(error as object)
                    ? new HttpErrorResponse({
                          error,
                          status: 0,
                          url: request.url,
                      })
                    : error
            )
        )
    );
