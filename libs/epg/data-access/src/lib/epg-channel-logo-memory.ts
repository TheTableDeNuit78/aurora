import type { EpgChannelMetadata } from '@iptvnator/shared/interfaces';

const NO_LOGOS: ReadonlyMap<string, string> = new Map();

/**
 * The channel logos the guides gave last, by the guides asked: what a page
 * opened again shows while it asks, never an answer
 * (5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4).
 */
export class EpgChannelLogoMemory {
    private readonly logos = new Map<string, Map<string, string>>();

    /**
     * Call it as the question leaves, and hand the answer to what it returns:
     * one asked before the last `clear()` goes to a map nobody reads any more.
     */
    asking(
        guides: string
    ): (answer: Map<string, EpgChannelMetadata | null>) => void {
        const kept = this.logos.get(guides) ?? new Map<string, string>();
        this.logos.set(guides, kept);
        return (answer) => {
            for (const [channelId, channel] of answer) {
                const logo = channel?.iconUrl?.trim();
                if (logo) {
                    kept.set(channelId, logo);
                } else {
                    kept.delete(channelId);
                }
            }
        };
    }

    last(guides: string): ReadonlyMap<string, string> {
        return this.logos.get(guides) ?? NO_LOGOS;
    }

    clear(): void {
        this.logos.clear();
    }
}
