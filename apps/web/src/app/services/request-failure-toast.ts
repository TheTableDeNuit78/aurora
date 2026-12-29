import type { TranslateService } from '@ngx-translate/core';
import type { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import {
    internetWorks,
    isHostConnectivityFastFailMessage,
    lacksInternet,
    phoneApp,
} from '@iptvnator/shared/interfaces';
import {
    isHostUnreachableMessage,
    isProxyHostUnreachable,
    playlistFailureKey,
} from '@iptvnator/shared/interfaces/host-unreachable';
import { isProviderHttpErrorMessage } from '@iptvnator/shared/interfaces/provider-http-error';

/**
 * Whether a portal request failed because its portal let no connection in
 * (`HOST_UNREACHABLE_MESSAGE`, 3R-BANDEAU-XTREAM-TECHNIQUE-F4): read here,
 * with the first failure, rather than by a service created with the app —
 * from its own entry, which the startup path never reaches.
 */
export { isHostUnreachableMessage } from '@iptvnator/shared/interfaces/host-unreachable';

type Toasts = Pick<LazySnackBar, 'open'>;

/** A portal that did not answer in time: axios's, the system's, the PC's. */
const PORTAL_TIMEOUT =
    /\btimeout of \d+ms exceeded\b|\b(?:ETIMEDOUT|ECONNABORTED)\b/;

/**
 * 3R-BANDEAU-STALKER-DELAI-F4 (cédée à la 5, 10 Dec 2026 at 20:01): a portal
 * request that ran out of time — axios's own (`timeout of 15000ms exceeded`),
 * the system's (`connect ETIMEDOUT <address>`), or, on the phone, the PC's
 * proxy saying it (`Bad Gateway (ETIMEDOUT)`) — is said in its toast as a
 * provider that does not answer for now, in plain words, without the address
 * or English. Only the toast: the error keeps its text, which the Stalker
 * discovery (`isStalkerProbeTimeout`) and the sources' health
 * (`source-health.ts`) read as « timeout » — and `isProxyHostUnreachable`
 * still tells a slow portal from one that let no connection in.
 */
export function isPortalTimeout(failure: unknown): boolean {
    const text =
        typeof failure === 'string'
            ? failure
            : (failure as { message?: unknown } | null)?.message;
    return typeof text === 'string' && PORTAL_TIMEOUT.test(text);
}

/**
 * The mark of a request the PC serving the phone did not answer at all,
 * put where `fetch` rejected (`PwaService.backendFetch`, the source check of
 * `source-proxy.ts`). Shared by name, never by an import: the phone's
 * service loads with the app, this module with the first failure.
 */
const PC_NO_ANSWER = Symbol.for('aurora.pcNoAnswer');

/**
 * 3R-TEL-BANDEAU-STALKER-PC-MUET-F4 (the 4th window's plan, 10 Dec 2026):
 * the PC serving the phone did not answer `failure` at all — its `fetch`
 * rejected (marked), or Angular's request got no answer (status 0: the
 * address not registered yet, `POST /provider-targets`), as Xtream reads it
 * (`pwa-xtream-request.ts`). Before, a Stalker request said « Échec de la
 * requête Stalker : Failed to fetch (statut —) », or Angular's English with
 * the PC's address.
 */
export function isPcNoAnswer(failure: unknown): boolean {
    const error = failure as
        (Record<symbol, unknown> & { status?: unknown }) | null | undefined;
    return error?.[PC_NO_ANSWER] === true || error?.status === 0;
}

/**
 * A phone's portal request whose provider did not answer, as the PC that
 * serves the phone says it: its connectivity guard's skip, a portal that let
 * no connection in or whose name it could not resolve
 * (`isProxyHostUnreachable`), or one that ran out of time (`isPortalTimeout`)
 * — `failure` being the thrown error or the PC's own error body (its
 * `/xtream` route answers a provider's failure in HTTP 200).
 */
export function isProviderNotAnswering(failure: unknown): boolean {
    return (
        isHostConnectivityFastFailMessage(
            (failure as { message?: unknown } | null)?.message
        ) ||
        isProxyHostUnreachable(failure) ||
        isPortalTimeout(failure)
    );
}

/**
 * 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5 (the 5th window, 11 Dec 2026): a
 * phone's portal request whose provider answered with an error status, as the
 * PC's `/xtream` route says it (`xtreamProviderErrorBody`) — the desktop's
 * own words (`PROVIDER_HTTP_ERROR_MESSAGE`).
 */
export function isProviderAnswerError(failure: unknown): boolean {
    return isProviderHttpErrorMessage(
        (failure as { message?: unknown } | null)?.message
    );
}

/** A key of the app's own words, as the PC's check throws it. */
const SOURCE_SYNC_KEY = /^SOURCE_SYNC\.[A-Z_]+$/;

/**
 * 3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4 (cédée à la 5, 10 Dec 2026): the
 * check of the PC before a phone's request (`ensureSourceProxy`,
 * `source-proxy.ts`) fails with a translation key as its message — never
 * meant to be shown as is. The toast said « Échec de la requête Xtream :
 * SOURCE_SYNC.OFFLINE ». The key, or `null`.
 */
function sourceSyncKey(failure: unknown): string | null {
    const message = (failure as { message?: unknown } | null)?.message;
    return typeof message === 'string' && SOURCE_SYNC_KEY.test(message)
        ? message
        : null;
}

/**
 * The key of a phone's portal request that failed for a passing reason, in
 * plain words, without an address, code or English — or `null`, its detailed
 * sentence. In this order:
 * - 3R-TEL-BANDEAU-HORS-LIGNE-F5 (the 5th window, 10 Dec 2026): the device
 *   says it has no network at all (`navigator.onLine` false is sure; true
 *   proves nothing). The toast said « Ton PC ne répond pas » next to the
 *   sheet's « Pas de connexion Internet » (`detail-failure-cause.ts`): two
 *   reasons for one outage. It says the connection, as the sheet;
 * - the PC that did not answer — or answered its check, but not as Aurora
 *   (`SOURCE_SYNC.OFFLINE`: `/v1/instance`, public, refused or not its own;
 *   3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4): for whoever holds the phone, the
 *   same outage, the same advice (Aurora open on a PC that is on), and the
 *   sheet says the same (`detailFailureCause`);
 * - a portal that let no connection in or ran out of time — in the phone
 *   app, which has no PC (4.37), any answer that never came. Where Android
 *   proved the Internet works, the provider alone is to blame.
 */
function passingFailureKey(failure: unknown): string | null {
    if (lacksInternet()) return 'PORTALS.REQUEST_ERRORS.OFFLINE';
    const noAnswer =
        isPcNoAnswer(failure) ||
        sourceSyncKey(failure) === 'SOURCE_SYNC.OFFLINE';
    if (noAnswer && !phoneApp()) return 'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE';
    if (!noAnswer && !isProviderNotAnswering(failure)) return null;
    return internetWorks()
        ? 'PORTALS.REQUEST_ERRORS.PROVIDER_ONLY'
        : 'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE';
}

type ShownToast = NonNullable<Awaited<ReturnType<Toasts['open']>>>;

/** The toast of a passing failure on screen, per snack-bar. */
const passingBySnackBar = new WeakMap<Toasts, ShownToast>();

function keepPassing(snackBar: Toasts, toast: ShownToast): void {
    passingBySnackBar.set(snackBar, toast);
    toast.afterDismissed().subscribe(() => {
        if (passingBySnackBar.get(snackBar) === toast)
            passingBySnackBar.delete(snackBar);
    });
}

/**
 * 3R-TEL-BANDEAU-RESTE-APRES-RETOUR-F5 (the 5th window, 11 Dec 2026, seen on
 * the captures of 3R-FICHE-HORS-LIGNE-F5): an answer came back, so the toast
 * that said no network, the PC or the provider silent is no longer true — it
 * goes at once, rather than up to 5 s next to the sheet that came back. A
 * detailed failure's toast stays: an answer elsewhere does not undo it.
 */
export function dismissPassingFailureToast(snackBar: Toasts): void {
    passingBySnackBar.get(snackBar)?.dismiss();
}

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14; his go
 * at 14:55): a list by address (M3U) that could not be fetched, in its toast,
 * in plain words, the same on the PC and the phone (`playlistFailureKey`,
 * which the add dialog and the welcome read too); anything else → `detailed`,
 * its sentence alone.
 */
