import { Subject } from 'rxjs';
import { buildHostConnectivityFastFailMessage } from '@iptvnator/shared/interfaces';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { PROVIDER_HTTP_ERROR_MESSAGE } from '@iptvnator/shared/interfaces/provider-http-error';
import {
    dismissPassingFailureToast,
    isPcNoAnswer,
    isPortalTimeout,
    isProviderAnswerError,
    oncePerShownToast,
    openDesktopPortalFailureToast,
    openPortalFailureToast,
    playlistFailureSentence,
    requestFailureToasts,
} from './request-failure-toast';

/** A toast whose dismissal the test decides. */
function toastRef() {
    const dismissed = new Subject<void>();
    return {
        ref: { afterDismissed: () => dismissed.asObservable() },
        dismiss: () => dismissed.next(),
    };
}

/**
 * A toast the code may close (`ref.dismiss`, as Material's), or that goes by
 * itself (`gone`: its time ran out, or another toast took its place).
 */
function closableToast() {
    const toast = toastRef();
    return {
        ref: { ...toast.ref, dismiss: jest.fn(() => toast.dismiss()) },
        gone: toast.dismiss,
    };
}

/** The toast opens after a few promises: let them all settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('oncePerShownToast', () => {
    let opened: ReturnType<typeof toastRef>[];
    let open: jest.Mock;
    let toasts: ReturnType<typeof oncePerShownToast>;

    beforeEach(() => {
        opened = [];
        open = jest.fn(async () => {
            const toast = toastRef();
            opened.push(toast);
            return toast.ref;
        });
        toasts = oncePerShownToast({ open } as never);
    });

    it('opens the toast with its action and config, and hands back its ref', async () => {
        const ref = await toasts.open('down', 'CLOSE', { duration: 5000 });

        expect(open).toHaveBeenCalledWith('down', 'CLOSE', { duration: 5000 });
        expect(ref).toBe(opened[0].ref);
    });

    it('says a sentence once while it shows, even asked together', async () => {
        const [first, second] = await Promise.all([
            toasts.open('down'),
            toasts.open('down'),
        ]);
        const third = await toasts.open('down');

        expect(open).toHaveBeenCalledTimes(1);
        expect(first).toBe(opened[0].ref);
        expect(second).toBeNull();
        expect(third).toBeNull();
    });

    it('says the sentence again once its toast went', async () => {
        await toasts.open('down');
        opened[0].dismiss();
        await toasts.open('down');

        expect(open).toHaveBeenCalledTimes(2);
    });

    it('lets another sentence take the toast, as before', async () => {
        await toasts.open('down');
        await toasts.open('other');

        expect(open).toHaveBeenNthCalledWith(2, 'other', undefined, undefined);
    });

    it('keeps the showing sentence once when the toast it replaced goes', async () => {
        await toasts.open('down');
        await toasts.open('other');
        // Material dismisses the replaced toast: it must not free « other ».
        opened[0].dismiss();
        await toasts.open('other');
        await toasts.open('down');

        expect(open.mock.calls.map(([message]) => message)).toEqual([
            'down',
            'other',
            'down',
        ]);
    });

    it('says the sentence again when no toast opened', async () => {
        open.mockResolvedValueOnce(null);

        expect(await toasts.open('down')).toBeNull();
        await toasts.open('down');

        expect(open).toHaveBeenCalledTimes(2);
    });

    it('passes on an error opening the toast, and says the sentence next time', async () => {
        const error = new Error('overlay gone');
        open.mockRejectedValueOnce(error);

        await expect(toasts.open('down')).rejects.toBe(error);
        await toasts.open('down');

        expect(open).toHaveBeenCalledTimes(2);
    });

    it('keeps each wrapped snack-bar to itself', async () => {
        const other = oncePerShownToast({ open } as never);

        await toasts.open('down');
        await other.open('down');

        expect(open).toHaveBeenCalledTimes(2);
    });
});

/**
 * The module loads with the first failure (the initial-bytes ratchet): the
 * once-state of a snack-bar must outlive each request that asks for it.
 */
