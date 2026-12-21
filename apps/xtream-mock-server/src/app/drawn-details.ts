import { seedForItem } from './generators/stable-draw.js';
import type {
    RawSeriesInfo,
    RawSeriesItem,
} from './generators/series.generator.js';
import {
    generateVodDetails,
    type RawVodDetails,
    type RawVodStream,
} from './generators/vod.generator.js';
import { scenarioSeriesInfo, withHeardAudio } from './heard-audio-fixture.js';
import type { ScenarioConfig } from './scenarios.js';

// A detail drawn on demand draws from its own seed (C146 c): the same film,
// series or channel always gets the same sheet, after a reset too, whatever
// was asked before.

/** A film's sheet, drawn from the film's own seed. */
export function drawnVodDetails(
    scenario: ScenarioConfig,
    stream: RawVodStream
): RawVodDetails {
    seedForItem(scenario.seed, stream.stream_id);
    return withHeardAudio(scenario, generateVodDetails(stream));
}

/** A series' sheet, drawn from the series' own seed. */
export function drawnSeriesInfo(
    scenario: ScenarioConfig,
    series: RawSeriesItem
): RawSeriesInfo {
    seedForItem(scenario.seed, series.series_id);
    return scenarioSeriesInfo(scenario, series);
}
