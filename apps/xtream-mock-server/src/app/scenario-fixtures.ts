// What a scenario changes in the generated catalogue: its category names, its
// titles' language tags, its series' dates. Without any of these options the
// generated data passes through unchanged.
import {
    LIVE_STREAM_ID_BASE,
    type RawLiveStream,
} from './generators/live.generator.js';
import type { RawSeriesItem } from './generators/series.generator.js';
import type { RawVodStream } from './generators/vod.generator.js';
import { PREFIXED_CATEGORY_NAMES, ScenarioConfig } from './scenarios.js';
import { SILENT_VERSION_CHANNELS } from './silent-channels.js';

/**
 * Renames the generated categories of `type` as the scenario's
 * {@link ScenarioConfig.categoryFixture} asks; without one they keep their
 * names.
 */
export function applyCategoryFixture<T extends { category_name: string }>(
    scenario: ScenarioConfig,
    type: 'live' | 'vod' | 'series',
    categories: T[]
): T[] {
    if (scenario.categoryFixture === 'scroll' && type === 'live') {
        return categories.map((category, index) => ({
            ...category,
            // Coprime step permutes names independently of provider/SQLite IDs.
            category_name: `${index % 4 === 0 ? 'Visible' : 'Hidden'} ${String(
                (index * 137) % categories.length
            ).padStart(3, '0')}`,
        }));
    }
    const heardNames = HEARD_CATEGORY_NAMES[type];
    if (scenario.audioFixture === 'heard' && heardNames) {
        return categories.map((category, index) => ({
            ...category,
            category_name: heardNames[index] ?? category.category_name,
        }));
    }
    if (scenario.categoryFixture === 'prefixed') {
        return categories.map((category, index) => ({
            ...category,
            category_name:
                PREFIXED_CATEGORY_NAMES[index % PREFIXED_CATEGORY_NAMES.length],
        }));
    }
    return categories;
}

/**
 * `audioFixture: 'heard'` (C142 a): a shown category, then one hidden for its
 * language. Its titles' sheets say French for half of them.
 */
const HEARD_CATEGORY_NAMES: Partial<
    Record<'live' | 'vod' | 'series', string[]>
> = {
    vod: ['VOD - ACTION', 'VOD - DOCUMENTAIRE [NL]'],
    series: ['SERIES - DRAME', 'SERIES - KRIMI [DE]'],
};

/** The hidden category's titles, in order, and the language their sheet gives. */
export const HEARD_FILMS: ReadonlyArray<readonly [string, string]> = [
    ['NL - De Synthetische Stad', 'dut'],
    ['NL - Les Fantômes du Polder', 'fre'],
    ['NL - Synthetische Dijken', 'dut'],
    ['NL - La Maison Synthétique', 'fre'],
];
export const HEARD_SERIES: ReadonlyArray<readonly [string, string]> = [
    ['DE - Synthetischer Tatort', 'ger'],
    ['DE - La Brigade Synthétique', 'fre'],
    ['DE - Synthetische Wache', 'ger'],
    ['DE - Les Nuits Synthétiques', 'fre'],
];

/** The second category's titles get the names above (the generators file them in order). */
function withHeardNames<T extends { name: string }>(
    scenario: ScenarioConfig,
    items: T[],
    names: ReadonlyArray<readonly [string, string]>
): T[] {
    if (scenario.audioFixture !== 'heard') return items;
    const first = scenario.itemsPerCategory;
    return items.map((item, index) =>
        index >= first && names[index - first]
            ? { ...item, name: names[index - first][0] }
            : item
    );
}

/** The one audio track a sheet lists for this title, as ffprobe gives it; none when unknown. */
export function heardAudioTrack(
    scenario: ScenarioConfig,
    title: string
): { index: number; codec_name: string; tags: { language: string } } | null {
    if (scenario.audioFixture !== 'heard') return null;
    const language = [...HEARD_FILMS, ...HEARD_SERIES].find(
        ([name]) => title === name || title.startsWith(`${name} S`)
    )?.[1];
    return language
        ? { index: 1, codec_name: 'aac', tags: { language } }
        : null;
}

