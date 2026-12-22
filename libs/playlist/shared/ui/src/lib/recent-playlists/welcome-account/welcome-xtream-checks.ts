import { computed, DestroyRef, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ValidatorFn } from '@angular/forms';
import {
    createXtreamConnectionTestState,
    DataService,
    resetHostConnectivityGuard,
} from '@iptvnator/services';
import {
    Playlist,
    validateXtreamBackupServerUrlsControl,
    XTREAM_REQUEST,
    XtreamConnectionFailure,
} from '@iptvnator/shared/interfaces';
import { WelcomeCheckQueue, WelcomeCheckRunner } from './welcome-check-runner';
import {
    buildWelcomeXtreamPlaylist,
    catalogLine,
    readXtreamServerUrl,
    serverOutcomeFromAccess,
    serverOutcomeFromProbe,
    WELCOME_CHECK_DELAY_MS,
    WelcomeServerOutcome,
    xtreamAccessLine,
    xtreamAccessRefused,
    xtreamError,
    xtreamServerLine,
    xtreamSubscriptionLine,
} from './welcome-account.logic';

const nonblank: ValidatorFn = ({ value }) =>
    typeof value === 'string' && value.trim() ? null : { required: true };
const xtreamServerUrl: ValidatorFn = ({ value }) =>
    readXtreamServerUrl(value) ? null : { xtreamServerUrl: true };

const elapsed = (started: number) =>
    Math.max(0, Math.round(performance.now() - started));

/**
 * The Xtream card's checks while typed (3B-BIENVENUE-MAQUETTE): the address
 * alone is probed (no credentials sent) 600 ms after its last key; the three
 * fields filled, the access test of the Xtream import runs instead, 600 ms
 * after the last key in any of them. One request at a time; an answer that
 * comes after a key typed is dropped.
 */
export function createWelcomeXtreamChecks(formatDate: (ms: number) => string) {
    const data = inject(DataService);
    const destroyRef = inject(DestroyRef);
    const connection = new FormGroup({
        serverUrl: new FormControl('', {
            nonNullable: true,
            validators: [xtreamServerUrl],
        }),
        username: new FormControl('', {
            nonNullable: true,
            validators: [nonblank],
        }),
        password: new FormControl('', {
            nonNullable: true,
            validators: [nonblank],
        }),
    });
    const extras = new FormGroup({
        title: new FormControl('', { nonNullable: true }),
        backupServerUrlsText: new FormControl('', {
            nonNullable: true,
            validators: [validateXtreamBackupServerUrlsControl],
        }),
    });
    const test = createXtreamConnectionTestState(connection);
    const queue: WelcomeCheckQueue = { busy: null };
    const probeRunner = new WelcomeCheckRunner(WELCOME_CHECK_DELAY_MS, queue);
    const accessRunner = new WelcomeCheckRunner(WELCOME_CHECK_DELAY_MS, queue);
    const outcome = signal<WelcomeServerOutcome | null>(null);
    const probing = signal(false);
    const accessBusy = signal(false);
    const valid = signal(false);
    let active = true;

    const probe = (url: string) => async (isCurrent: () => boolean) => {
        const started = performance.now();
        try {
            const response = await data.sendIpcEvent<{
                connectionFailure?: XtreamConnectionFailure;
            }>(XTREAM_REQUEST, {
                url,
                params: {},
                connectionTest: true,
                suppressErrorLog: true,
            });
            if (isCurrent())
                outcome.set(serverOutcomeFromProbe(response, elapsed(started)));
        } catch {
            if (isCurrent()) outcome.set({ state: 'fail' });
        } finally {
            if (isCurrent()) probing.set(false);
        }
    };

    const access = async (isCurrent: () => boolean) => {
        const started = performance.now();
        try {
            await test.test();
            const result = test.result();
            if (!isCurrent() || !result) return;
            const reached = serverOutcomeFromAccess(result, elapsed(started));
            // A probe's own time is kept; a server now silent is not.
            if (reached.state === 'fail' || outcome()?.state !== 'ok')
                outcome.set(reached);
        } finally {
            if (isCurrent()) accessBusy.set(false);
        }
    };

    function arm(fresh: boolean): void {
        if (!active) return;
        const { serverUrl, username, password } = connection.controls;
        const url = readXtreamServerUrl(serverUrl.value);
        if (!url) return;
        // Each field's own status: a field's valueChanges comes before its
        // group computes its own.
        if (serverUrl.valid && username.valid && password.valid) {
            probeRunner.dropPending();
            if (fresh || (!test.result() && !accessBusy()))
                accessRunner.schedule(access, () => accessBusy.set(true));
            return;
        }
        if (outcome() === null && !probing() && !probeRunner.waiting)
            probeRunner.schedule(probe(url), () => probing.set(true));
    }

    function stop(): void {
        probeRunner.cancel();
        accessRunner.cancel();
        probing.set(false);
        accessBusy.set(false);
    }

    const controls = connection.controls;
    const subscriptions = [
        controls.serverUrl.valueChanges.subscribe(() => {
            stop();
            outcome.set(null);
            arm(true);
        }),
        ...[controls.username, controls.password].map((control) =>
            control.valueChanges.subscribe(() => {
                accessRunner.cancel();
                accessBusy.set(false);
                arm(true);
            })
        ),
        ...[connection, extras].map((group) =>
            group.statusChanges.subscribe(() =>
                valid.set(connection.valid && extras.valid)
            )
        ),
    ];
    destroyRef.onDestroy(() => {
        active = false;
        stop();
        subscriptions.forEach((subscription) => subscription.unsubscribe());
    });

    const result = computed(() => (accessBusy() ? null : test.result()));
    return {
        connection,
        extras,
        outcome: outcome.asReadonly(),
        lines: computed(() => [
            xtreamServerLine(
                outcome(),
                probing() || (accessBusy() && outcome() === null)
            ),
            xtreamAccessLine(test.result(), accessBusy()),
            xtreamSubscriptionLine(result(), formatDate),
            catalogLine(),
        ]),
        error: computed(() => xtreamError(outcome(), result())),
        credentialsRefused: computed(() => xtreamAccessRefused(result())),
        canConnect: computed(() => valid() && !accessBusy()),
        /** The other card is shown: nothing of this one stays in flight. */
        suspend(): void {
            active = false;
            const testing = test.testing();
            stop();
            // The access test of the import has no cancel: an emitted value
            // makes it forget the answer it waits for.
            if (testing) connection.updateValueAndValidity();
        },
        resume(): void {
            active = true;
            arm(false);
        },
        /** The account to add, `null` while the form is not ready. */
        take(): Playlist | null {
            if (!valid() || accessBusy()) return null;
            const playlist = buildWelcomeXtreamPlaylist({
                ...connection.getRawValue(),
                ...extras.getRawValue(),
            });
            if (!playlist) return null;
            stop();
            // A probe may have marked the host as silent: the catalog that
            // loads next must not be refused for it.
            if (outcome()?.state === 'fail')
                void resetHostConnectivityGuard(data, playlist.serverUrl);
            return playlist;
        },
    };
}

export type WelcomeXtreamChecks = ReturnType<typeof createWelcomeXtreamChecks>;
