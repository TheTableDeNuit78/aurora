import { inject, Injectable } from '@angular/core';
import {
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';

type ElectronEpgBridge = {
    getChannelPrograms?: (
        channelId: string,
        options: { rejectOnError: boolean }
    ) => Promise<EpgProgram[]>;
    getCurrentProgramsBatch?: (
        channelIds: string[],
        options?: { nowMs?: number }
    ) => Promise<Record<string, EpgProgram | null>>;
    getEpgProgramCoverage?: (window: {
        channelIds: string[];
        fromMs: number;
        toMs: number;
    }) => Promise<string[]>;
    getEpgProgramsForChannels?: (window: {
        channelIds: string[];
        fromMs: number;
        toMs: number;
    }) => Promise<Record<string, EpgProgram[]>>;
};

/** Ids per coverage request, as the guide's own: the bridge drops those past 2,000. */
const COVERAGE_IDS_PER_REQUEST = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class XtreamXmltvFallbackService {
    private readonly logger = createLogger('XtreamXmltvFallback');
    private readonly settingsStore = inject(SettingsStore);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly preferences = inject(EpgPreferencesService);

    /**
     * `DataService.isElectron` is intentionally not consulted here: it
     * checks `window.process?.type`, which contextBridge isolation hides
     * from the renderer. Each method below gates on the specific bridge
     * function it needs, so a partial preload (e.g. `getChannelPrograms`
     * present but `getCurrentProgramsBatch` missing) only disables the
     * affected path.
     */
    private get bridge(): ElectronEpgBridge | null {
        if (typeof window === 'undefined') return null;
        const candidate = (
            window as unknown as { electron?: ElectronEpgBridge }
        ).electron;
        return candidate ?? null;
    }

    /**
     * Returns the full schedule for a channel from local XMLTV, mapped into
     * the `EpgItem` shape the Xtream UI consumes. Returns `[]` when nothing
     * is found or the bridge function is unavailable.
     */
    async getProgramsForChannel(
        epgChannelId: string | null | undefined
    ): Promise<EpgItem[]> {
        if (!this.preferences.enabled()) return [];
        const revision = this.sources.revision();
        const id = (epgChannelId ?? '').trim();
        if (!id) return [];

        const fn = this.bridge?.getChannelPrograms;
        if (typeof fn !== 'function') return [];

        const programs = await fn.call(this.bridge, id, {
            rejectOnError: true,
        });
        if (revision !== this.sources.revision()) return [];
        return programs.map((p) => mapEpgProgramToEpgItem(p, id));
    }

    async getCurrentProgramsBatch(
        epgChannelIds: ReadonlyArray<string | null | undefined>
    ): Promise<Record<string, EpgItem>> {
        if (!this.preferences.enabled()) return {};
        const revision = this.sources.revision();
        const fn = this.bridge?.getCurrentProgramsBatch;
        if (typeof fn !== 'function') return {};

        const ids = Array.from(
            new Set(
                epgChannelIds
                    .map((id) => (id ?? '').trim())
                    .filter((id): id is string => id.length > 0)
            )
        );
        if (ids.length === 0) return {};

        try {
            // "Now" in the provider's EPG clock (`epg-display-offset.util.ts`,
            // clock form), like every other current-programme lookup.
            const rows = await fn.call(this.bridge, ids, {
                nowMs: epgProviderClockMs(
                    Date.now(),
                    this.settingsStore.resolvedEpgOffsetMinutes()
                ),
            });
            if (revision !== this.sources.revision()) return {};
            const out: Record<string, EpgItem> = {};
            for (const id of ids) {
                const row = rows?.[id];
                if (row) {
                    out[id] = mapEpgProgramToEpgItem(row, id);
                }
            }
            return out;
        } catch (error) {
            this.logger.error(
                'Failed to load XMLTV current-programs batch',
                error
            );
            return {};
        }
    }

    /**
     * Which of these guide ids have a programme on this PC in the next 24
     * hours, in one request for them all. Empty when nothing can tell: it
     * says what to read first, never what a channel has.
     */
    async idsOnThisPc(
        epgChannelIds: ReadonlyArray<string | null | undefined>
    ): Promise<ReadonlySet<string>> {
        const found = new Set<string>();
        const fn = this.bridge?.getEpgProgramCoverage;
        if (!this.preferences.enabled() || typeof fn !== 'function')
            return found;

        const ids = distinctIds(epgChannelIds);
        const fromMs = Date.now();
        try {
            for (
                let start = 0;
                start < ids.length;
                start += COVERAGE_IDS_PER_REQUEST
            ) {
                const covered = await fn.call(this.bridge, {
                    channelIds: ids.slice(
                        start,
                        start + COVERAGE_IDS_PER_REQUEST
                    ),
                    fromMs,
                    toMs: fromMs + DAY_MS,
                });
                for (const id of covered) found.add(id);
            }
        } catch (error) {
            this.logger.error('Failed to read the XMLTV coverage', error);
        }
        return found;
    }

    /**
     * The programmes this PC has of these guide ids between two hours of the
     * provider's clock, in one request for them all (the bridge takes 100).
     * An id without any is absent; empty when nothing can tell.
     */
    async getProgramsForChannels(
        epgChannelIds: ReadonlyArray<string | null | undefined>,
        window: { fromMs: number; toMs: number }
    ): Promise<ReadonlyMap<string, EpgItem[]>> {
        const found = new Map<string, EpgItem[]>();
        const ids = distinctIds(epgChannelIds);
        const fn = this.bridge?.getEpgProgramsForChannels;
        if (!this.preferences.enabled() || typeof fn !== 'function')
            return found;
        if (!ids.length) return found;
        const revision = this.sources.revision();
        try {
            const rows = await fn.call(this.bridge, {
                channelIds: ids,
                ...window,
            });
            if (revision !== this.sources.revision()) return found;
            for (const id of ids) {
                const programs = rows[id] ?? [];
                const items = programs.map((p) =>
                    mapEpgProgramToEpgItem(p, id)
                );
                if (items.length) found.set(id, items);
            }
        } catch (error) {
            this.logger.error('Failed to read the XMLTV schedules', error);
        }
        return found;
    }

    /**
     * Resolve EPG for a single channel under the user's source-priority
     * setting. The Xtream provider's call is supplied by the caller via
     * `fetchProvider` so this service stays unaware of credentials. When
     * `preferUploaded` is true and XMLTV has data, the provider is not
     * called at all.
     *
     * `meanwhile` is given this PC's programmes while the provider, asked
     * first, has not answered yet: 1 ms here against about 100 there
     * (5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5). What is returned is unchanged.
     *
     * `known`: this PC's programmes, when they are read already.
     */
    async resolveCurrentEpg(args: {
        epgChannelId: string | null | undefined;
        preferUploaded: boolean;
        fetchProvider: () => Promise<EpgItem[]>;
        signal?: AbortSignal;
        meanwhile?: (programs: EpgItem[]) => void;
        known?: EpgItem[] | null;
    }): Promise<EpgItem[]> {
        args.signal?.throwIfAborted();
        const id = (args.epgChannelId ?? '').trim();

        if (!id) return args.fetchProvider();
        // One read of this PC, shown in the meantime or as the fallback.
        let read = args.known ? Promise.resolve(args.known) : undefined;
        const readXmltv = () => {
            args.signal?.throwIfAborted();
            return (read ??= this.getProgramsForChannel(id));
        };
        const { meanwhile } = args;
        const askProvider = () => {
            const asked = args.fetchProvider();
            if (!meanwhile) return asked;
            let answered = false;
            readXmltv().then(
                (programs) => {
                    if (!answered && programs.length && !args.signal?.aborted)
                        meanwhile(programs);
                },
                // The fallback reports it, if it ever comes to that.
                () => undefined
            );
            return asked.finally(() => (answered = true));
        };

        const primary = args.preferUploaded ? readXmltv : askProvider;
        const fallback = args.preferUploaded ? args.fetchProvider : readXmltv;

        try {
            const programs = await primary();
            if (programs.length) return programs;
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError')
                throw error;
            const programs = await fallback();
            if (!programs.length) throw error;
            return programs;
        }
        return fallback();
    }
}

function distinctIds(ids: ReadonlyArray<string | null | undefined>): string[] {
    return Array.from(new Set(ids.map((id) => (id ?? '').trim()))).filter(
        (id) => id.length > 0
    );
}

function mapEpgProgramToEpgItem(
    program: EpgProgram,
    channelId: string
): EpgItem {
    const startMs = program.startTimestamp
        ? program.startTimestamp * 1000
        : Date.parse(program.start);
    const stopMs = program.stopTimestamp
        ? program.stopTimestamp * 1000
        : Date.parse(program.stop);
    const startTimestamp = Number.isFinite(startMs)
        ? Math.floor(startMs / 1000)
        : 0;
    const stopTimestamp = Number.isFinite(stopMs)
        ? Math.floor(stopMs / 1000)
        : 0;

    return {
        id: `${channelId}|${program.start}`,
        epg_id: '',
        title: program.title ?? '',
        lang: '',
        start: program.start,
        end: program.stop,
        stop: program.stop,
        description: program.desc ?? '',
        channel_id: channelId,
        start_timestamp: String(startTimestamp),
        stop_timestamp: String(stopTimestamp),
    };
}
