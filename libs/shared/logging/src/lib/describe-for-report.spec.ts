import { describeForReport, hideForReport } from './describe-for-report';

/**
 * What must never reach the journal: his account, his addresses, his
 * passwords, what he watches (IDEE-199). One word of each is enough to fail.
 */
const NEVER_SAID = [
    'motdepasse',
    'hugo59',
    'Hugo',
    'monfournisseur',
    'Les Évadés',
    'Evades',
    "L'Été",
    'Breaking',
    '00:1A:79',
    '192.168',
];

const FILM_URL =
    'http://monfournisseur.example.tv:8080/movie/hugo59/motdepasse/4211.mkv';

function said(...args: unknown[]): string {
    const words = describeForReport(args);
    for (const personal of NEVER_SAID) expect(words).not.toContain(personal);
    // The page puts it in words, the main process hides it once more.
    expect(hideForReport(words)).toBe(words);
    return words;
}

/** An error as it is thrown in the installed app: its stack holds his name. */
function thrown(error: Error, frame = 'main.js:12:345'): Error {
    error.stack = `${error.name}: ${error.message}\n    at open (C:\\Users\\Hugo\\AppData\\Local\\Aurora\\resources\\app.asar\\${frame})\n    at async file:///C:/Users/Hugo/Aurora/chunk-AB12.js:1:2`;
    return error;
}

