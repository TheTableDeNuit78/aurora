/**
 * How the downloads screen writes its rates, sizes and times, as the
 * validated mock-up Telechargements-B: « 8,4 Mo/s », « 67 Mb/s »,
 * « 1,2 Go sur 3,1 Go », « reste 3 min 48 ». The numbers follow the language
 * (a decimal comma in French); the unit names come from the translations.
 */

/** The byte units, 1 KB = 1024 B like the sizes of IPTVnator's queue. */
export type ByteUnit = 'B' | 'KB' | 'MB' | 'GB' | 'TB';

export interface FormattedAmount {
    /** The number, written in the language: "8,4". */
    readonly value: string;
    readonly unit: ByteUnit;
}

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

const BYTE_UNITS: readonly ByteUnit[] = ['B', 'KB', 'MB', 'GB', 'TB'];

const numberFormats = new Map<string, Intl.NumberFormat>();

/** One decimal at most ("8,4", "35,2", "512"), cached per language. */
function oneDecimal(language: string): Intl.NumberFormat {
    let format = numberFormats.get(language);
    if (!format) {
        try {
            format = new Intl.NumberFormat(language, {
                maximumFractionDigits: 1,
            });
        } catch {
            // An unknown tag: the default locale still writes a number.
            format = new Intl.NumberFormat(undefined, {
                maximumFractionDigits: 1,
            });
        }
        numberFormats.set(language, format);
    }
    return format;
}

/** A size or a rate in its unit: 8.4 MiB → { "8,4", "MB" }. */
export function formatByteAmount(
    bytes: number | undefined,
    language: string
): FormattedAmount {
    if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
        return { value: oneDecimal(language).format(0), unit: 'B' };
    }
    const index = Math.min(
        BYTE_UNITS.length - 1,
        Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024)))
    );
    let value = Math.round((bytes / 1024 ** index) * 10) / 10;
    let unit = index;
    // 1023.96 KB rounds to "1024 KB": write it "1 MB".
    if (value >= 1024 && unit < BYTE_UNITS.length - 1) {
        value = Math.round((value / 1024) * 10) / 10;
        unit += 1;
    }
    return {
        value: oneDecimal(language).format(value),
        unit: BYTE_UNITS[unit],
    };
}

/**
 * The part received, in the unit of the total once it shows there
 * (mock-up: « 0,4 Go sur 2,6 Go », not « 409,6 Mo sur 2,6 Go »); below a
 * tenth of that unit, in its own (« 12 Mo sur 2,6 Go »).
 */
export function formatByteAmountLike(
    bytes: number | undefined,
    like: ByteUnit,
    language: string
): FormattedAmount {
    const own = formatByteAmount(bytes, language);
    const index = BYTE_UNITS.indexOf(like);
    if (
        bytes === undefined ||
        BYTE_UNITS.indexOf(own.unit) >= index ||
        !Number.isFinite(bytes) ||
        bytes <= 0
    ) {
        return own;
    }
    const value = Math.round((bytes / 1024 ** index) * 10) / 10;
    return value >= 0.1
        ? { value: oneDecimal(language).format(value), unit: like }
        : own;
}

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
    return oneDecimal(language).format(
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