export function playlistFailureSentence(
    translate: Pick<TranslateService, 'instant'>,
    failure: unknown,
    detailed: () => string
): string {
    const key = playlistFailureKey(failure);
    return key ? translate.instant(key) : detailed();
}

/**
 * 3R-TEL-BANDEAU-STALKER-F4 (the 4th window, 10 Dec 2026): a phone's portal
 * request failed — its toast, once while the same sentence shows. A portal
 * that let no connection in, as the PC's proxy says it (its connectivity
 * guard's skip, or `isProxyHostUnreachable`), is said in plain words, without
 * an address, code or English: the sentence the desktop says
 * (`ElectronService.openRequestFailureToast`). Any other failure keeps its
 * `detailed` sentence. Here, not in the phone's service: that one loads with
 * the app, on the desktop too (the initial-bytes ratchet); and the PC that
 * answered with its refusal also serves this module. The PC that did not
 * answer at all says so first (`isPcNoAnswer`), as for Xtream — after the
 * device without any network (`passingFailureKey`). Such a passing toast goes
 * with the next answer (`dismissPassingFailureToast`). Another key of the
 * PC's check (`SOURCE_SYNC.INSTANCE_CHANGED`…) says its own sentence, never
 * the key itself (`sourceSyncKey`). A provider that answered with an error
 * says the desktop's sentence (`isProviderAnswerError`), which stays: an
 * answer to another request does not undo it.
 */
