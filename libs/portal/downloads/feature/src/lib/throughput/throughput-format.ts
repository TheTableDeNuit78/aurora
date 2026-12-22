import { oneDecimalFormat } from '@iptvnator/services';

/**
 * How the downloads screen writes its rates and times, as the
 * validated mock-up Telechargements-B: « 8,4 Mo/s », « 67 Mb/s »,
 * « reste 3 min 48 ». Its sizes are the ones of the whole app (`byte-amount.ts`
 * of `@iptvnator/services`).
 */

export type FormattedDuration =
    | {
          readonly kind: 'hours';
          readonly hours: number;
          readonly minutes: string;
      }
    | {
          readonly kind: 'minutes';
          readonly minutes: number;
          readonly seconds: string;
      }
    | { readonly kind: 'seconds'; readonly seconds: number };

/**
 * Megabits per second, the unit of internet plans (1 Mb = 10^6 bits): whole
 * from 10 up ("67"), one decimal below ("4,2").
 */
export function formatMegabits(
    bytesPerSecond: number,
    language: string
): string {
    const megabits =
        Number.isFinite(bytesPerSecond) && bytesPerSecond > 0
            ? (bytesPerSecond * 8) / 1_000_000
            : 0;
    return oneDecimalFormat(language).format(
        megabits >= 10 ? Math.round(megabits) : megabits
    );
}

/**
 * A time left: « 1 h 12 », « 1 h 05 », « 3 min 48 », « 45 s ». Seconds are rounded up,
 * so a last byte still to come never reads "0 s".
 */
export function formatRemaining(seconds: number): FormattedDuration {
    const whole =
        Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
    if (whole >= 3600) {
        return {
            kind: 'hours',
            hours: Math.floor(whole / 3600),
            minutes: String(Math.floor((whole % 3600) / 60)).padStart(2, '0'),
        };
    }
    if (whole >= 60) {
        return {
            kind: 'minutes',
            minutes: Math.floor(whole / 60),
            seconds: String(whole % 60).padStart(2, '0'),
        };
    }
    return { kind: 'seconds', seconds: whole };
}
