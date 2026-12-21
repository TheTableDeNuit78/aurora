import { readProviderRating } from '@iptvnator/shared/interfaces';
import { formatDurationLabel } from './playback-progress';

/** A translation key and its values, as `TranslateService.instant` takes them. */
export interface ChipLabel {
    readonly key: string;
    readonly params: Readonly<Record<string, number | string>>;
}

/**
 * The note of the old sheet's « ★ 7.4 » chip: one decimal. A zero or a
 * provider stand-in (« N/A », « - ») is no rating, as `readProviderRating`
 * reads it; a value that is not a number stays as the provider wrote it.
 */
export function ratingChipLabel(value: unknown): string | null {
    const text = readProviderRating(value);
    if (text === undefined) {
        return null;
    }
    const rating = Number(text.replace(',', '.'));
    return Number.isFinite(rating) ? rating.toFixed(1) : text;
}

/**
 * The old sheet's duration chip: « 1 h 52 » or « 54 min ». The minutes are
 * rounded once, by `formatDurationLabel` (so 7 199 s is « 2 h 00 », never
 * « 1 h 60 »), then written on two digits after an hour.
 */
export function durationChipLabel(
    totalSeconds: number | null | undefined
): ChipLabel | null {
    const label = formatDurationLabel(totalSeconds);
    if (label?.key !== 'PORTALS.DETAIL.DURATION_HOURS_MINUTES') {
        return label;
    }
    return {
        key: 'PORTALS.DETAIL.DURATION_CHIP_HOURS_MINUTES',
        params: {
            hours: label.params['hours'],
            minutes: String(label.params['minutes']).padStart(2, '0'),
        },
    };
}