export function openPortalFailureToast(
    snackBar: Toasts,
    translate: Pick<TranslateService, 'instant'>,
    failure: unknown,
    detailed: () => string
): void {
    const passing = passingFailureKey(failure);
    openFailureToast(
        snackBar,
        translate,
        passing ??
            sourceSyncKey(failure) ??
            (isProviderAnswerError(failure)
                ? 'PORTALS.REQUEST_ERRORS.PROVIDER_ERROR'
                : null),
        passing !== null,
        detailed
    );
}

/**
 * The key of a desktop portal request that failed for a passing reason, or
 * `null` (its detailed sentence); `cause` is the message the main process
 * gave. In this order:
 * - 3R-PC-BANDEAU-HORS-LIGNE-F5 (the 5th window, 11 Dec 2026): the PC says it
 *   has no network at all (`navigator.onLine` false is sure; true proves
 *   nothing). The toast said its provider, or the detailed sentence, next to
 *   the sheet's « Pas de connexion Internet » (`detail-failure-cause.ts`) —
 *   the phone says the connection (`passingFailureKey`), the PC now too;
 * - the provider that did not answer: a request the main process's
 *   connectivity guard skipped, a portal that let no connection in, one that
 *   ran out of time.
 */
function desktopPassingFailureKey(cause: unknown): string | null {
    if (globalThis.navigator?.onLine === false)
        return 'PORTALS.REQUEST_ERRORS.OFFLINE';
    return isHostConnectivityFastFailMessage(cause) ||
        isHostUnreachableMessage(cause) ||
        isPortalTimeout(cause)
        ? 'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE'
        : null;
}

/**
 * 3R-PC-BANDEAU-HORS-LIGNE-F5: a desktop portal request's failure toast
 * (`ElectronService.openRequestFailureToast`), once while the same sentence
 * shows; a passing one goes with the next answer
 * (`dismissPassingFailureToast`), as on the phone — it stayed up to 5 s next
 * to the sheet that came back. Here, not in the service, which loads with the
 * app (the initial-bytes ratchet).
 *
 * 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5 (the 5th window, 11 Dec 2026): a provider
 * that answered with an error status (`PROVIDER_HTTP_ERROR_MESSAGE`) said
 * « Échec de la requête Xtream : Échec de la connexion au serveur Xtream » —
 * the connection, which had worked. It says the provider could not answer
 * this request, in plain words; not a passing toast: an answer to another
 * request does not undo it.
 */
export function openDesktopPortalFailureToast(
    snackBar: Toasts,
    translate: Pick<TranslateService, 'instant'>,
    cause: unknown,
    detailed: () => string
): void {
    const passing = desktopPassingFailureKey(cause);
    openFailureToast(
        snackBar,
        translate,
        passing ??
            (isProviderHttpErrorMessage(cause)
                ? 'PORTALS.REQUEST_ERRORS.PROVIDER_ERROR'
                : null),
        passing !== null,
        detailed
    );
}

/** `key`'s sentence, else `detailed`'s; a passing toast is kept to go. */
function openFailureToast(
    snackBar: Toasts,
    translate: Pick<TranslateService, 'instant'>,
    key: string | null,
    passing: boolean,
    detailed: () => string
): void {
    void requestFailureToasts(snackBar)
        .open(
            key ? translate.instant(key) : detailed(),
            translate.instant('CLOSE'),
            { duration: 5000 }
        )
        .then((toast) => {
            if (passing && toast) keepPassing(snackBar, toast);
        });
}

/**
 * 3R-BANDEAU-XTREAM-TECHNIQUE-F4 (the 4th window, 10 Dec 2026): a portal
 * request's failure toast, once while the same sentence shows. Two of a film
 * card's requests fail together when its provider — or, on the phone, the PC —
 * is down: the second toast, the very same sentence, took the first one's
 * place (two toasts for one click, seen by the e2e). Another sentence still
 * takes the toast, as before; once gone, a sentence may come again — also
 * when it never showed (no toast, or Material threw while opening it).
 */
export function oncePerShownToast(snackBar: Toasts): Toasts {
    let shown: string | null = null;
    return {
        open: async (message, action, config) => {
            if (shown === message) return null;
            shown = message;
            const gone = () => {
                if (shown === message) shown = null;
            };
            let toast: Awaited<ReturnType<Toasts['open']>>;
            try {
                toast = await snackBar.open(message, action, config);
            } catch (error) {
                gone();
                throw error;
            }
            if (toast) toast.afterDismissed().subscribe(gone);
            else gone();
            return toast;
        },
    };
}

const toastsBySnackBar = new WeakMap<Toasts, Toasts>();

/**
 * The once-while-shown failure toasts of `snackBar`, the same for every
 * request: this module loads with the first failure, off the startup path
 * (the initial-bytes ratchet, 10 Dec 2026), so the state lives here, per
 * snack-bar, rather than in a field of a service created with the app.
 */
export function requestFailureToasts(snackBar: Toasts): Toasts {
    let toasts = toastsBySnackBar.get(snackBar);
    if (!toasts) {
        toasts = oncePerShownToast(snackBar);
        toastsBySnackBar.set(snackBar, toasts);
    }
    return toasts;
}