describe('requestFailureToasts', () => {
    const snackBarOf = () => {
        const opened: ReturnType<typeof toastRef>[] = [];
        const open = jest.fn(async () => {
            const toast = toastRef();
            opened.push(toast);
            return toast.ref;
        });
        return { snackBar: { open } as never, open, opened };
    };

    it('hands every request the same once-state for one snack-bar', async () => {
        const { snackBar, open } = snackBarOf();

        expect(requestFailureToasts(snackBar)).toBe(
            requestFailureToasts(snackBar)
        );
        await requestFailureToasts(snackBar).open('down');
        await requestFailureToasts(snackBar).open('down');

        expect(open).toHaveBeenCalledTimes(1);
    });

    it('opens through the snack-bar it was given, once while it shows', async () => {
        const { snackBar, open, opened } = snackBarOf();

        const ref = await requestFailureToasts(snackBar).open('down', 'CLOSE', {
            duration: 5000,
        });
        opened[0].dismiss();
        await requestFailureToasts(snackBar).open('down');

        expect(ref).toBe(opened[0].ref);
        expect(open).toHaveBeenNthCalledWith(1, 'down', 'CLOSE', {
            duration: 5000,
        });
        expect(open).toHaveBeenCalledTimes(2);
    });

    it('keeps another snack-bar to itself', async () => {
        const first = snackBarOf();
        const second = snackBarOf();

        await requestFailureToasts(first.snackBar).open('down');
        await requestFailureToasts(second.snackBar).open('down');

        expect(requestFailureToasts(first.snackBar)).not.toBe(
            requestFailureToasts(second.snackBar)
        );
        expect(first.open).toHaveBeenCalledTimes(1);
        expect(second.open).toHaveBeenCalledTimes(1);
    });
});

/**
 * 3R-TEL-BANDEAU-STALKER-F4: a phone's portal request failed — a portal that
 * let no connection in is said in plain words; anything else keeps its
 * detailed sentence (pwa.service.spec.ts walks the PC's real answers).
 */
describe('openPortalFailureToast', () => {
    const translate = {
        instant: jest.fn((key: string) => `t:${key}`),
    };
    const plain = 't:PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE';
    let open: jest.Mock;
    let snackBar: never;
    let detailed: jest.Mock;

    beforeEach(() => {
        open = jest.fn(async () => toastRef().ref);
        snackBar = { open } as never;
        detailed = jest.fn(() => 'detailed');
    });

    const say = (failure: unknown) =>
        openPortalFailureToast(snackBar, translate, failure, detailed);

    // Each failure built in its test, never as the file loads.
    it.each([
        [
            'its guard skipped the portal',
            () =>
                new Error(
                    buildHostConnectivityFastFailMessage(
                        'http://portal.example:80'
                    )
                ),
        ],
        ['a bare sentence of the PC', () => 'Bad Gateway (ENOTFOUND)'],
        [
            'its refusal to register the address',
            () => ({
                message: 'Http failure response for x: 400 Bad Request',
                error: { message: 'Provider URL host could not be resolved' },
            }),
        ],
        // 3R-BANDEAU-STALKER-DELAI-F4: a portal that ran out of time, as the
        // PC's proxy says it — before, the detailed English sentence.
        [
            'the PC says the portal ran out of time',
            () => new Error('HTTP Error 502: Bad Gateway (ETIMEDOUT)'),
        ],
        [
            'the request ran out of time',
            () => new Error('timeout of 15000ms exceeded'),
        ],
    ])('says the provider is not answering when %s', (_label, failure) => {
        say(failure());

        expect(open).toHaveBeenCalledWith(plain, 't:CLOSE', {
            duration: 5000,
        });
        expect(detailed).not.toHaveBeenCalled();
    });

    it.each([
        ['nothing', null],
        ['a failure without a message', {}],
        [
            'a bad gateway without a code',
            new Error('HTTP Error 502: Bad Gateway'),
        ],
        // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: neither is a silent PC.
        [
            'a fault of the code (an unmarked TypeError)',
            new TypeError("Cannot read properties of undefined (reading 'js')"),
        ],
        ['a status the PC answered', { status: 502, message: 'Bad Gateway' }],
    ])('keeps the detailed sentence for %s', (_label, failure) => {
        say(failure);

        expect(detailed).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith('detailed', 't:CLOSE', {
            duration: 5000,
        });
    });

    // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: the PC serving the phone did not
    // answer at all — before, « Échec de la requête Stalker : Failed to
    // fetch (statut —) », or Angular's English with the PC's address.
    it.each([
        [
            'its fetch rejected (marked)',
            () => marked(new TypeError('Failed to fetch')),
        ],
        [
            "Angular's request got no answer",
            () => ({
                status: 0,
                message:
                    'Http failure response for http://192.168.1.20:3000/provider-targets: 0 Unknown Error',
            }),
        ],
        // The PC first: a marked failure whose text reads as the portal's.
        [
            'a marked failure that reads as a time-out',
            () => marked(new Error('timeout of 15000ms exceeded')),
        ],
    ])('says the PC does not answer when %s', (_label, failure) => {
        say(failure());

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
    });

    it('says it once while it shows', async () => {
        say('Bad Gateway (ECONNREFUSED)');
        say('Bad Gateway (ECONNREFUSED)');
        await Promise.resolve();

        expect(open).toHaveBeenCalledTimes(1);
    });
});

