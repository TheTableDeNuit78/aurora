import { LIVE_STREAM_ID_BASE } from './generators/live.generator.js';
import type { ScenarioConfig } from './scenarios.js';

/**
 * What a silent channel never sends, its connection left open:
 * - `segment`: its playlist answers and moves on, no segment ever does;
 * - `segment-bytes`: the same, each segment's headers sent, then no byte;
 * - `playlist`: its playlist itself;
 * - `stream`: its `.m3u8` is refused, its `.ts` opens and stays empty.
 */
export type SilentStep = 'segment' | 'segment-bytes' | 'playlist' | 'stream';

/**
 * The channels of `liveTwinFixture: 'silent-versions'`: a channel's FHD
 * version, taken first, goes silent, its HD version plays; the last one has
 * no other version.
 */
export const SILENT_VERSION_CHANNELS: readonly {
    readonly name: string;
    readonly guide: string;
    readonly muted: false;
    readonly silent?: SilentStep;
}[] = [
    {
        name: 'FR - TF1 FHD',
        guide: 'TF1.fr',
        muted: false,
        silent: 'segment',
    },
    { name: 'FR - TF1 HD', guide: 'TF1.fr', muted: false },
    {
        name: 'FR - FRANCE 2 FHD',
        guide: 'France2.fr',
        muted: false,
        silent: 'segment-bytes',
    },
    { name: 'FR - FRANCE 2 HD', guide: 'France2.fr', muted: false },
    {
        name: 'FR - M6 FHD',
        guide: 'M6.fr',
        muted: false,
        silent: 'playlist',
    },
    { name: 'FR - M6 HD', guide: 'M6.fr', muted: false },
    {
        name: 'FR - ARTE FHD',
        guide: 'Arte.fr',
        muted: false,
        silent: 'stream',
    },
    { name: 'FR - ARTE HD', guide: 'Arte.fr', muted: false },
    {
        name: 'FR - CANAL+ HD',
        guide: 'CanalPlus.fr',
        muted: false,
        silent: 'segment',
    },
];

/** What the channel `streamId` never sends; null when it plays. */
export function silentStepOf(streamId: string): SilentStep | null {
    return /^\d+$/u.test(streamId)
        ? (SILENT_VERSION_CHANNELS[Number(streamId) - LIVE_STREAM_ID_BASE]
              ?.silent ?? null)
        : null;
}

/** The account that sends them. */
export const SILENT_SCENARIOS: Record<string, ScenarioConfig> = {
    'muettes:muettes': {
        name: 'silent-channel-versions',
        description:
            'One channel category of 9: the FHD version of TF1, France 2, M6 and Arte leaves the player waiting, each at another step (segments, their bytes, the playlist, the `.ts`), its HD version loops a real MPEG-TS clip; « FR - CANAL+ HD », silent too, has no other version — DEFAUT-CHAINE-MUETTE-SANS-RELEVE',
        seed: 1752,
        categoryCount: { live: 1, vod: 1, series: 1 },
        itemsPerCategory: 9,
        seasonsPerSeries: 1,
        episodesPerSeason: 1,
        accountStatus: 'Active',
        expiryDate: '2099-12-31',
        downloadStreamFixture: 'looping-live',
        liveTwinFixture: 'silent-versions',
        // As `versions`.
        connections: { active: 0, max: 2 },
    },
};
