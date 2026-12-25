import { inject, Injectable } from '@angular/core';
import {
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
} from '@iptvnator/shared/interfaces';
import { merge } from 'rxjs';
import { type EpgQueueEntry, resolveManualMappings } from './epg-queue-this-pc';
import {
    XtreamApiService,
    XtreamCredentials,
    XtreamRequestOptions,
} from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

/** A channel's programmes on this PC, read before its click. */
interface ReadAhead {
    readonly playlistId: string;
    readonly streamId: number;
    /** The guide they come from, one tied by hand to the channel included. */
    readonly guideId: string;
    readonly programs: EpgItem[];
}

@Injectable({ providedIn: 'root' })
export class XtreamFullEpgService {
    private readonly api = inject(XtreamApiService);
    private readonly xmltv = inject(XtreamXmltvFallbackService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);
    private ahead: ReadAhead | null = null;
    private aheadTurn = 0;

    constructor() {
        // The guides on this PC are others: what was read ahead is of before.
        const { changed$, edited$, imported$ } = inject(
            EpgSourceSettingsService
        );
        merge(changed$, edited$, imported$).subscribe(() => {
            this.aheadTurn += 1;
            this.ahead = null;
        });
    }

    /**
     * Reads the programmes this PC has of a channel about to be opened, its
     * provider never asked: its first image shows them, where it showed an
     * empty ribbon first (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8).
     * Only the last channel asked for is kept.
     */
    async readAhead(
        playlistId: string,
        streamId: number,
        epgChannelId: string | null
    ): Promise<void> {
        const turn = ++this.aheadTurn;
        const guideId =
            (await this.tiedByHand(playlistId, streamId)) ??
            (epgChannelId ?? '').trim();
        try {
            const programs = await this.xmltv.getProgramsForChannel(guideId);
            if (turn !== this.aheadTurn) return;
            this.ahead = { playlistId, streamId, guideId, programs };
        } catch {
            // The click reads it again, and tells what fails.
        }
    }

    /** What {@link readAhead} found for this channel; `null` for any other. */
    knownAhead(
        playlistId: string | undefined,
        streamId: number
    ): EpgItem[] | null {
        const { ahead } = this;
        return ahead?.playlistId === playlistId && ahead?.streamId === streamId
            ? ahead.programs
            : null;
    }

    /** The guide tied by hand to this channel, if there is one. */
    private async tiedByHand(
        playlistId: string,
        streamId: number
    ): Promise<string | undefined> {
        if (!this.runtime.supportsEpgMapping) return undefined;
        try {
            const mapping = await window.electron?.getEpgMapping?.(
                buildXtreamEpgMappingKey(playlistId, streamId)
            );
            return mapping?.epgChannelId?.trim() || undefined;
        } catch {
            // The provider's own guide identifier, then.
            return undefined;
        }
    }

    /**
     * The guide ids this PC answers for without the provider, and so at once.
     * `null` while the provider's guide comes first: it is asked for them all.
     */
    answeredHere(
        epgChannelIds: ReadonlyArray<string | null | undefined>
    ): Promise<ReadonlySet<string>> | null {
        return this.settings.preferUploadedEpgOverXtream?.()
            ? this.xmltv.idsOnThisPc(epgChannelIds)
            : null;
    }

    /**
     * The programmes this PC has of these channels between two hours of the
     * provider's clock, by stream id: one reading for them all, the provider
     * never asked. A guide tied by hand to a channel goes first, as in
     * {@link load}.
     */
    async schedulesHere(
        channels: readonly EpgQueueEntry[],
        window: { fromMs: number; toMs: number }
    ): Promise<ReadonlyMap<number, EpgItem[]>> {
        const entries = channels.map((channel) => ({ ...channel }));
        if (this.runtime.supportsEpgMapping)
            await resolveManualMappings(entries);
        const read = await this.xmltv.getProgramsForChannels(
            entries.map(({ epgChannelId }) => epgChannelId),
            window
        );
        const found = new Map<number, EpgItem[]>();
        for (const { streamId, epgChannelId } of entries) {
            const items = read.get(epgChannelId?.trim() ?? '');
            if (items) found.set(streamId, items);
        }
        return found;
    }

    async load(
        { id, ...credentials }: XtreamCredentials & { id?: string },
        streamId: number,
        epgChannelId: string | null,
        {
            unpaced,
            meanwhile,
            guideStreamId = streamId,
            ...options
        }: Pick<XtreamRequestOptions, 'signal' | 'sessionId'> & {
            /** Called once read, when the provider was not asked. */
            unpaced?: () => void;
            /** Given this PC's programmes, read before the provider answers. */
            meanwhile?: (programs: EpgItem[]) => void;
            /**
             * Idea 44: the version of the channel whose guide is read, this
             * one having none of its own. A guide tied by hand to
             * `streamId` goes first.
             */
            guideStreamId?: number;
        } = {}
    ): Promise<EpgItem[]> {
        options.signal?.throwIfAborted();
        let asked = false;
        const preferUploaded =
            this.settings.preferUploadedEpgOverXtream?.() ?? false;
        if (this.runtime.supportsEpgMapping && id) {
            const mapped = await this.tiedByHand(id, streamId);
            if (mapped) {
                epgChannelId = mapped;
                guideStreamId = streamId;
            }
        }
        const known =
            this.ahead?.guideId === epgChannelId?.trim()
                ? this.knownAhead(id, streamId)
                : null;

        const items = await this.xmltv.resolveCurrentEpg({
            epgChannelId,
            preferUploaded,
            signal: options.signal,
            meanwhile,
            known,
            fetchProvider: () => {
                asked = true;
                return this.api.getFullEpg(credentials, guideStreamId, {
                    ...options,
                    suppressErrorLog: true,
                });
            },
        });
        if (!asked) unpaced?.();
        return items;
    }
}