/** `YYYY-MM-DD` → epoch seconds, the way real panels send `last_modified`. */
function withEpochLastModified(items: RawSeriesItem[]): RawSeriesItem[] {
    return items.map((item) => ({
        ...item,
        last_modified: String(
            Math.floor(Date.parse(item.last_modified) / 1000)
        ),
    }));
}

/** Title `index` added `index + 1` hours ago, in epoch seconds (`addedFixture`). */
function freshAt(index: number): string {
    return String(Math.floor(Date.now() / 1000) - (index + 1) * 3600);
}

/** One title in three "FR - ", the others "DE - " (`languageFixture: 'mixed'`). */
function withLanguageTags<T extends { name: string }>(items: T[]): T[] {
    return items.map((item, index) => ({
        ...item,
        name: `${index % 3 === 0 ? 'FR' : 'DE'} - ${item.name}`,
    }));
}

/** The first three films again, as « FHD VOSTFR » copies of their own ids. */
function withCopies(items: RawVodStream[]): RawVodStream[] {
    const copies = items.slice(0, 3).map((item, index) => ({
        ...item,
        num: items.length + index + 1,
        stream_id: item.stream_id + 900_000,
        name: `${item.name} FHD VOSTFR`,
    }));
    return [...items, ...copies];
}

/** Tags written small closing the first three films (`qualityFixture`). */
const LOWERCASE_TAGS = [' vostfr', ' 4k hdr', ' hd multi'];

function withLowercaseTags(items: RawVodStream[]): RawVodStream[] {
    return items.map((item, index) => ({
        ...item,
        name: `${item.name}${LOWERCASE_TAGS[index] ?? ''}`,
    }));
}

/** The first titles' names with `countryFixture: 'closing'` (D798). */
const CLOSING_COUNTRY_FILMS = [
    'FR - Love Island (US) (2019)',
    'FR - Love Island (GB) (2019)',
    'FR - Wild Cards (CA) (2024)',
];
const CLOSING_COUNTRY_SERIES = [
    'FR - Shameless (US)',
    'FR - Shameless',
    'FR - Ghosts (GB)',
];

/**
 * The first channels': two TF1 their country tells apart, a Gulli it does
 * not (D798), then Quebec at the end, written out, and said by the tag
 * already (D820).
 */
const CLOSING_COUNTRY_CHANNELS = [
    'FR - TF1 (FR)',
    'FR - TF1 (BE)',
    'FR - Gulli (FR)',
    'FR - TVA QC',
    'CAFR | Noovo (QC)',
];

function withClosingCountries<T extends { name: string }>(
    items: T[],
    names: readonly string[]
): T[] {
    return items.map((item, index) => ({
        ...item,
        name: names[index] ?? item.name,
    }));
}

/**
 * The channels of `liveTwinFixture: 'twins'`, two categories of four: three
 * « FR - FRANCE 2 » (two in the first category, one in the second), two
 * « FR - TF1 » (one in each), and a « CANAL+ » whose HD and 4K are not twins
 * (idea 3) but two versions, filed apart, only the 4K with a replay (idea
 * 44), as RMC STORY on Hugo's account.
 */
const TWIN_CHANNELS = [
    'FR - FRANCE 2',
    'FR - TF1',
    'FR - FRANCE 2',
    'FR - CANAL+ HD',
    'FR - FRANCE 2',
    'FR - CANAL+ 4K',
    'FR - M6',
    'FR - TF1',
];

/**
 * The channels of `liveFrameFixture: 'frames'`, two categories of four, as
 * Hugo's provider writes them (idea 7): a section title at the head of each
 * block, with no guide nor archive; a framed title that has a guide (a
 * channel: it stays); marks at one end; and « CAFR - LCN HD » sent with and
 * without its « ◉ ».
 */
const FRAMED_CHANNELS: readonly {
    readonly name: string;
    readonly guide: boolean;
}[] = [
    { name: '##### GENERAL #####', guide: false },
    { name: 'FR - TF1 FHD ◉', guide: true },
    { name: 'FR - FRANCE 2', guide: true },
    { name: 'FR| DISNEY+ 5 - ', guide: true },
    { name: '##### SPORT #####', guide: false },
    { name: '##### LIVE EVENT #####', guide: true },
    { name: 'CAFR - LCN HD ◉', guide: true },
    { name: 'CAFR - LCN HD', guide: true },
];