/** `failure` with the mark `PwaService.backendFetch` puts on it. */
function marked<T extends object>(failure: T): T {
    (failure as Record<symbol, unknown>)[Symbol.for('aurora.pcNoAnswer')] =
        true;
    return failure;
}

/**
 * 3R-TEL-BANDEAU-HORS-LIGNE-F5: the device says it has no network — the toast
 * says the connection, as the sheet does (`detailFailureCause`: offline
 * first, whatever the failure). Before, « Ton PC ne répond pas » next to the
 * sheet's « Pas de connexion Internet ». `navigator.onLine` true proves
 * nothing: the toast then says what the failure says.
 */
describe('openPortalFailureToast: the device without any network', () => {
    const translate = { instant: (key: string) => `t:${key}` };
    let open: jest.Mock;
    let detailed: jest.Mock;

    beforeEach(() => {
        open = jest.fn(async () => toastRef().ref);
        detailed = jest.fn(() => 'detailed');
    });
    afterEach(() => jest.restoreAllMocks());

    const say = (onLine: boolean, failure: unknown) => {
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);
        openPortalFailureToast({ open } as never, translate, failure, detailed);
    };

    it.each([
        [
            'the PC did not answer (marked)',
            () => marked(new TypeError('Failed to fetch')),
        ],
        ["Angular's request got no answer", () => ({ status: 0 })],
        [
            'the provider ran out of time',
            () => new Error('timeout of 15000ms exceeded'),
        ],
        [
            'a failure with its detailed sentence',
            () => ({ status: 502, message: 'Bad Gateway' }),
        ],
    ])('says there is no connection when %s', (_label, failure) => {
        say(false, failure());

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.OFFLINE',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
    });

    it.each([
        [
            'the PC',
            () => marked(new TypeError('Failed to fetch')),
            't:PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
        ],
        [
            'the provider',
            () => new Error('timeout of 15000ms exceeded'),
            't:PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
        ],
        ['the detailed sentence', () => ({ status: 502 }), 'detailed'],
    ])('says %s when the device says it is online', (_l, failure, said) => {
        say(true, failure());

        expect(open).toHaveBeenCalledWith(said, 't:CLOSE', { duration: 5000 });
    });

    // APK-MOBILE.md, 4.37: no PC to blame there, and Android's own word.
    it.each([
        ['signIn', 'OFFLINE'],
        ['unproven', 'PROVIDER_UNREACHABLE'],
        ['internet', 'PROVIDER_ONLY'],
    ])('in the phone app, a network « %s »: %s', (state, said) => {
        Object.assign(globalThis, {
            AuroraPhone: { tell: jest.fn(), network: { state } },
        });
        try {
            for (const failure of [
                marked(new TypeError('Failed to fetch')),
                new Error('SOURCE_SYNC.OFFLINE'),
                new Error('timeout of 15000ms exceeded'),
            ]) {
                // Another snack-bar each time: the same sentence shows once.
                open = jest.fn(async () => toastRef().ref);
                say(true, failure);
                expect(open).toHaveBeenCalledWith(
                    `t:PORTALS.REQUEST_ERRORS.${said}`,
                    't:CLOSE',
                    { duration: 5000 }
                );
            }
        } finally {
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
        }
    });
});

