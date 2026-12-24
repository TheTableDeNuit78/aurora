import { inject, Injectable } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
} from '@iptvnator/shared/interfaces';
import {
    XtreamApiService,
    XtreamCredentials,
    XtreamRequestOptions,
} from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

@Injectable({ providedIn: 'root' })
export class XtreamFullEpgService {
    private readonly api = inject(XtreamApiService);
    private readonly xmltv = inject(XtreamXmltvFallbackService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);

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
            try {
                const mapping = await window.electron?.getEpgMapping?.(
                    buildXtreamEpgMappingKey(id, streamId)
                );
                const mapped = mapping?.epgChannelId?.trim();
                if (mapped) {
                    epgChannelId = mapped;
                    guideStreamId = streamId;
                }
            } catch {
                // Keep the provider's EPG identifier if mapping lookup fails.
            }
        }

        const items = await this.xmltv.resolveCurrentEpg({
            epgChannelId,
            preferUploaded,
            signal: options.signal,
            meanwhile,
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