function withFrames(items: RawLiveStream[]): RawLiveStream[] {
    return items.map((item, index) => {
        const framed = FRAMED_CHANNELS[index];
        if (!framed) return item;
        return framed.guide
            ? { ...item, name: framed.name, epg_channel_id: `frames-${index}` }
            : {
                  ...item,
                  name: framed.name,
                  epg_channel_id: '',
                  tv_archive: 0,
                  tv_archive_duration: 0,
              };
    });
}

/**
 * The channels of `liveTwinFixture: 'versions'`, one category of six, as
 * Hugo's provider names one channel's versions (C235 b, C236 a): France 2 in
 * two qualities on one guide, Boomerang in two countries on two guides. The
 * `muted` ones answer 200 without a byte.
 */
interface VersionChannel {
    readonly name: string;
    readonly guide: string;
    readonly muted: boolean;
}

const VERSION_CHANNELS: readonly VersionChannel[] = [
    { name: 'FR - FRANCE 2 FHD ◉', guide: 'France2.fr', muted: true },
    { name: 'CH - BOOMERANG HD', guide: 'Boomerang.ch', muted: true },
    { name: 'FR - TF1 HD', guide: 'TF1.fr', muted: false },
    { name: 'FR - FRANCE 2 HD', guide: 'France2.fr', muted: false },
    { name: 'BE - BOOMERANG HD', guide: 'Boomerang.be', muted: false },
    { name: 'FR - M6 HD', guide: 'M6.fr', muted: false },
];

/**
 * `liveTwinFixture: 'french-guide'` (C330 b): Belgium's France 2 and
 * Télétoon+ answer 200 without a byte, each on a guide France's rows carry —
 * France 2 under its own name, Télétoon an hour later only (« +1 »), as on
 * Hugo's account (3 Dec 2026).
 */
const FRENCH_GUIDE_CHANNELS: readonly VersionChannel[] = [
    { name: 'BE - FRANCE 2 HD', guide: 'France2.fr', muted: true },
    { name: 'BE - TELETOON+ HD', guide: 'teletoonplus.fr', muted: true },
    { name: 'FR - TF1 HD', guide: 'TF1.fr', muted: false },
    { name: 'FR - FRANCE 2 HD', guide: 'France2.fr', muted: false },
    { name: 'FR - TÉLÉTOON +1 HD', guide: 'teletoonplus.fr', muted: false },
    { name: 'FR - M6 HD', guide: 'M6.fr', muted: false },
];

/**
 * `liveTwinFixture: 'dead-twins'` (3R-JUMELLES-MORTES-WARN): one channel sent
 * twice under one name, both answering 200 without a byte, as « FR: SOCCER
 * PPV 132 » on Hugo's account (5 Dec 2026).
 */
const DEAD_TWIN_CHANNELS: readonly VersionChannel[] = [
    { name: 'FR - BEIN SPORTS 1 HD', guide: 'beINSports1.fr', muted: true },
    { name: 'FR - BEIN SPORTS 1 HD', guide: 'beINSports1.fr', muted: true },
    { name: 'FR - TF1 HD', guide: 'TF1.fr', muted: false },
    { name: 'FR - FRANCE 2 HD', guide: 'France2.fr', muted: false },
    { name: 'FR - FRANCE 3 HD', guide: 'France3.fr', muted: false },
    { name: 'FR - M6 HD', guide: 'M6.fr', muted: false },
];

const VERSION_FIXTURES: Readonly<
    Record<string, readonly VersionChannel[] | undefined>
> = {
    versions: VERSION_CHANNELS,
    'french-guide': FRENCH_GUIDE_CHANNELS,
    'dead-twins': DEAD_TWIN_CHANNELS,
    'silent-versions': SILENT_VERSION_CHANNELS,
};

const versionChannelsOf = (scenario: ScenarioConfig) =>
    (scenario.liveTwinFixture && VERSION_FIXTURES[scenario.liveTwinFixture]) ||
    null;

function withVersions(
    items: RawLiveStream[],
    channels: readonly VersionChannel[]
): RawLiveStream[] {
    return items.map((item, index) => {
        const version = channels[index];
        return version
            ? { ...item, name: version.name, epg_channel_id: version.guide }
            : item;
    });
}

