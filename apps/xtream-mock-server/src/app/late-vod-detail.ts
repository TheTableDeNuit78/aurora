import type { RawVodDetails } from './generators/vod.generator.js';
import type { ScenarioConfig } from './scenarios.js';

/**
 * `empty-then-full` (Aurora, C139 a, Hugo, 25 Nov 2026 at 15:52): a film's
 * first get_vod_info answers without a sheet, as a provider that has not
 * built it yet; the next one answers its real detail — what « Réessayer » on
 * the film's sheet fetches. The first answer is kept in the shared detail
 * cache and marked here, so `/reset` (resetAll, resetAccount) brings every
 * film back to its first answer.
 */
const firstAnswers = new WeakSet<RawVodDetails>();

/** A kept answer that the next request replaces with the real detail. */
export function isLateVodDetailFirst(kept: RawVodDetails): boolean {
    return firstAnswers.has(kept);
}

/**
 * The first answer of a film of an `empty-then-full` portal, kept in
 * `cache`; `null` for any other portal, or once the film was asked.
 */
export function lateVodDetailFirst(
    scenario: Pick<ScenarioConfig, 'vodDetailsFixture'>,
    cache: Map<string, RawVodDetails>,
    key: string
): RawVodDetails | null {
    if (scenario.vodDetailsFixture !== 'empty-then-full' || cache.has(key)) {
        return null;
    }
    const answer: RawVodDetails = { info: [] };
    firstAnswers.add(answer);
    cache.set(key, answer);
    return answer;
}
