import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
} from '@iptvnator/shared/interfaces';
import type { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

/**
 * Per-stream metadata supplied at enqueue time. The `epgChannelId` is the
 * key used to look the channel up in the locally-parsed XMLTV when the
 * Xtream provider returns no programs for that stream.
 */
export interface EpgQueueEntry {
    streamId: number;
    epgChannelId?: string | null;
    /** Owning playlist — required to resolve manual EPG mappings. */
    playlistId?: string | null;
    /**
     * Idea 44: the version of the channel whose guide this one shows, having
     * none of its own; the provider is asked for that stream's instead. A
     * guide tied by hand to the channel itself goes first.
     */
    guideStreamId?: number | null;
}

const logger = createLogger('EpgQueueService');

/**
 * Pure XMLTV batch fetch. Runs the IPC and returns the result, by guide id,
 * without the queue's shared state: the await stays out of its commit path,
 * so an older overlapping request cannot pollute it after a newer one has
 * already committed.
 */
export async function programmesOnThisPc(
    fallbackService: Pick<
        XtreamXmltvFallbackService,
        'getCurrentProgramsBatch'
    >,
    entries: ReadonlyArray<EpgQueueEntry>
): Promise<ReadonlyMap<string, EpgItem>> {
    const ids = new Set<string>();
    for (const { epgChannelId } of entries) {
        const id = epgChannelId?.trim();
        if (id) ids.add(id);
    }
    if (ids.size === 0) return new Map();
    return new Map(
        Object.entries(await fallbackService.getCurrentProgramsBatch([...ids]))
    );
}

export function programmeOf(
    { epgChannelId }: EpgQueueEntry,
    programmes: ReadonlyMap<string, EpgItem>
): EpgItem | undefined {
    return programmes.get(epgChannelId?.trim() ?? '');
}

/**
 * Whose turn comes first at the provider: the rows showing nothing, those
 * with a guide to their name ahead — for the others it has most often
 * nothing to say —, then the rows that show this PC's programme, which most
 * answers only confirm.
 */
export function askedFirst(
    ids: Iterable<number>,
    entries: ReadonlyArray<EpgQueueEntry>,
    showing: ReadonlySet<number>
): number[] {
    const named = new Set(
        entries
            .filter(({ epgChannelId }) => epgChannelId?.trim())
            .map(({ streamId }) => streamId)
    );
    const turn = (id: number): number =>
        showing.has(id) ? 2 : named.has(id) ? 0 : 1;
    return [...ids].sort((a, b) => turn(a) - turn(b));
}

/**
 * Resolve manual EPG mappings for the queued entries.
 *
 * The user may have opened the mapping dialog (right-click → "Map EPG")
 * from any channel list; the stored key is the playlist-scoped Xtream
 * key, which does not match the provider's epg_channel_id, so the batch
 * IPC handler's resolveChannelIds() would miss it.  We resolve here,
 * upfront, so the XMLTV batch call later uses the *mapped* epgChannelId
 * — the actual EPG channel that carries the XMLTV data. A mapping also
 * supplies an epgChannelId to entries whose provider did not send one.
 */
export async function resolveManualMappings(
    entries: EpgQueueEntry[]
): Promise<void> {
    const getEpgMappingsBatch =
        typeof window.electron?.getEpgMappingsBatch === 'function'
            ? window.electron.getEpgMappingsBatch
            : null;
    if (!getEpgMappingsBatch) {
        return;
    }

    const keyByStreamId = new Map<number, string>();
    for (const entry of entries) {
        if (!entry.playlistId) continue;
        keyByStreamId.set(
            entry.streamId,
            buildXtreamEpgMappingKey(entry.playlistId, entry.streamId)
        );
    }
    if (keyByStreamId.size === 0) {
        return;
    }

    try {
        // One IPC round-trip for the whole viewport — a per-entry
        // lookup would put O(N) IPC calls on every scroll event.
        const mappings = await getEpgMappingsBatch([...keyByStreamId.values()]);
        for (const entry of entries) {
            const key = keyByStreamId.get(entry.streamId);
            const mapped = key ? mappings[key]?.trim() : undefined;
            if (mapped) {
                logger.info(
                    `Mapped stream ${entry.streamId}: ${entry.epgChannelId ?? '(none)'} → ${mapped}`
                );
                entry.epgChannelId = mapped;
                entry.guideStreamId = null;
            }
        }
    } catch {
        // Mapping lookup failure is non-fatal; keep the original
        // epgChannelId values and proceed.
    }
}
