import { computed, DestroyRef, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ValidatorFn } from '@angular/forms';
import { DataService } from '@iptvnator/services';
import { createUrlPlaylistImport } from '../../url-import/url-playlist-import';
import { suggestXtreamFromUrl } from '../../url-import/url-xtream-suggestion';
import { WelcomeCheckRunner } from './welcome-check-runner';
import {
    catalogLine,
    m3uChannelsLine,
    m3uFormatLine,
    m3uListLine,
    m3uProbeError,
    readListUrl,
    WELCOME_CHECK_DELAY_MS,
    WelcomeListProbe,
    WelcomeTextPart,
} from './welcome-account.logic';

const listUrl: ValidatorFn = ({ value }) =>
    readListUrl(value) ? null : { listUrl: true };

/**
 * The M3U card's checks (3B-BIENVENUE-MAQUETTE): 600 ms after the last key
 * in the address, its first bytes only (`DataService.probePlaylistUrl`);
 * « Se connecter » is the URL import of the add dialog.
 */
export function createWelcomeM3uChecks() {
    const data = inject(DataService);
    const destroyRef = inject(DestroyRef);
    const form = new FormGroup({
        url: new FormControl('', { nonNullable: true, validators: [listUrl] }),
        title: new FormControl('', { nonNullable: true }),
    });
    // C353 a: the list added from here opens the Accueil (not the list).
    const importer = createUrlPlaylistImport({ landing: 'dashboard' });
    const runner = new WelcomeCheckRunner(WELCOME_CHECK_DELAY_MS);
    const probe = signal<WelcomeListProbe>({ state: 'idle' });
    const url = signal('');
    const valid = signal(false);
    // The Xtream card is shown first.
    let active = false;

    const check = (target: string) => async (isCurrent: () => boolean) => {
        try {
            const result = await data.probePlaylistUrl(target);
            if (isCurrent())
                probe.set(
                    result ? { state: 'done', ...result } : { state: 'none' }
                );
        } catch {
            if (isCurrent()) probe.set({ state: 'fail' });
        }
    };

    function arm(): void {
        const target = readListUrl(form.controls.url.value);
        if (!active || !target || probe().state !== 'idle' || runner.waiting)
            return;
        runner.schedule(check(target), () => probe.set({ state: 'pending' }));
    }

    function stop(): void {
        runner.cancel();
        if (probe().state === 'pending') probe.set({ state: 'idle' });
    }

    const subscriptions = [
        form.controls.url.valueChanges.subscribe((value) => {
            url.set(value);
            runner.cancel();
            probe.set({ state: 'idle' });
            importer.clearError();
            arm();
        }),
        form.statusChanges.subscribe(() => valid.set(form.valid)),
    ];
    destroyRef.onDestroy(() => {
        active = false;
        runner.cancel();
        subscriptions.forEach((subscription) => subscription.unsubscribe());
    });

    const error = computed<WelcomeTextPart[] | null>(() => {
        const key = importer.errorKey();
        const code = importer.errorCode();
        if (key) return [{ key }, ...(code ? [{ text: `(${code})` }] : [])];
        return m3uProbeError(probe());
    });

    async function connect(): Promise<void> {
        if (!valid() || importer.pending()) return;
        const draft = form.getRawValue();
        form.disable({ emitEvent: false });
        try {
            await importer.submit(
                { playlistUrl: draft.url, playlistName: draft.title },
                () => undefined,
                () => void connect()
            );
        } finally {
            if (!destroyRef.destroyed) form.enable({ emitEvent: false });
        }
    }

    return {
        form,
        importer,
        lines: computed(() => [
            m3uListLine(probe()),
            m3uFormatLine(probe()),
            m3uChannelsLine(importer.pending(), importer.errorKey()),
            catalogLine(),
        ]),
        error,
        /** « répond · 42 ms » in the address field. */
        answerMs: computed(() => {
            const value = probe();
            return value.state === 'done' && typeof value.ms === 'number'
                ? value.ms
                : null;
        }),
        silent: computed(() => probe().state === 'fail'),
        /** A get.php address of an Xtream account: better added as one. */
        hint: computed(() => suggestXtreamFromUrl(url())),
        canConnect: computed(() => valid() && !importer.pending()),
        connect,
        suspend(): void {
            active = false;
            stop();
        },
        resume(): void {
            active = true;
            arm();
        },
    };
}

export type WelcomeM3uChecks = ReturnType<typeof createWelcomeM3uChecks>;