/**
 * 3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4: the check of the PC before a phone's
 * request (`source-proxy.ts`) fails with a translation key as its message.
 * Before, « Échec de la requête Xtream : SOURCE_SYNC.OFFLINE » — the key, as
 * is. `SOURCE_SYNC.OFFLINE` (the PC answered its check, but not as Aurora) is
 * the silent PC, for whoever holds the phone; another key says its sentence.
 */
describe("openPortalFailureToast: the PC's check", () => {
    const translate = { instant: (key: string) => `t:${key}` };
    let opened: ReturnType<typeof closableToast>[];
    let open: jest.Mock;
    let snackBar: never;
    let detailed: jest.Mock;

    beforeEach(() => {
        opened = [];
        open = jest.fn(async () => {
            const toast = closableToast();
            opened.push(toast);
            return toast.ref;
        });
        snackBar = { open } as never;
        detailed = jest.fn(() => 'detailed');
    });
    afterEach(() => jest.restoreAllMocks());

    const say = async (failure: unknown) => {
        openPortalFailureToast(snackBar, translate, failure, detailed);
        await settle();
    };

    it('says the PC does not answer, and goes with the next answer', async () => {
        await say(new Error('SOURCE_SYNC.OFFLINE'));

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
        dismissPassingFailureToast(snackBar);
        expect(opened[0].ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it('says no connection first, when the device has no network', async () => {
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        await say(new Error('SOURCE_SYNC.OFFLINE'));

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.OFFLINE',
            't:CLOSE',
            { duration: 5000 }
        );
    });

    it('says the sentence of another key, never the key — and it stays', async () => {
        await say(new Error('SOURCE_SYNC.INSTANCE_CHANGED'));

        expect(open).toHaveBeenCalledWith(
            't:SOURCE_SYNC.INSTANCE_CHANGED',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
        dismissPassingFailureToast(snackBar);
        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    it.each([
        ['a key in other letters', 'SOURCE_SYNC.offline'],
        ['a key inside a sentence', 'xSOURCE_SYNC.OFFLINE'],
        ['a key followed by more', 'SOURCE_SYNC.OFFLINE: 503'],
        ['another family of keys', 'PORTALS.REQUEST_ERRORS.OFFLINE'],
    ])('keeps the detailed sentence for %s', async (_label, message) => {
        await say(new Error(message));

        expect(detailed).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith('detailed', 't:CLOSE', {
            duration: 5000,
        });
    });

    // 3R-CHAINE-F5-STRYKER-SURVIVANTS-F5 (request-failure-toast.ts:109): a
    // message that is not text is never a key, even one written like a key.
    it.each([
        ['a number', 42],
        ['a list that reads like a key', ['SOURCE_SYNC.INSTANCE_CHANGED']],
    ])(
        'keeps the detailed sentence for a message that is not text: %s',
        async (_label, message) => {
            await say({ message });

            expect(detailed).toHaveBeenCalledTimes(1);
            expect(open).toHaveBeenCalledWith('detailed', 't:CLOSE', {
                duration: 5000,
            });
        }
    );
});

/**
 * 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5 (the 5th window, 11 Dec 2026): a
 * provider that answered a phone's request with an error status, as the PC's
 * `/xtream` route now says it (`xtreamProviderErrorBody`). Before, no toast
 * at all (the PC's body said « Service Unavailable »), where the desktop says
 * the provider could not answer this request. Not a passing toast: an answer
 * to another request does not undo it.
 */
describe('openPortalFailureToast: a provider that answered with an error', () => {
    const translate = { instant: (key: string) => `t:${key}` };
    const answered = {
        message: `${PROVIDER_HTTP_ERROR_MESSAGE} (503)`,
        status: 503,
    };
    let opened: ReturnType<typeof closableToast>[];
    let open: jest.Mock;
    let snackBar: never;
    let detailed: jest.Mock;

    beforeEach(() => {
        opened = [];
        open = jest.fn(async () => {
            const toast = closableToast();
            opened.push(toast);
            return toast.ref;
        });
        snackBar = { open } as never;
        detailed = jest.fn(() => 'detailed');
    });
    afterEach(() => jest.restoreAllMocks());

    const say = async (failure: unknown) => {
        openPortalFailureToast(snackBar, translate, failure, detailed);
        await settle();
    };

    it('says the provider could not answer — and it stays', async () => {
        await say(answered);

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PROVIDER_ERROR',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
        dismissPassingFailureToast(snackBar);
        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    it('says no connection first, when the device has no network', async () => {
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        await say(answered);

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.OFFLINE',
            't:CLOSE',
            { duration: 5000 }
        );
    });

    it('says it once while it shows', async () => {
        await say(answered);
        await say({
            ...answered,
            message: `${PROVIDER_HTTP_ERROR_MESSAGE} (404)`,
        });

        expect(open).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the bare sentence', { message: PROVIDER_HTTP_ERROR_MESSAGE }],
        ['an error that carries it', new Error(answered.message)],
    ])('knows %s', (_label, failure) => {
        expect(isProviderAnswerError(failure)).toBe(true);
    });

    // What the PC said before, and what it still says for the account or its
    // own refusal of an address: the detailed sentence, as before.
    it.each([
        [
            'the reason phrase alone',
            { message: 'Service Unavailable', status: 503 },
        ],
        ['an account refused', { message: 'Unauthorized', status: 401 }],
        [
            "the PC's refusal of an address",
            { message: 'Provider URL is not a valid URL', status: 400 },
        ],
        ['a message that is not text', { message: 503 }],
        ['nothing', null],
    ])('leaves out %s', (_label, failure) => {
        expect(isProviderAnswerError(failure)).toBe(false);
    });
});

/**
 * 3R-TEL-BANDEAU-RESTE-APRES-RETOUR-F5: an answer came back — the toast that
 * said no network, the PC or the provider silent goes at once, rather than up
 * to 5 s next to the sheet that came back. A detailed failure's toast stays.
 */
describe('dismissPassingFailureToast', () => {
    const translate = { instant: (key: string) => `t:${key}` };
    let opened: ReturnType<typeof closableToast>[];
    let open: jest.Mock;
    let snackBar: never;

    beforeEach(() => {
        opened = [];
        open = jest.fn(async () => {
            const toast = closableToast();
            opened.push(toast);
            return toast.ref;
        });
        snackBar = { open } as never;
    });
    afterEach(() => jest.restoreAllMocks());

    const say = async (failure: unknown) => {
        openPortalFailureToast(snackBar, translate, failure, () => 'detailed');
        await settle();
    };

    it.each([
        ['the PC that did not answer', () => ({ status: 0 })],
        [
            'the provider that ran out of time',
            () => new Error('timeout of 15000ms exceeded'),
        ],
        [
            'no network at all',
            () => {
                jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
                return { status: 502 };
            },
        ],
    ])('closes the toast of %s', async (_label, failure) => {
        await say(failure());

        dismissPassingFailureToast(snackBar);

        expect(opened).toHaveLength(1);
        expect(opened[0].ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it("leaves a detailed failure's toast", async () => {
        await say({ status: 502, message: 'Bad Gateway' });

        dismissPassingFailureToast(snackBar);

        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    it('leaves the detailed toast that took the place of a passing one', async () => {
        await say({ status: 0 });
        await say({ status: 502, message: 'Bad Gateway' });
        opened[0].gone(); // Material closes the toast it replaced

        dismissPassingFailureToast(snackBar);

        expect(opened).toHaveLength(2);
        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
        expect(opened[1].ref.dismiss).not.toHaveBeenCalled();
    });

    it('closes the newer passing toast, even when the one it replaced goes after', async () => {
        await say({ status: 0 });
        await say(new Error('timeout of 15000ms exceeded'));
        opened[0].gone();

        dismissPassingFailureToast(snackBar);

        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
        expect(opened[1].ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it('does nothing once the passing toast went by itself', async () => {
        await say({ status: 0 });
        opened[0].gone();

        dismissPassingFailureToast(snackBar);

        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    it('does nothing when no toast opened', async () => {
        open.mockResolvedValueOnce(null);
        await say({ status: 0 });

        expect(() => dismissPassingFailureToast(snackBar)).not.toThrow();
        expect(opened).toHaveLength(0);
    });

    it('keeps each snack-bar to itself', async () => {
        const other = { open: jest.fn(async () => closableToast().ref) };
        await say({ status: 0 });

        dismissPassingFailureToast(other as never);

        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
        dismissPassingFailureToast(snackBar);
        expect(opened[0].ref.dismiss).toHaveBeenCalledTimes(1);
    });
});

/**
 * 3R-PC-BANDEAU-HORS-LIGNE-F5: on the PC, the toast of a portal request says
 * the connection when the PC has no network at all — as the sheet does, and
 * the phone — whatever the failure; online, a provider that did not answer in
 * plain words, anything else its detailed sentence. Such a passing toast goes
 * with the next answer; a detailed one stays.
 */
describe('openDesktopPortalFailureToast', () => {
    const translate = { instant: (key: string) => `t:${key}` };
    const guardSkip = () =>
        `Error invoking remote method 'XTREAM_REQUEST': ${buildHostConnectivityFastFailMessage('http://provider.example')}`;
    const noConnectionIn = `Error invoking remote method 'XTREAM_REQUEST': Error: ${HOST_UNREACHABLE_MESSAGE}`;
    const outOfTime = `Error invoking remote method 'STALKER_REQUEST': AxiosError: timeout of 15000ms exceeded`;
    const serverError = 'Request failed with status code 502';
    const providerError = `Error invoking remote method 'XTREAM_REQUEST': Error: ${PROVIDER_HTTP_ERROR_MESSAGE} (503)`;
    let opened: ReturnType<typeof closableToast>[];
    let open: jest.Mock;
    let snackBar: never;
    let detailed: jest.Mock;

    beforeEach(() => {
        opened = [];
        open = jest.fn(async () => {
            const toast = closableToast();
            opened.push(toast);
            return toast.ref;
        });
        snackBar = { open } as never;
        detailed = jest.fn(() => 'detailed');
    });
    afterEach(() => jest.restoreAllMocks());

    const say = async (onLine: boolean, cause: unknown) => {
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);
        openDesktopPortalFailureToast(snackBar, translate, cause, detailed);
        await settle();
    };

    it.each([
        ['a request the guard skipped', guardSkip],
        ['a portal that let no connection in', () => noConnectionIn],
        ['a portal that ran out of time', () => outOfTime],
        ['a failure with its detailed sentence', () => serverError],
        ['a provider that answered with an error', () => providerError],
        ['no message at all', () => undefined],
    ])(
        'says there is no connection when the PC has no network: %s',
        async (_label, cause) => {
            await say(false, cause());

            expect(open).toHaveBeenCalledTimes(1);
            expect(open).toHaveBeenCalledWith(
                't:PORTALS.REQUEST_ERRORS.OFFLINE',
                't:CLOSE',
                { duration: 5000 }
            );
            expect(detailed).not.toHaveBeenCalled();
        }
    );

    it.each([
        ['a request the guard skipped', guardSkip],
        ['a portal that let no connection in', () => noConnectionIn],
        ['a portal that ran out of time', () => outOfTime],
    ])('says the provider is not answering, online: %s', async (_l, cause) => {
        await say(true, cause());

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
    });

    it.each([
        ['a server error', serverError],
        // The phone's reasons are not the desktop's: no PC in between.
        ["Angular's status 0", { status: 0 }],
        ["the PC check's key", 'SOURCE_SYNC.OFFLINE'],
    ])('keeps the detailed sentence online: %s', async (_label, cause) => {
        await say(true, cause);

        expect(detailed).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith('detailed', 't:CLOSE', {
            duration: 5000,
        });
    });

    it.each([
        ['no network at all', false, serverError],
        ['the provider not answering', true, outOfTime],
    ])('closes the toast of %s with the next answer', async (_l, on, cause) => {
        await say(on, cause);

        dismissPassingFailureToast(snackBar);

        expect(opened).toHaveLength(1);
        expect(opened[0].ref.dismiss).toHaveBeenCalledTimes(1);
    });

    it("leaves a detailed failure's toast with the next answer", async () => {
        await say(true, serverError);

        dismissPassingFailureToast(snackBar);

        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    // 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5: it said « Échec de la requête Xtream :
    // Échec de la connexion au serveur Xtream » — the connection, which had
    // worked. An answer to another request does not undo it.
    it('says the provider could not answer when it answered with an error — and it stays', async () => {
        await say(true, providerError);

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PROVIDER_ERROR',
            't:CLOSE',
            { duration: 5000 }
        );
        expect(detailed).not.toHaveBeenCalled();
        dismissPassingFailureToast(snackBar);
        expect(opened[0].ref.dismiss).not.toHaveBeenCalled();
    });

    it('says the same sentence once while it shows', async () => {
        await say(false, serverError);
        await say(false, outOfTime);

        expect(open).toHaveBeenCalledTimes(1);
    });
});

/**
 * 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: a request the PC serving the phone did
 * not answer at all — and nothing else.
 */
describe('isPcNoAnswer', () => {
    it.each([
        ['a marked failure', () => marked(new TypeError('Failed to fetch'))],
        ["Angular's status 0", () => ({ status: 0 })],
    ])('knows %s', (_label, failure) => {
        expect(isPcNoAnswer(failure())).toBe(true);
    });

    it.each([
        ['nothing', () => null],
        ['no status', () => ({})],
        ['text alone', () => 'Failed to fetch'],
        ['an unmarked fetch failure', () => new TypeError('Failed to fetch')],
        ['a status the PC answered', () => ({ status: 502 })],
        ['a status that is not a number', () => ({ status: '0' })],
        [
            'a mark that is not true',
            () => ({ [Symbol.for('aurora.pcNoAnswer')]: 'yes' }),
        ],
        [
            'a mark by another name',
            () => ({ [Symbol('aurora.pcNoAnswer')]: true }),
        ],
    ])('leaves out %s', (_label, failure) => {
        expect(isPcNoAnswer(failure())).toBe(false);
    });
});

/**
 * 3R-BANDEAU-STALKER-DELAI-F4: a portal that ran out of time, in every text
 * the PC and the phone carry it in — and nothing else.
 */
describe('isPortalTimeout', () => {
    it.each([
        ["axios's own, on the PC", 'timeout of 15000ms exceeded'],
        [
            'as Electron wraps it',
            new Error(
                "Error invoking remote method 'STALKER_REQUEST': AxiosError: timeout of 15000ms exceeded"
            ),
        ],
        ["the system's, with the address", 'connect ETIMEDOUT 10.1.2.3:8080'],
        ['the code alone', { message: 'ECONNABORTED' }],
        [
            "the PC's proxy, on the phone",
            new Error('HTTP Error 502: Bad Gateway (ETIMEDOUT)'),
        ],
    ])('knows %s', (_label, failure) => {
        expect(isPortalTimeout(failure)).toBe(true);
    });

    it.each([
        ['nothing', null],
        ['no message', {}],
        ['a message that is not text', { message: 408 }],
        [
            'a message that is not text, even one that reads as a time-out',
            { message: { toString: () => 'timeout of 15000ms exceeded' } },
        ],
        ['a refused connection', 'Bad Gateway (ECONNREFUSED)'],
        ['a server error', 'HTTP Error 500: Internal Server Error'],
        ['the word alone', 'the timeout setting was saved'],
        ['a code inside a word', 'XETIMEDOUTX'],
        ['a time-out of no length', 'timeout of ms exceeded'],
    ])('leaves out %s', (_label, failure) => {
        expect(isPortalTimeout(failure)).toBe(false);
    });
});

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C): a list by address that could not be
 * fetched, in plain words in its toast on the PC and the phone — never the
 * raw code. The rule and its real texts (the PC's, the phone's) live with
 * `playlistFailureKey` (host-unreachable.util.spec.ts); here, its sentence.
 */
describe('playlistFailureSentence', () => {
    const translate = { instant: jest.fn((key: string) => `t:${key}`) };
    let detailed: jest.Mock;

    beforeEach(() => {
        detailed = jest.fn(() => 'detailed');
    });

    const sentence = (failure: unknown) =>
        playlistFailureSentence(translate, failure, detailed);

    it('says a name not found in plain words, on the PC', () => {
        expect(
            sentence(
                new Error(
                    "Error invoking remote method 'fetch-playlist-by-url': Error: getaddrinfo ENOTFOUND liste-introuvable.invalid"
                )
            )
        ).toBe('t:HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND');
        expect(detailed).not.toHaveBeenCalled();
    });

    it('says a silent provider in plain words, on the phone', () => {
        expect(
            sentence({
                message:
                    'Http failure response for http://pc.local:3000/parse?targetId=t: 500 Internal Server Error',
                error: { status: 500, code: 'ETIMEDOUT' },
            })
        ).toBe('t:PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE');
        expect(detailed).not.toHaveBeenCalled();
    });

    it('keeps the detailed sentence for any other failure', () => {
        expect(
            sentence(new Error('Error: Request failed with status code 404'))
        ).toBe('detailed');
        expect(detailed).toHaveBeenCalledTimes(1);
    });
});

/**
 * 3R-TEL-BANDEAU-HORS-LIGNE-F5, 3R-PC-BANDEAU-HORS-LIGNE-F5 (Stryker, the 5th
 * window, 11 Dec 2026: `navigator?.onLine` never tried without it): a runtime
 * with no `navigator` at all (Node before 21, a worker) knows nothing of the
 * network — the toast says what the failure says, as when it is online, and
 * never throws in place of the request's own failure.
 */
describe('the failure toasts without any navigator', () => {
    const translate = { instant: (key: string) => `t:${key}` };
    const outOfTime = 'timeout of 15000ms exceeded';
    let open: jest.Mock;

    beforeEach(() => {
        open = jest.fn(async () => toastRef().ref);
        jest.spyOn(globalThis, 'navigator', 'get').mockReturnValue(
            undefined as never
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([
        ['on the phone', openPortalFailureToast],
        ['on the PC', openDesktopPortalFailureToast],
    ])('says the provider is not answering, %s', (_label, openToast) => {
        expect(globalThis.navigator).toBeUndefined();

        openToast({ open } as never, translate, outOfTime, () => 'detailed');

        expect(open).toHaveBeenCalledWith(
            't:PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            't:CLOSE',
            { duration: 5000 }
        );
    });
});
