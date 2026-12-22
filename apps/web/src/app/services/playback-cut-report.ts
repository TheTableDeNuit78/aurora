import {
    parsePlaybackCut,
    type PlaybackCut,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';

/** The cuts this phone has not told its PC yet. */
export const WAITING_CUTS_KEY = 'aurora-cuts-waiting';
const MAX_WAITING = 20;

export interface PlaybackCutReportDeps {
    storage: Storage;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: it waits. */
    instanceId(): string | null | undefined;
}

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B): the phone's side. What cut the
 * film may cut the phone from its PC too (the Wi-Fi), so a cut waits here
 * until the PC has it: told at once, or with the next one, or when the page
 * opens again.
 */
export function notePhoneCut(
    cut: PlaybackCut,
    deps: PlaybackCutReportDeps
): Promise<void> {
    keepWaiting(deps.storage, [...waitingCuts(deps.storage), cut]);
    return sendWaitingCuts(deps);
}

let sending: Promise<void> | null = null;

/** One at a time, oldest first; stops at the first the PC cannot take now. */
export function sendWaitingCuts(deps: PlaybackCutReportDeps): Promise<void> {
    sending ??= send(deps).finally(() => {
        sending = null;
    });
    return sending;
}

async function send(deps: PlaybackCutReportDeps): Promise<void> {
    for (;;) {
        const [cut] = waitingCuts(deps.storage);
        if (!cut || !deps.instanceId()) return;
        try {
            const { status } = await deps.request({
                operation: 'cut-report',
                cut,
            });
            // The access to make again, or a PC in trouble: it takes the cut
            // afterwards. Any other answer is the last word, an older
            // server's 404 included.
            if (status >= 500 || [401, 403, 409].includes(status)) return;
        } catch {
            // Out of reach: it waits.
            return;
        }
        keepWaiting(deps.storage, waitingCuts(deps.storage).slice(1));
    }
}

function waitingCuts(storage: Storage): PlaybackCut[] {
    try {
        const saved: unknown = JSON.parse(
            storage.getItem(WAITING_CUTS_KEY) ?? '[]'
        );
        return (Array.isArray(saved) ? saved : [])
            .map((cut) => parsePlaybackCut(cut))
            .filter((cut): cut is PlaybackCut => cut !== null);
    } catch {
        // Not what this page wrote: nothing waits.
        return [];
    }
}

function keepWaiting(storage: Storage, cuts: readonly PlaybackCut[]): void {
    if (cuts.length)
        storage.setItem(
            WAITING_CUTS_KEY,
            JSON.stringify(cuts.slice(-MAX_WAITING))
        );
    else storage.removeItem(WAITING_CUTS_KEY);
}
