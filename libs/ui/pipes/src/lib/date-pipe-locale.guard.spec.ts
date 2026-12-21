import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * No LOCALE_ID is provided, so a bare `| date` formats in en-US: month and
 * day names stay English when the app is in French, and a language switch
 * never re-renders them (DatePipe is pure). Every `| date` that writes a name
 * passes the shown language as its third argument — `injectDateLocale()` from
 * `@iptvnator/services`, or the EPG guide's `currentLocale()`. Formats made of
 * digits only (`HH:mm`, `HH:mm:ss`) read the same in every language.
 */
const SOURCE_ROOTS = ['apps', 'libs'].map((root) => join(process.cwd(), root));
const DATE_PIPE = /\|\s*date\b((?:\s*:\s*(?:'[^']*'|"[^"]*"|[^:}|)"]+))*)/g;
// Digits only: hours, minutes, seconds, the day of the month (d, dd), the
// month as a number (M, MM — never MMM, its name), the year, and their
// separators (3R-GARDE-DATES-CHIFFRES-F5: « dd/MM/yyyy HH:mm » was flagged).
const DIGITS_ONLY = /^'(?:[Hhmsdy:./\s-]|M{1,2}(?!M)|a)+'$/;

/** `line format` of each `| date` that writes a name without the language. */
function datesWithoutLocale(source: string): string[] {
    const found: string[] = [];
    for (const match of source.matchAll(DATE_PIPE)) {
        const args = match[1]
            .split(/\s*:\s*(?=(?:[^']*'[^']*')*[^']*$)/)
            .map((arg) => arg.trim())
            .filter(Boolean);
        const format = args[0] ?? '(default mediumDate)';
        if (args.length >= 3 || DIGITS_ONLY.test(format)) {
            continue;
        }
        const line = source.slice(0, match.index).split('\n').length;
        found.push(`${line} ${format}`);
    }
    return found;
}

function productionSources(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
            return [];
        }
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            return productionSources(path);
        }
        return /\.(html|ts)$/.test(entry.name) &&
            !/\.(spec|test|e2e)\.ts$/.test(entry.name)
            ? [path]
            : [];
    });
}

describe('date pipe locale guard', () => {
    it('flags names without the language and lets the localized and digit-only ones pass', () => {
        expect(
            datesWithoutLocale(
                [
                    "{{ a | date: 'medium' }}",
                    "{{ b | date: 'd MMM, HH:mm' : '' : dateLocale() }}",
                    "{{ c | date: 'HH:mm' }}",
                    '{{ d | date }}',
                    "{{ (e | date: 'longDate') }}",
                    "{{ f | date: 'EEE' : 'UTC' }}",
                    "{{ g | date: 'shortTime' : '' : currentLocale() }}",
                    "{{ h | date: 'HH:mm:ss' }}",
                    "{{ i | date: 'dd/MM/yyyy HH:mm' }}",
                    "{{ j | date: 'd MMM y' }}",
                    "{{ k | date: 'MMMM' }}",
                    "{{ l | date: 'd-M-yy' }}",
                ].join('\n')
            )
        ).toEqual([
            "1 'medium'",
            '4 (default mediumDate)',
            "5 'longDate'",
            "6 'EEE'",
            "10 'd MMM y'",
            "11 'MMMM'",
        ]);
    });

    it('finds every date pipe of the app with the language it is shown in', () => {
        const offenders = SOURCE_ROOTS.flatMap(productionSources).flatMap(
            (file) => {
                const source = readFileSync(file, 'utf8');
                if (!source.includes('date')) {
                    return [];
                }
                const name = relative(process.cwd(), file).replace(/\\/g, '/');
                return datesWithoutLocale(source).map(
                    (found) => `${name}:${found}`
                );
            }
        );

        expect(offenders).toEqual([]);
    });
});
