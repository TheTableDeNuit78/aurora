/**
 * How the app writes a size: « 8,4 Mo », « 1,2 Go sur 3,1 Go ». The number
 * follows the language (a decimal comma in French); the unit names come from
 * the translations (DOWNLOADS.THROUGHPUT.UNIT). A whole text at once:
 * `injectByteSizeText`.
 */

/** The byte units, 1 KB = 1024 B like the sizes of IPTVnator's queue. */
export type ByteUnit = 'B' | 'KB' | 'MB' | 'GB' | 'TB';

export interface FormattedAmount {
    /** The number, written in the language: "8,4". */
    readonly value: string;
    readonly unit: ByteUnit;
}

const BYTE_UNITS: readonly ByteUnit[] = ['B', 'KB', 'MB', 'GB', 'TB'];

const numberFormats = new Map<string, Intl.NumberFormat>();

/** One decimal at most ("8,4", "35,2", "512"), cached per language. */
export function oneDecimalFormat(language: string): Intl.NumberFormat {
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
        return { value: oneDecimalFormat(language).format(0), unit: 'B' };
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
        value: oneDecimalFormat(language).format(value),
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
        ? { value: oneDecimalFormat(language).format(value), unit: like }
        : own;
}