/**
 * With `liveTwinFixture: 'twins'`, the first channel's own stream is down
 * (`streamId` as the stream routes read it), its twins' streams answer.
 */
export function isStoppedTwinStream(
    scenario: ScenarioConfig,
    streamId: string
): boolean {
    return (
        scenario.liveTwinFixture === 'twins' &&
        streamId === String(LIVE_STREAM_ID_BASE)
    );
}

/**
 * With `liveTwinFixture: 'versions'`, `'french-guide'` or `'dead-twins'`, the versions whose
 * provider answers without a byte (`streamId` as the stream routes read it).
 */
export function isMutedVersionStream(
    scenario: ScenarioConfig,
    streamId: string
): boolean {
    const channels = versionChannelsOf(scenario);
    return (
        !!channels &&
        /^\d+$/u.test(streamId) &&
        channels[Number(streamId) - LIVE_STREAM_ID_BASE]?.muted === true
    );
}

/**
 * The scenario's channels: named after a country with
 * `countryFixture: 'closing'`, sent twice under one name with
 * `liveTwinFixture: 'twins'`, framed with `liveFrameFixture: 'frames'`.
 */
export function applyLiveFixture(
    scenario: ScenarioConfig,
    items: RawLiveStream[]
): RawLiveStream[] {
    if (scenario.liveTwinFixture === 'twins')
        return withClosingCountries(items, TWIN_CHANNELS).map((item) =>
            item.name === 'FR - CANAL+ HD'
                ? { ...item, tv_archive: 0, tv_archive_duration: 0 }
                : item
        );
    const versions = versionChannelsOf(scenario);
    if (versions) return withVersions(items, versions);
    if (scenario.liveFrameFixture === 'frames') return withFrames(items);
    return scenario.countryFixture === 'closing'
        ? withClosingCountries(items, CLOSING_COUNTRY_CHANNELS)
        : items;
}

/**
 * The scenario's films: language-tagged with `languageFixture: 'mixed'`,
 * repeated with `duplicateFixture: 'copies'`, closed with small tags with
 * `qualityFixture: 'lowercase'`, named after a country with
 * `countryFixture: 'closing'`, added these last hours with
 * `addedFixture: 'fresh'`.
 */
export function applyVodFixture(
    scenario: ScenarioConfig,
    items: RawVodStream[]
): RawVodStream[] {
    const dated =
        scenario.addedFixture === 'fresh'
            ? items.map((item, index) => ({ ...item, added: freshAt(index) }))
            : items;
    const tagged = withHeardNames(
        scenario,
        scenario.languageFixture === 'mixed' ? withLanguageTags(dated) : dated,
        HEARD_FILMS
    );
    const copied =
        scenario.duplicateFixture === 'copies' ? withCopies(tagged) : tagged;
    const closed =
        scenario.qualityFixture === 'lowercase'
            ? withLowercaseTags(copied)
            : copied;
    return scenario.countryFixture === 'closing'
        ? withClosingCountries(closed, CLOSING_COUNTRY_FILMS)
        : closed;
}

/**
 * The scenario's series: dated in epoch seconds with
 * `seriesLastModified: 'epoch'`, then language-tagged with
 * `languageFixture: 'mixed'`, named after a country with
 * `countryFixture: 'closing'`; or dated these last hours with
 * `addedFixture: 'fresh'`.
 */
export function applySeriesFixture(
    scenario: ScenarioConfig,
    items: RawSeriesItem[]
): RawSeriesItem[] {
    const dated =
        scenario.addedFixture === 'fresh'
            ? items.map((item, index) => ({
                  ...item,
                  last_modified: freshAt(index),
              }))
            : scenario.seriesLastModified === 'epoch'
              ? withEpochLastModified(items)
              : items;
    const tagged = withHeardNames(
        scenario,
        scenario.languageFixture === 'mixed' ? withLanguageTags(dated) : dated,
        HEARD_SERIES
    );
    return scenario.countryFixture === 'closing'
        ? withClosingCountries(tagged, CLOSING_COUNTRY_SERIES)
        : tagged;
}
