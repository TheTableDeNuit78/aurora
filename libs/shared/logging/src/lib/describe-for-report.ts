import { redactSensitiveData } from './redact-sensitive-data';

/**
 * IDEE-199 (« Un journal des erreurs, gardé sur ton PC », Hugo's choice of
 * 22 Dec 2026): what an error says, in words he can paste in a conversation —
 * no address, no account, no password, no title he watches. When in doubt a
 * text is hidden: a cause less readable costs one question, a title or a
 * password said cannot be taken back.
 *
 * Said twice, it says the same: the page puts its errors in words, and the
 * main process hides again whatever it writes.
 */

const TEXT = '[texte]';
const SERVER = '[serveur]';

/** Frames kept of an error's stack: past these, always the same machinery. */
const MAX_FRAMES = 8;
const MAX_KEYS = 12;
const MAX_CAUSES = 3;
const MAX_LINE_LENGTH = 600;
/** Read of a line, and of a text: past these, hiding would hold the app. */
const MAX_READ_LENGTH = 1_000;
const MAX_LINES = 40;

/** What an object may say in words; everything else in it is hidden. */
const SPOKEN_KEYS = new Set([
    'action',
    'code',
    'kind',
    'method',
    'operation',
    'phase',
    'reason',
    'status',
    'statusText',
    'type',
]);

/** Whole sites the app names itself: which one failed says the cause. */
const KNOWN_SITES =
    /(?:^|\.)(?:themoviedb\.org|tmdb\.org|googleapis\.com|youtube\.com|firebaseio\.com|firebasedatabase\.app)$/i;

const TOP_LEVEL =
    'com|net|org|tv|info|xyz|me|io|cc|co|fr|be|ch|uk|de|es|it|nl|ru|eu|us|ca|online|site|club|pro|live|top|vip|store|shop|ws|biz|pw|to|fun|cloud|host|space|website|stream|app|dev|link|one|world|digital';

/** Never the end of anything in the app's own code. */
const FILM_ENDS =
    'mkv|mp4|m4v|avi|mov|wmv|m2ts|mts|mpe?g|webm|flv|divx|asf|vob|rmvb|ogv|3g[p2]|m4s|mpd|m3u8?|mp3|m4a|aac|aiff|alac|ape|flac|og[ag]|opus|wav|wma|srt|vtt|ssa|sup|idx|xmltv';
/**
 * Said by the downloads alone: `e.sub`, `fs.rm`, `file.ts` are code elsewhere.
 * With the others, every end the app downloads (`DOWNLOAD_MEDIA_EXTENSIONS`):
 * `download-media-boundary.spec.ts` holds the two lists together.
 */
const DOWNLOAD_ENDS = `${FILM_ENDS}|ts|rm|ass|sub|part`;
const FILM_FILE_END = new RegExp(`\\.(?:${DOWNLOAD_ENDS})\\b`, 'i');

/** `[DownloadsService]`: who speaks, given alone before the sentence. */
const SCOPE = /^\[[\w :-]+\]$/;

/** The arguments of a `console.error` or `console.warn`, in words. */
export function describeForReport(args: readonly unknown[]): string {
    const sentence = typeof args[0] === 'string' && SCOPE.test(args[0]) ? 1 : 0;
    const said = args.map((value, index) =>
        typeof value === 'string'
            ? index <= sentence || saysAFailure(value)
                ? value
                : TEXT
            : describeValue(value, MAX_CAUSES)
    );
    return hideForReport(said.join(' '));
}

/** A text already in words, everything personal in it hidden. */
export function hideForReport(text: string): string {
    const lines = text
        .replace(/\r/g, '')
        // The database names every value of the write it failed.
        .replace(/\bparams: [\s\S]*?(?=\n\s+at |$)/g, `params: ${TEXT}`)
        .split('\n');
    const said = hideQuotesAcross(lines.slice(0, MAX_LINES).map(shorten)).map(
        hideInLine
    );
    return [...said, ...(lines.length > MAX_LINES ? ['…'] : [])].join('\n');
}

function shorten(line: string): string {
    if (line.length <= MAX_READ_LENGTH) return line;
    const end = line.lastIndexOf(' ', MAX_READ_LENGTH);
    // A film's file cut before its end would pass for plain words.
    return end <= 0 || FILM_FILE_END.test(line.slice(end))
        ? TEXT
        : `${line.slice(0, end)}…`;
}

/**
 * A quote opened on a line and closed on another: `JSON.parse` cites what it
 * received, its line breaks too. The stack is code: nothing is quoted there.
 */
