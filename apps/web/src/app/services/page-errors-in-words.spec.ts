import { putErrorsInWords } from './page-errors-in-words';

describe('putErrorsInWords', () => {
    function heardConsole() {
        const heard: unknown[][] = [];
        const said = {
            error: (...args: unknown[]) => void heard.push(['error', ...args]),
            warn: (...args: unknown[]) => void heard.push(['warn', ...args]),
        };
        putErrorsInWords(said);
        return { heard, said };
    }

    it('gives the console one text, with the error and its place in the code', () => {
        const { heard, said } = heardConsole();
        const error = new TypeError('e.sub is not a function');
        error.stack =
            'TypeError: e.sub is not a function\n    at open (file:///C:/Users/Hugo/Aurora/chunk-AB12.js:1:2)';

        said.error('ERROR', error);
        said.warn('[DownloadsService]', 'Error loading downloads:', {
            title: 'Les Évadés',
            status: 403,
        });

        expect(heard).toEqual([
            [
                'error',
                'ERROR TypeError: e.sub is not a function\n    at open (chunk-AB12.js:1:2)',
            ],
            [
                'warn',
                '[DownloadsService] Error loading downloads: {title: [texte], status: 403}',
            ],
        ]);
    });

    it('says an error nobody can read, and throws nothing', () => {
        const { heard, said } = heardConsole();
        const broken = new Proxy(
            {},
            {
                ownKeys: () => {
                    throw new Error('Les Évadés');
                },
            }
        );

        expect(() => said.error('Session', broken)).not.toThrow();

        expect(heard).toEqual([['error', '[illisible]']]);
    });
});
