import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    Injector,
    signal,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type {
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastQueueItem,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { LazySnackBar } from './lazy-snack-bar/lazy-snack-bar';
import { sourceConnection } from './source-sync/source-connection';
import { TvBarGate } from './tv-bar-gate';
import {
    createRemoteTvTransport,
    TV_PC_AWAY,
    type TvTransport,
} from './tv-cast-remote';

/**
 * The page's side of the TV (C228 d). Hugo, 30 Nov 2026 at 17:13: « on
 * ouvre le film pour le mettre direct sur la télé » ; 18:28: « n'envoie pas
 * auto des trucs a la tele » — only {@link TvCastService.sendToTv} and
 * {@link TvCastService.choose} (a click on « Sur la télé », then on a TV)
 * and {@link TvCastService.control} (a click on the bar) reach the TV.
 */

/** A film or an episode as the TV receives it. */
export function castQueueItem(
    playback: ResolvedPortalPlayback,
    extra: Pick<CastQueueItem, 'subtitle' | 'durationSeconds'> = {}
): CastQueueItem {
    return {
        url: playback.streamUrl,
        title: playback.title,
        subtitle: extra.subtitle ?? null,
        poster: playback.thumbnail ?? null,
        startSeconds: playback.startTime ?? 0,
        durationSeconds: extra.durationSeconds ?? null,
        contentInfo: playback.contentInfo ?? null,
        userAgent: playback.userAgent ?? null,
        referer: playback.referer ?? null,
        origin: playback.origin ?? null,
    };
}

export interface TvSendOptions {
    /**
     * Run once the TV is known, right before the queue leaves: the PC's own
     * player gives the account's place to the TV there — never when no TV
     * answered, nor when Hugo closes the choice of TVs.
     */
    readonly beforeStart?: () => unknown;
    /** The one of the queue that plays first (C272 a: the whole series goes). */
    readonly index?: number;
}

interface PendingChoice {
    readonly devices: readonly CastDeviceInfo[];
    readonly queue: readonly CastQueueItem[];
    readonly options: TvSendOptions;
}

/**
 * The way to the TV: the desktop app's own (its main process casts), or, on
 * the phone joined to the PC (C249 b), the PC through its server. A web page
 * joined to nothing has none. The phone's connection is known before the app
 * starts (`prepareSourceConnection` in main.ts), so this is chosen once.
 */
function tvTransport(): TvTransport | undefined {
    if (typeof window === 'undefined') return undefined;
    const bridge = window.electron;
    const castStart = bridge?.castStart;
    if (typeof castStart === 'function')
        return {
            castDiscover: async () => (await bridge?.castDiscover?.()) ?? [],
            castStart: (payload) => castStart(payload),
            castControl: async (command) => {
                await bridge?.castControl?.(command);
            },
            castState: async () => (await bridge?.castState?.()) ?? null,
            onCastStatus: (listener) =>
                bridge?.onCastStatus?.(listener) ?? (() => undefined),
        };
    if (!bridge && sourceConnection()?.instanceId)
        return createRemoteTvTransport({
            request: (request) =>
                import('./source-sync/source-api').then((api) =>
                    api.requestSourceServer(request)
                ),
            document: typeof document === 'undefined' ? undefined : document,
        });
    return undefined;
}

@Injectable({ providedIn: 'root' })
export class TvCastService {
    private readonly bridge = tvTransport();
    // Read when a word is said, never before: the services that follow the
    // TV (the players' list) are built where no translation is provided.
    private readonly injector = inject(Injector);
    private readonly barGate = inject(TvBarGate);

    /**
     * This page can reach a TV: the desktop app, or the phone joined to the
     * PC (C249 b); never a web page joined to nothing.
     */
    readonly available = !!this.bridge;
    /** What the TV does; null before anything was sent to it. */
    readonly status = signal<CastPlaybackStatus | null>(null);
    /** Looking for the TVs, or sending: the button waits. */
    readonly busy = signal(false);
    /** Several TVs answered: the bar asks which one. */
    readonly choices = signal<PendingChoice | null>(null);
    readonly active = computed(() => {
        const state = this.status()?.state;
        return !!state && state !== 'stopped' && state !== 'error';
    });
    /**
     * The provider's address the TV reads now, through this PC's relay: one
     * of this app's players for the account's places (« Compte plein », the
     * downloads' pause). Null when the TV plays nothing. Told by the TV's
     * status, so a page reloaded meanwhile still counts it.
     */
    readonly playingUrl = computed(() =>
        this.active() ? (this.status()?.streamUrl ?? null) : null
    );

    constructor() {
        const bridge = this.bridge;
        if (!bridge) return;
        const off = bridge.onCastStatus((status) => {
            this.status.set(status);
            if (this.active()) this.barGate.ask();
            if (status?.state === 'error' && status.error) {
                this.say(`CAST.STATUS_ERROR.${status.error}`, {
                    name: status.deviceName,
                });
            }
        });
        // A film sent before this page was (re)loaded keeps its bar.
        void bridge
            .castState()
            .then((status) => {
                if (!status || this.status()) return;
                this.status.set(status);
                if (this.active()) this.barGate.ask();
            })
            .catch(() => undefined);
        inject(DestroyRef).onDestroy(() => off());
    }

    /**
     * Hugo's click on « Sur la télé »: the TVs found on the home network are
     * listed in the bar, even a single one, and the queue goes to the one he
     * picks (`choose`); when none answers, he is told. Always false: nothing
     * leaves before the pick.
     */
    async sendToTv(
        queue: readonly CastQueueItem[],
        options: TvSendOptions = {}
    ): Promise<boolean> {
        const bridge = this.bridge;
        if (!bridge || queue.length === 0 || this.busy()) return false;
        this.busy.set(true);
        // The bar's code comes while the TVs are looked for: its list is there
        // as soon as they answer.
        this.barGate.ask();
        try {
            const devices = await bridge.castDiscover();
            if (devices.length === 0) {
                this.say('CAST.NONE_FOUND');
                return false;
            }
            // Always the list, even with one TV on (Hugo, 1 Dec. 2026 at
            // 15:07: « toujours avoir une liste disponible, même si il n'y a
            // qu'une seule télé d'allumée »): the film goes on his pick.
            this.choices.set({ devices, queue, options });
            return false;
        } catch (error) {
            this.sayFailure(error);
            return false;
        } finally {
            this.busy.set(false);
        }
    }

    /** Hugo picked one of several TVs. True once it took the queue. */
    async choose(device: CastDeviceInfo): Promise<boolean> {
        const pending = this.choices();
        this.choices.set(null);
        const bridge = this.bridge;
        if (!bridge || !pending || this.busy()) return false;
        this.busy.set(true);
        try {
            return await this.start(
                bridge,
                device,
                pending.queue,
                pending.options
            );
        } catch (error) {
            this.sayFailure(error);
            return false;
        } finally {
            this.busy.set(false);
        }
    }

    cancelChoice(): void {
        this.choices.set(null);
    }

    control(command: CastControl): void {
        const bridge = this.bridge;
        if (!bridge) return;
        void bridge.castControl(command).catch((error) => {
            // The phone is told when the PC is away; on the PC a click on a
            // TV that went is said by the TV's own status.
            if ((error as Error | undefined)?.message === TV_PC_AWAY)
                this.say('CAST.PC_AWAY');
        });
    }

    private async start(
        bridge: TvTransport,
        device: CastDeviceInfo,
        queue: readonly CastQueueItem[],
        options: TvSendOptions
    ): Promise<boolean> {
        await options.beforeStart?.();
        const result = await bridge.castStart({
            deviceId: device.id,
            queue: [...queue],
            ...(options.index ? { index: options.index } : {}),
        });
        if (result.ok) {
            this.say('CAST.SENT', { name: device.name });
            return true;
        }
        this.say(`CAST.START_ERROR.${result.reason}`, { name: device.name });
        return false;
    }

    /** The phone could not reach the PC, or the TV did not answer. */
    private sayFailure(error: unknown): void {
        this.say(
            (error as Error | undefined)?.message === TV_PC_AWAY
                ? 'CAST.PC_AWAY'
                : 'CAST.START_ERROR.no-device'
        );
    }

    private say(key: string, params?: Record<string, string>): void {
        const text = this.injector.get(TranslateService).instant(key, params);
        void this.injector
            .get(LazySnackBar)
            .open(text, undefined, { duration: 4000 });
    }
}
