/**
 * Unicode's language names in one language (« fr » → « français »; in
 * English « French »), through the ES2020 `Intl.DisplayNames`, typed here:
 * the web app compiles with the ES2018 library (`apps/web/tsconfig.json`),
 * while every engine the app runs in (Electron's Chromium, Node) has it — as
 * `content-language.util.ts` and `country-short-name.ts` do for their own
 * uses. Null when the engine lacks it or `locale` is not a language tag; the
 * namer answers `undefined` for a code it cannot name (« xx », « 12 »:
 * `of` throws a RangeError on a malformed code).
 */
export function languageDisplayNames(
    locale: string
): ((code: string) => string | undefined) | null {
    const DisplayNames = (
        Intl as unknown as {
            DisplayNames?: new (
                locales: string[],
                options: { type: 'language'; fallback: 'none' }
            ) => { of(code: string): string | undefined };
        }
    ).DisplayNames;
    if (!DisplayNames) {
        return null;
    }
    let names: { of(code: string): string | undefined };
    try {
        names = new DisplayNames([locale], {
            type: 'language',
            fallback: 'none',
        });
    } catch {
        return null;
    }
    return (code) => {
        try {
            return names.of(code) || undefined;
        } catch {
            return undefined;
        }
    };
}
