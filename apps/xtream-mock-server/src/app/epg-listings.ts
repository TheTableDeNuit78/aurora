import {
    generateClockAlignedEpgListings,
    generateEpgListings,
    RawEpgListing,
} from './generators/live.generator.js';
import { seedForItem } from './generators/stable-draw.js';
import type { ScenarioConfig } from './scenarios.js';

/**
 * One channel's guide for a portal. Drawn from the item's seed on the first
 * request and kept, except the `clock-aligned` one, laid out on the clock at
 * every request and never kept: a guide kept from the first request would
 * leave its programme on air behind within 3 h 35. Its titles are the same
 * each time (the same seed).
 */
export function epgListingsFor(
    scenario: Pick<ScenarioConfig, 'epgFixture' | 'seed'>,
    kept: Map<number, RawEpgListing[]>,
    streamId: number
): RawEpgListing[] {
    if (scenario.epgFixture === 'clock-aligned') {
        seedForItem(scenario.seed, streamId);
        return generateClockAlignedEpgListings(streamId, Date.now());
    }
    let listings = kept.get(streamId);
    if (!listings) {
        seedForItem(scenario.seed, streamId);
        listings = generateEpgListings(streamId);
        kept.set(streamId, listings);
    }
    return listings;
}