function hideQuotesAcross(lines: string[]): string[] {
    let open = false;
    return lines.map((line) => {
        if (/^\s+at /.test(line)) {
            open = false;
            return line;
        }
        const wasOpen = open;
        // An odd number of marks: one of them has its other half elsewhere.
        const turns = line.split('"').length % 2 === 0;
        if (turns) open = !open;
        if (!wasOpen)
            return turns ? `${line.slice(0, line.indexOf('"'))}"${TEXT}` : line;
        return turns ? `${TEXT}${line.slice(line.lastIndexOf('"'))}` : TEXT;
    });
}

function describeValue(value: unknown, causes: number): string {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'string') return TEXT;
        return typeof value === 'function' ? '[fonction]' : String(value);
    }
    if (Array.isArray(value)) return `[${value.length} éléments]`;
    const fields = value as Record<string, unknown>;
    return typeof read(fields, 'message') === 'string'
        ? describeError(fields, causes)
        : `{${describeFields(fields, causes)}}`;
}

/** An `Error`, or what is left of one that went through another process. */
function describeError(error: Record<string, unknown>, causes: number): string {
    const name = read(error, 'name');
    const message = String(read(error, 'message'));
    const facts = ['code', 'status']
        .map((key) => [key, read(error, key)] as const)
        .filter(([, fact]) => ['string', 'number'].includes(typeof fact))
        .map(([key, fact]) => ` (${key} ${fact})`)
        .join('');
    const stack = read(error, 'stack');
    const frames =
        typeof stack === 'string'
            ? stack
                  .split('\n')
                  .filter((line) => /^\s+at /.test(line))
                  .slice(0, MAX_FRAMES)
                  .map((line) => `\n    ${line.trim()}`)
                  .join('')
            : '';
    const cause = read(error, 'cause');
    const because =
        causes > 0 && cause !== null && typeof cause === 'object'
            ? `\n  cause : ${describeValue(cause, causes - 1)}`
            : '';
    const called = typeof name === 'string' && /^\w+$/.test(name);
    return `${called ? name : 'Error'}: ${message}${facts}${frames}${because}`;
}

function describeFields(
    fields: Record<string, unknown>,
    causes: number
): string {
    const keys = Object.keys(fields);
    const said = keys.slice(0, MAX_KEYS).map((key) => {
        // A key may be a title: a list kept by name.
        const named = /^[a-z_$][\w$]{0,30}$/.test(key) ? key : TEXT;
        const value = read(fields, key);
        if (typeof value === 'string')
            return `${named}: ${SPOKEN_KEYS.has(key) || saysAFailure(value) ? value : TEXT}`;
        if (value !== null && typeof value === 'object')
            return causes > 0 && (key === 'error' || key === 'cause')
                ? `${named}: ${describeValue(value, causes - 1)}`
                : `${named}: ${Array.isArray(value) ? `[${value.length} éléments]` : '{…}'}`;
        return `${named}: ${describeValue(value, 0)}`;
    });
    return [...said, ...(keys.length > MAX_KEYS ? ['…'] : [])].join(', ');
}

function read(fields: Record<string, unknown>, key: string): unknown {
    try {
        return fields[key];
    } catch {
        return undefined;
    }
}

/**
 * A text given beside the message: a code (`auth/invalid-credential`,
 * `ECONNRESET`) or a failure in words. Anything else may be a title.
 */
function saysAFailure(value: string): boolean {
    return (
        /^[a-z][a-z0-9]*(?:[-_/:.][a-z0-9]+)+$/.test(value) ||
        /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) ||
        /^(?:error|unknown|\w+(?:Error|Exception|ErrorResponse))$/.test(
            value
        ) ||
        /^(?:E[A-Z]{4,}|\w*Error|HTTP|Http|SQLITE_\w+|net::|Request|Failed|Cannot|Could not|Transfer ended|connect|getaddrinfo|read|write|socket|timeout|fetch)\b/.test(
            value
        )
    );
}

function hideInLine(line: string): string {
    const hidden = [
        keepCodePlaces,
        hideAddresses,
        hideSecrets,
        hidePaths,
        hideFilmFiles,
        hideQuoted,
        hideServers,
        hideTokens,
    ].reduce((text, hide) => hide(text), line);
    return hidden.length > MAX_LINE_LENGTH
        ? `${hidden.slice(0, MAX_LINE_LENGTH - 1)}…`
        : hidden;
}

