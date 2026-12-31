import { computed, inject, Injectable, signal } from '@angular/core';
import {
    downloadsOnPhone,
    DownloadsService,
    DownloadSpeedTestService,
} from '@iptvnator/services';
import {
    isXtreamAccountPlaylist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { PlayingAnywhereService } from '@iptvnator/ui/playback/playing-anywhere';
import { AccountFactsService } from './account-facts.service';

/** One account's « Débit »: being read, its rate, or why there is none. */
export type ServerSpeed =
    | { readonly kind: 'running' }
    | { readonly kind: 'done'; readonly bytesPerSecond: number }
    | {
          readonly kind: 'none';
          /** `full`: every place of the account is taken right now. */
          readonly reason: 'full' | 'nothing-to-test' | 'failed';
      };

/**
 * « Mesurer » (4-19): how fast one account's server sends, read for 12 s at
 * most and 40 MB at most — Electron's « Tester le débit », on a film of the
 * account's catalogue when it finished no download. One account at a time,
 * never while something plays or downloads, here or on the phone: an account
 * with one place would be cut. The account is read again first, so a place
 * someone else holds is never pressed either.
 */
@Injectable({ providedIn: 'root' })
export class ServerSpeedService {
    private readonly downloads = inject(DownloadsService);
    private readonly tests = inject(DownloadSpeedTestService);
    private readonly playing = inject(PlayingAnywhereService);
    private readonly facts = inject(AccountFactsService);
    private readonly speeds = signal<ReadonlyMap<string, ServerSpeed>>(
        new Map()
    );

    /** Electron reads the file: a browser page or a phone cannot. */
    readonly available = computed(
        () => this.downloads.isAvailable() && !downloadsOnPhone()
    );

    /** One measure at a time, whatever the account. */
    readonly running = computed(() =>
        [...this.speeds().values()].some(({ kind }) => kind === 'running')
    );

    /** Something plays or downloads: no measure now. */
    readonly busy = computed(
        () =>
            this.playing.playingNow().length > 0 ||
            this.downloads
                .downloads()
                .some(({ status }) => status === 'downloading')
    );

    speedOf(account: PlaylistMeta): ServerSpeed | null {
        return this.speeds().get(account._id) ?? null;
    }

    async measure(account: PlaylistMeta): Promise<void> {
        if (
            !this.available() ||
            this.running() ||
            this.busy() ||
            !isXtreamAccountPlaylist(account)
        ) {
            return;
        }
        this.set(account, { kind: 'running' });
        let speed: ServerSpeed = { kind: 'none', reason: 'failed' };
        try {
            speed = await this.read(account);
        } finally {
            this.set(account, speed);
        }
    }

    /** He leaves the page, perhaps for a film: its place is freed at once. */
    stop(): void {
        if (this.running()) this.tests.cancel();
    }

    private async read(account: PlaylistMeta): Promise<ServerSpeed> {
        await this.facts.read([account], { fresh: true });
        const { connections } = this.facts.factsOf(account);
        if (
            connections &&
            connections.max > 0 &&
            connections.active >= connections.max
        ) {
            return { kind: 'none', reason: 'full' };
        }
        // A player that started during that read keeps its place.
        if (this.busy()) return { kind: 'none', reason: 'full' };
        const result = await this.tests.run(account._id, { orCatalogue: true });
        if (!result.ok) return { kind: 'none', reason: result.reason };
        return {
            kind: 'done',
            bytesPerSecond:
                result.seconds > 0 ? result.bytes / result.seconds : 0,
        };
    }

    private set(account: PlaylistMeta, speed: ServerSpeed): void {
        this.speeds.update((map) => new Map(map).set(account._id, speed));
    }
}
