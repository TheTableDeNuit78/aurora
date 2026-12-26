import { join, parse } from 'node:path';
import { SUBTITLE_EXTENSIONS } from '../../events/database/download-subtitles-record';

export interface SubtitleOnDisk {
    readonly path: string;
    /** « fr », « pt-BR », when its name says it. */
    readonly language?: string;
    /** Only the lines said in another language than the film's. */
    readonly forced: boolean;
}

/** Said after the film's name, beside the language. */
const NOT_A_LANGUAGE: ReadonlySet<string> = new Set([
    'cc',
    'default',
    'forced',
    'foreign',
    'full',
    'sdh',
    'sub',
    'subs',
    'vo',
]);
const FORCED: ReadonlySet<string> = new Set(['forced', 'foreign']);

/** Those written in full, or the French way; Windows knows the codes. */
const LANGUAGE_WORDS: Readonly<Record<string, string>> = {
    arabic: 'ar',
    english: 'en',
    francais: 'fr',
    français: 'fr',
    french: 'fr',
    german: 'de',
    italian: 'it',
    portuguese: 'pt',
    spanish: 'es',
    vf: 'fr',
    vff: 'fr',
    vfq: 'fr',
    vostfr: 'fr',
};

const languageNames = new Intl.DisplayNames(['en'], {
    fallback: 'none',
    type: 'language',
});

/**
 * The subtitles beside each video: its whole name, then what they are, as
 * Jellyfin and our own downloads write them (« Film.fr.srt », « Film.fr2.srt »,
 * « Film.en.forced.srt »). « Film.Extended.srt » is that of « Film.Extended »,
 * not of « Film »: the longest name wins.
 */
export function subtitlesByVideo(
    dir: string,
    videos: readonly string[],
    beside: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly SubtitleOnDisk[]> {
    const byVideo = new Map<string, SubtitleOnDisk[]>();
    const names = videos
        .map((video) => ({ base: parse(video).name.toLowerCase(), video }))
        .sort((a, b) => b.base.length - a.base.length);
    for (const [key, name] of beside) {
        const { ext, name: base } = parse(key);
        if (!SUBTITLE_EXTENSIONS.has(ext.slice(1))) continue;
        // The pictures of a DVD's subtitles, which only a few players read.
        if (ext === '.sub' && beside.has(`${base}.idx`)) continue;
        const owner = names.find(
            (video) => base === video.base || base.startsWith(`${video.base}.`)
        );
        if (!owner) continue;
        const words = base.slice(owner.base.length + 1).split('.');
        const language = languageIn(words);
        byVideo.set(owner.video, [
            ...(byVideo.get(owner.video) ?? []),
            {
                forced: words.some((word) => FORCED.has(word)),
                path: join(dir, name),
                ...(language ? { language } : {}),
            },
        ]);
    }
    return byVideo;
}

function languageIn(words: readonly string[]): string | undefined {
    for (const word of words) {
        const code = word.replace(/\d+$/, '').replace(/_/g, '-');
        if (NOT_A_LANGUAGE.has(code)) continue;
        const known = LANGUAGE_WORDS[code];
        if (known) return known;
        if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(code)) continue;
        try {
            const [language] = Intl.getCanonicalLocales(code);
            if (languageNames.of(language)) return language;
        } catch {
            // Not one.
        }
    }
    return undefined;
}
