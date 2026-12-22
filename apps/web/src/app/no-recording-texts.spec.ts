import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The recordings left Aurora (C125, Hugo, 24 Nov 2026 at 18:32: « si on peut
 * totalement la supprimer »), and their texts with them: the recording folder
 * of the Settings, the player's record button and its notices, the guide's
 * « Schedule recording », the Downloads' recordings list, chip, badge and
 * detail, the « Recordings » tab, the native folder picker. No key and no
 * English text speaks of a recording any more.
 */
// Found as french-tu.spec.ts finds them: from the workspace root, as Nx runs
// the tests, or from apps/web.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'en.json'))) ??
    candidates[0];

/**
 * Kept by Hugo (C222-2 a, 30 Nov 2026 at 03:55): deleting a download from the
 * disk still refuses a file that an old recording, still listed in the kept
 * recordings table (C127 a), points to — and says why.
 */
const KEPT_BY_HUGO = new Set([
    'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SHARED_PATH',
]);

function flatten(
    value: unknown,
    prefix = '',
    out = new Map<string, string>()
): Map<string, string> {
    if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            flatten(child, prefix ? `${prefix}.${key}` : key, out);
        }
    } else {
        out.set(prefix, String(value));
    }
    return out;
}

function texts(language: 'en' | 'fr'): Map<string, string> {
    return flatten(
        JSON.parse(readFileSync(join(directory, `${language}.json`), 'utf8'))
    );
}

describe('Aurora keeps no recording texts (C125)', () => {
    it.each(['en', 'fr'] as const)(
        'has no recording key in %s.json',
        (language) => {
            const recordingKeys = [...texts(language).keys()].filter((key) =>
                /RECORDING|SCHEDULE_FAILED|SCHEDULED_TAG|EMBEDDED_MPV\.PLAYER\.SAVED_TO$|DOWNLOADS\.STATUS\.INTERRUPTED$/.test(
                    key
                )
            );
            expect(recordingKeys).toEqual([]);
        }
    );

    it('has no English text about a recording, but the one Hugo kept', () => {
        const recordingTexts = [...texts('en')]
            .filter(([key]) => !KEPT_BY_HUGO.has(key))
            .filter(([, text]) => /\brecord(ing|ings|ed)?\b/i.test(text))
            // The best download rate is the « record » of Downloads; a Stalker
            // portal « has already recorded a device ID »; the import counts
            // local « records ».
            .filter(
                ([key]) =>
                    !/^DOWNLOADS\.THROUGHPUT\.|DEVICE_ID_PINNED_WARNING$|COUNT_RECORDS_(ONE|MANY)$|XTREAM_REFRESH_PROGRESS$|REMOVE_DIALOG\.DELETING_PLAYLIST$/.test(
                        key
                    )
            )
            .map(([key]) => key);
        expect(recordingTexts).toEqual([]);
        expect([...KEPT_BY_HUGO].every((key) => texts('en').has(key))).toBe(
            true
        );
    });
});
