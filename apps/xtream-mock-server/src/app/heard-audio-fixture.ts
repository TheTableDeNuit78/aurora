import {
    generateSeriesInfo,
    type RawSeriesInfo,
    type RawSeriesItem,
} from './generators/series.generator.js';
import type { RawVodDetails } from './generators/vod.generator.js';
import { heardAudioTrack } from './scenario-fixtures.js';
import type { ScenarioConfig } from './scenarios.js';

/** A film sheet whose one audio track says its language (`audioFixture: 'heard'`, C142 a). */
export function withHeardAudio(
    scenario: ScenarioConfig,
    details: RawVodDetails
): RawVodDetails {
    if (Array.isArray(details.info)) return details;
    const track = heardAudioTrack(scenario, details.info.name);
    return track
        ? { ...details, info: { ...details.info, audio: track } }
        : details;
}

/** A series sheet whose episodes say their language, the same way. */
export function withHeardEpisodeAudio(
    scenario: ScenarioConfig,
    info: RawSeriesInfo
): RawSeriesInfo {
    if (scenario.audioFixture !== 'heard') return info;
    const episodes = Object.fromEntries(
        Object.entries(info.episodes).map(([season, list]) => [
            season,
            list.map((episode) => {
                const track = heardAudioTrack(scenario, episode.title);
                return track
                    ? { ...episode, info: { ...episode.info, audio: track } }
                    : episode;
            }),
        ])
    );
    return { ...info, episodes };
}

/** `generateSeriesInfo` with the scenario's seasons and episodes, heard the same way. */
export function scenarioSeriesInfo(
    scenario: ScenarioConfig,
    series: RawSeriesItem
): RawSeriesInfo {
    return withHeardEpisodeAudio(
        scenario,
        generateSeriesInfo(
            series,
            scenario.seasonsPerSeries,
            scenario.episodesPerSeason
        )
    );
}