describe('describeForReport', () => {
    it('keeps the first sentence and what failed, with the place in the code', () => {
        expect(
            said(
                'Failed to load the guide:',
                thrown(new TypeError('e.sub is not a function'))
            )
        ).toBe(
            'Failed to load the guide: TypeError: e.sub is not a function\n    at open (main.js:12:345)\n    at async chunk-AB12.js:1:2'
        );
    });

    it('hides every value of a write the database failed', () => {
        const failed = new Error(
            `Failed query: insert into "content" ("title", "url") values (?, ?)\nparams: Les Évadés,${FILM_URL},motdepasse\nBreaking Bad,2`
        );
        failed.name = 'DrizzleQueryError';
        const cause = Object.assign(new Error('database is locked'), {
            code: 'SQLITE_BUSY',
        });
        Object.assign(failed, { cause });

        const words = said('[Database] write failed', thrown(failed));

        expect(words).toContain('params: [texte]');
        expect(words).toContain('    at open (main.js:12:345)');
        expect(words).toContain('database is locked (code SQLITE_BUSY)');
    });

    it('hides the values of a failed write that has no stack', () => {
        expect(
            said({
                message: `Failed query: delete from x\nparams: Les Évadés\nmotdepasse`,
            })
        ).toBe('Error: Failed query: delete from x\nparams: [texte]');
    });

    it('hides a received text quoted by JSON.parse, quotes inside it', () => {
        const words = said(
            new SyntaxError(
                `Unexpected token 'N', ..."name":"Les "Évadés" Breaking Bad","pass":"motdepasse"... is not valid JSON`
            )
        );
        expect(words).toContain('SyntaxError: Unexpected token ');
        expect(words).toContain('is not valid JSON');

        // Its line breaks are quoted too.
        expect(
            said(
                thrown(
                    new SyntaxError(
                        `Unexpected token 'L', "Les Évadés\nmotdepasse\nHugo" is not valid JSON`
                    )
                )
            )
        ).toBe(
            `SyntaxError: Unexpected token '[texte]', "[texte]\n[texte]\n[texte]" is not valid JSON\n    at open (main.js:12:345)\n    at async chunk-AB12.js:1:2`
        );
        // Never closed: hidden up to the stack, which is code.
        expect(
            said('Read "Les Évadés\nBreaking Bad\n    at open (a.js:1:2)')
        ).toBe('Read "[texte]\n[texte]\n    at open (a.js:1:2)');
    });

    it.each([
        ['Error downloading Les Évadés of 1994.mkv:', 'Error downloading '],
        ['Error finalizing Les Évadés (1994).flv:', 'Error finalizing '],
        ['Unhandled error for Les Évadés.ts:', 'Unhandled error for '],
        ['Subtitles of Breaking Bad.S01E01.ass', 'Subtitles of '],
        [
            'connection lost; reconnecting Les Évadés for all.mp4 at 12 bytes',
            'connection lost; reconnecting ',
        ],
    ])('hides the file of a download: %s', (line, kept) => {
        const words = said(`[Downloads] ${line}`);
        expect(words).toContain(`[Downloads] ${kept}[fichier .`);
    });

    it('says a text given beside the message only when it is a failure', () => {
        expect(said('Could not play', 'Les Évadés')).toBe(
            'Could not play [texte]'
        );
        expect(said('Sign-in failed', 'auth/invalid-credential')).toBe(
            'Sign-in failed auth/invalid-credential'
        );
        expect(said('Database', 'SQLITE_BUSY')).toBe('Database SQLITE_BUSY');
        expect(
            said('Portal', 'connect ECONNREFUSED 192.168.1.20:8080')
        ).toContain('connect ECONNREFUSED [serveur]');
    });

    it('says the sentence given after the name of who speaks', () => {
        expect(
            said(
                '[DownloadsService]',
                'Error loading downloads:',
                new Error('timeout'),
                'Les Évadés'
            )
        ).toMatch(
            /^\[DownloadsService\] Error loading downloads: Error: timeout\n[\s\S]*\[texte\]$/
        );
        expect(said('[Guide]', 'Kept from yesterday:', 'Les Évadés')).toBe(
            '[Guide] Kept from yesterday: [texte]'
        );
        // Only right after it: a list between brackets is no name.
        expect(said('Could not play', '[Aurora]', 'Les Évadés')).toBe(
            'Could not play [texte] [texte]'
        );
        expect(said('Not opened:', 'HttpErrorResponse')).toBe(
            'Not opened: HttpErrorResponse'
        );
        expect(said('Not opened:', 'Les Évadés error')).toBe(
            'Not opened: [texte]'
        );
    });

    it.each([
        [`Playback failed ${FILM_URL}`, 'Playback failed [adresse .mkv]'],
        [
            'Playlist http://monfournisseur.example.tv/get.php?username=hugo59&password=motdepasse&type=m3u_plus',
            'Playlist [adresse .php]',
        ],
        ['rtmp://hugo59:motdepasse@192.168.1.4/live', '[adresse]'],
        ['Signed in as hugo59@example.com', 'Signed in as [adresse]'],
        [
            'getaddrinfo ENOTFOUND monfournisseur.example.tv',
            'getaddrinfo ENOTFOUND [serveur]',
        ],
        ['Portal of 00:1A:79:12:34:56 refused', 'Portal of [serveur] refused'],
        [
            "ENOENT: no such file or directory, open 'D:\\Films\\L'Été (2024)\\Les Évadés.mkv'",
            'ENOENT: no such file or directory, open [fichier .mkv]',
        ],
        [
            'Playlist "Les "Évadés" de Hugo" not refreshed',
            'Playlist "[texte]" not refreshed',
        ],
        ['Liste « Les Évadés » refusée', 'Liste «[texte]» refusée'],
        ['password=motdepasse; next', 'password=[Redacted]; next'],
        ['Refused 4f9a1c07be2d4e6f8a90b1c2d3e4', 'Refused [clé]'],
    ])('hides what is personal in: %s', (line, expected) => {
        expect(said(line)).toBe(expected);
    });

    it.each([
        'getaddrinfo ENOTFOUND api.themoviedb.org',
        'Request failed with status code 404',
        "Cannot read properties of undefined (reading 'title')",
        'net::ERR_CONNECTION_RESET',
        'NG0100: ExpressionChangedAfterItHasBeenCheckedError',
        'Startup took 12:34:56',
    ])('leaves a cause as it is: %s', (line) => {
        expect(said(line)).toBe(line);
    });

    it('names an object by its keys, never by its texts', () => {
        expect(
            said('Session', {
                title: 'Les Évadés',
                status: 403,
                reason: 'expired',
                'Les Évadés': true,
                error: thrown(new Error('timeout')),
                items: ['Breaking Bad'],
                owner: { name: 'Hugo' },
            })
        ).toBe(
            'Session {title: [texte], status: 403, reason: expired, [texte]: true, error: Error: timeout\n    at open (main.js:12:345)\n    at async chunk-AB12.js:1:2, items: [1 éléments], owner: {…}}'
        );
    });

    it('stays short, whatever it is given', () => {
        const loop: Record<string, unknown> = { message: 'again' };
        loop['cause'] = loop;
        expect(said(loop).match(/again/g)).toHaveLength(4);
        expect(said(`x ${'a b '.repeat(2_000)}`).length).toBe(600);
        // Read to its first thousand signs only: a title may be cut there.
        expect(
            said(
                `x ${'a b '.repeat(240)}Les Évadés ${'de '.repeat(20)}nuit.mkv`
            )
        ).toBe('[texte]');
        expect(said('a'.repeat(5_000))).toBe('[texte]');
        expect(said('ligne\n'.repeat(500)).split('\n')).toHaveLength(41);
        expect(
            said('Fields', {
                get broken(): string {
                    throw new Error('Les Évadés');
                },
            })
        ).toBe('Fields {broken: undefined}');
    });
});
