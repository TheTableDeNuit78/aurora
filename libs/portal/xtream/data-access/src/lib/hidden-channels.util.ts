import {
    channelNameWithoutFrames,
    channelNameWithoutQuality,
} from '@iptvnator/shared/interfaces';
import {
    isLiveSectionTitle,
    type LiveSectionRow,
} from './live-section-titles.util';
import {
    liveTwinKey,
    liveTwinKeyOf,
    liveVersionName,
    liveVersionNameOf,
} from './live-twin-channels.util';

/**
 * « Masquer cette chaîne » (C704 A, Hugo, 25 Dec 2026 at 21:51): a channel
 * leaves Direct with all its versions at once — « FR - FRANCE 2 HD », « FHD »
 * and « HEVC » are one —, where the old app hid one exact name at a time
 * (`MediaCard.tsx:238`). It goes by its country and its name, as Direct's
 * versions are read (`liveVersionName`): « BE - FRANCE 2 » stays. Never by its
 * category: on Hugo's account (a copy of his base, 3 Dec 2026), 16 names
 * without a country are filed in several, all versions of one channel
 * (`notes/fenetre-3-travail/masquer-chaine/mesure-sans-pays.cjs`).
 *
 * The countries hidden for each name: a map of sets, so asking for a row
 * makes no string, 21 735 times over.
 */
export type HiddenChannels = ReadonlyMap<string, ReadonlySet<string>>;

/** A name that is only a quality (« |HD| ») goes by itself. */
function channelOf(name: string) {
    const { country, channel } = liveVersionName(name);
    return { country, channel: channel || liveTwinKey(name) };
}

/** What two names of one channel share; '' for a name with nothing to read. */
export function hiddenChannelKey(name: string): string {
    const { country, channel } = channelOf(name);
    return channel && `${country}|${channel}`;
}

/**
 * The name the settings list a hidden channel by: « FR - FRANCE 2 » for « FR -
 * FRANCE 2 FHD ◉ », as all its versions left with it. The whole name when the
 * shorter one would be read as another channel.
 */
export function hiddenChannelName(name: string): string {
    const bare = channelNameWithoutQuality(channelNameWithoutFrames(name));
    return hiddenChannelKey(bare) === hiddenChannelKey(name) ? bare : name;
}

export function hiddenChannelsOf(names: Iterable<string>): HiddenChannels {
    const channels = new Map<string, Set<string>>();
    for (const name of names) {
        const { country, channel } = channelOf(name);
        if (!channel) continue;
        const countries = channels.get(channel);
        if (countries) countries.add(country);
        else channels.set(channel, new Set([country]));
    }
    return channels;
}

/** The same channels: a film hidden must not read Direct's list again. */
export function sameHiddenChannels(
    left: HiddenChannels,
    right: HiddenChannels
): boolean {
    if (left === right) return true;
    if (left.size !== right.size) return false;
    for (const [channel, countries] of left) {
        const others = right.get(channel);
        if (others?.size !== countries.size) return false;
        for (const country of countries) if (!others.has(country)) return false;
    }
    return true;
}

/** Whether the row is a version of a channel hidden by hand. */
export function isChannelHidden(
    row: LiveSectionRow,
    channels: HiddenChannels
): boolean {
    if (!channels.size) return false;
    const { country, channel } = liveVersionNameOf(row);
    return (
        channels.get(channel || liveTwinKeyOf(row))?.has(country) === true &&
        !isLiveSectionTitle(row)
    );
}

/** Direct's rows without them. Nothing taken out: the same array back. */
export function withoutHiddenChannels<R extends readonly LiveSectionRow[]>(
    rows: R,
    channels: HiddenChannels
): R {
    if (!channels.size) return rows;
    const kept: readonly LiveSectionRow[] = rows.filter(
        (row) => !isChannelHidden(row, channels)
    );
    return kept.length === rows.length ? rows : (kept as R);
}
