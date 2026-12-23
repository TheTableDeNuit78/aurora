import { Injectable, signal } from '@angular/core';

/** What a channel sent the last time it was watched here. */
export interface SeenQuality {
    /** « 1080p », « 4K »: the picture's own size, not the channel's name. */
    readonly quality: string;
    /** Its images per second; null when they could not be told. */
    readonly frameRate: number | null;
}

/** On this device only: it comes back by itself, a channel at a time. */
export const SEEN_QUALITY_STORAGE_KEY = 'aurora-live-seen-quality';
/** Past this, the channels seen the longest ago go. */
export const MAX_SEEN_QUALITIES = 2000;

type Saved = readonly [channel: string, quality: string, rate: number | null];

const keyOf = (playlistId: string, channelId: number) =>
    `${playlistId}:${channelId}`;

function readSeen(): Map<string, SeenQuality> {
    try {
        const saved = JSON.parse(
            localStorage.getItem(SEEN_QUALITY_STORAGE_KEY) ?? '[]'
        ) as readonly Saved[];
        return new Map(
            saved
                .filter(([, quality]) => typeof quality === 'string')
                .map(([channel, quality, rate]) => [
                    channel,
                    {
                        quality,
                        frameRate: typeof rate === 'number' ? rate : null,
                    },
                ])
        );
    } catch {
        return new Map();
    }
}

/**
 * Idea 50 (« à côté d'une chaîne déjà regardée, ce qu'elle envoie
 * vraiment »): the picture each live channel showed when it played here, by
 * account and channel number, so that the list tells the good one of five
 * « FHD ». Only what was watched is known: no channel is ever opened for it.
 *
 * With the page that reads it: the store's library is loaded at startup.
 */
@Injectable({ providedIn: 'root' })
export class XtreamSeenQualityService {
    private readonly seen =
        signal<ReadonlyMap<string, SeenQuality>>(readSeen());

    /** Null for a channel never watched here. */
    of(playlistId: string, channelId: number): SeenQuality | null {
        return this.seen().get(keyOf(playlistId, channelId)) ?? null;
    }

    note(playlistId: string, channelId: number, now: SeenQuality): void {
        const key = keyOf(playlistId, channelId);
        const before = this.seen().get(key);
        // The rate read last time still stands when this one told none.
        const frameRate =
            now.frameRate ??
            (before?.quality === now.quality ? before.frameRate : null);
        const next = new Map(this.seen());
        next.delete(key);
        next.set(key, { quality: now.quality, frameRate });
        for (const oldest of next.keys()) {
            if (next.size <= MAX_SEEN_QUALITIES) break;
            next.delete(oldest);
        }
        this.seen.set(next);
        try {
            const saved: Saved[] = [...next].map(([channel, was]) => [
                channel,
                was.quality,
                was.frameRate,
            ]);
            localStorage.setItem(
                SEEN_QUALITY_STORAGE_KEY,
                JSON.stringify(saved)
            );
        } catch {
            // A storage that refuses keeps them for the session only.
        }
    }
}