/** `(C:\Users\…\main.js:12:345)`, `file:///…/chunk-AB.js:1:2`: file and line. */
function keepCodePlaces(line: string): string {
    return line.replace(
        /(?:file:\/\/|[a-z]:[\\/]|https?:\/\/(?:localhost|127\.0\.0\.1)[:/])[^\n"<>]*?([\w.~-]+\.[cm]?js:\d+(?::\d+)?)(?!\w)/gi,
        '$1'
    );
}

function hideAddresses(line: string): string {
    return line
        .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (address) => {
            const end = /\.(\w{2,5})(?=(?::\d+)*[?#)\],;:.]*(?:[?#].*)?$)/.exec(
                address.replace(/^[^/]*\/\/[^/]*/, '')
            );
            return end ? `[adresse .${end[1].toLowerCase()}]` : '[adresse]';
        })
        .replace(/[^\s"'<>(]+@[^\s"'<>)]+\.\w+/g, '[adresse]');
}

/** Behind a mark: a line made of `key=value` alone comes back as an address. */
function hideSecrets(line: string): string {
    const mark = ': ';
    const hidden = redactSensitiveData(mark + line, {
        maxStringLength: 20_000,
    });
    return String(hidden).slice(mark.length);
}

/**
 * A path goes with all that follows it on its line: a title may hold an
 * apostrophe, a quote's end proves nothing.
 */
function hidePaths(line: string): string {
    return line.replace(/(["'(]?)(?:\b[a-z]:[\\/]|\\\\)[^\n]*/i, (path) => {
        const last = path.match(/\.\w{2,5}(?=["')\],;:\s]|$)/g)?.pop();
        return last ? `[fichier ${last.toLowerCase()}]` : '[fichier]';
    });
}

/** `[Downloads] Error downloading Le film.mkv:`, no path before it. */
function hideFilmFiles(line: string): string {
    const downloads = line.startsWith('[Downloads] ');
    const ends = downloads ? DOWNLOAD_ENDS : FILM_ENDS;
    const file = new RegExp(
        `^(.*[^\\s\\]].*|)\\.(${ends})\\b(?!\\])`,
        'i'
    ).exec(line);
    if (!file) return line;
    const [all, before, end] = file;
    const said =
        /^\[Downloads\] (?:Error downloading|Error finalizing|Unhandled error for|Restarting|Subtitles of|Subtitle skipped for) /.exec(
            before
        ) ??
        /^\[Downloads\] [^;]*; reconnecting /.exec(before) ??
        /^\[[\w :-]+\] /.exec(before);
    return `${said?.[0] ?? ''}[fichier .${end.toLowerCase()}]${line.slice(all.length)}`;
}

function hideQuoted(line: string): string {
    return (
        line
            // From the first quote to the last: a title may hold one.
            .replace(/"[^\n]*"/, `"${TEXT}"`)
            .replace(/«[^\n]*»/, `«${TEXT}»`)
            .replace(/“[^\n]*”/, `“${TEXT}”`)
            .replace(
                /(^|[\s([{=:,])'([^\n]*)'(?=$|[\s)\]}.,;:!?])/,
                (all, before: string, quoted: string) =>
                    /^(?:[a-z_$][\w$.-]*|[^\w\s])$/.test(quoted)
                        ? all
                        : `${before}'${TEXT}'`
            )
    );
}

function hideServers(line: string): string {
    const unlessKnown = (all: string, name: string) =>
        KNOWN_SITES.test(name) ? all : all.replace(name, SERVER);
    return (
        line
            .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, SERVER)
            // An IPv6, or the MAC address of a Stalker portal.
            .replace(
                /(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi,
                SERVER
            )
            .replace(
                /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|Host:|DNS:|connect|getaddrinfo) (?:[A-Z_]+ )?((?:[\w*-]+\.)+[\w-]+)/g,
                unlessKnown
            )
            .replace(
                /(?<![\w.])((?:[\w-]+\.)+[\w-]+)(?<!\.[cm]?js):\d{2,5}\b/g,
                unlessKnown
            )
            .replace(
                new RegExp(
                    `(?<![\\w.])((?:[\\w-]+\\.)+(?:${TOP_LEVEL}))(?![\\w(.-])`,
                    'gi'
                ),
                unlessKnown
            )
    );
}

/** A key met in a text: long, letters and figures mixed. */
function hideTokens(line: string): string {
    return line.replace(/[A-Za-z0-9_-]{24,}/g, (word) =>
        /\d/.test(word) && /[a-z]/i.test(word) ? '[clé]' : word
    );
}
