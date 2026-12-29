import { createHash } from 'node:crypto';
import {
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rm,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Idea 138 (Hugo's pick, 23 Dec 2026): « hors ligne, tes films téléchargés
// gardent leur affiche au lieu d'une case vide ».

const mockRequest = jest.fn();
const mockAddress = jest.fn();
const mockBroadcast = jest.fn();
const mockIsOnline = jest.fn();
let mockUserData = '';

jest.mock('electron', () => ({
    app: { getPath: () => mockUserData },
    net: { isOnline: () => mockIsOnline() },
    session: { defaultSession: { getUserAgent: () => 'Aurora' } },
}));
jest.mock('../../services/moved-pictures', () => ({
    pictureAddress: (url: string) => mockAddress(url),
}));
jest.mock('../../util/validated-axios', () => ({
    requestWithValidatedRedirects: (...args: unknown[]) => mockRequest(...args),
}));
jest.mock('./download-broadcast', () => ({
    broadcastDownloadUpdate: () => mockBroadcast(),
}));

const POSTER = 'https://img.test/poster.jpg';
const BACKDROP = 'https://img.test/backdrop.jpg';
const STILL = 'https://img.test/still.jpg';
const MOVED = 'https://new.test/backdrop.jpg';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const PASS = 10_000;

const nameOf = (url: string) => createHash('sha1').update(url).digest('hex');
const folder = () => join(mockUserData, 'download-artwork');
const fileOf = (url: string) => pathToFileURL(join(folder(), nameOf(url))).href;

type Module = typeof import('./download-kept-artwork');
type Row =
    Parameters<Module['withKeptArtwork']>[0] extends Promise<(infer R)[]>
        ? R & { id: number }
        : never;

function film(id: number, extra: Partial<Row> = {}): Row {
    return { id, status: 'completed', posterUrl: POSTER, ...extra };
}

/** Real files, so real turns of the loop; only `setTimeout` is held. */
async function until(done: () => boolean): Promise<void> {
    const end = Date.now() + 4_000;
    while (!done()) {
        if (Date.now() > end) throw new Error('it never happened');
        await new Promise((resolve) => setImmediate(resolve));
    }
}

describe('the pictures of the downloads, kept on this PC', () => {
    let kept: Module;

    const list = (rows: Row[], whole = true) =>
        kept.withKeptArtwork(Promise.resolve(rows), whole);
    const keep = async (url: string) => {
        await mkdir(folder(), { recursive: true });
        await writeFile(join(folder(), nameOf(url)), JPEG);
    };

    beforeEach(async () => {
        jest.resetModules();
        mockRequest.mockReset().mockResolvedValue({ data: JPEG });
        mockAddress.mockReset().mockImplementation((url: string) => url);
        mockBroadcast.mockReset();
        mockIsOnline.mockReset().mockReturnValue(true);
        mockUserData = await mkdtemp(join(tmpdir(), 'kept-artwork-'));
        kept = await import('./download-kept-artwork');
        jest.useFakeTimers({
            doNotFake: [
                'Date',
                'hrtime',
                'nextTick',
                'performance',
                'queueMicrotask',
                'setImmediate',
                'clearImmediate',
            ],
        });
    });

    afterEach(async () => {
        jest.useRealTimers();
        await rm(mockUserData, { recursive: true, force: true });
    });

    it('keeps the pictures of a finished download, then gives them with its row', async () => {
        const row = film(1, {
            metadataSnapshot: {
                version: 1,
                language: 'fr',
                mediaKind: 'series',
                title: 'La série',
                // The same as the row's: one file, asked once.
                posterUrl: ` ${POSTER} `,
                backdropUrl: BACKDROP,
                episode: { seasonNumber: 1, episodeNumber: 2, stillUrl: STILL },
            },
        });

        // One of their sites moved (idea 55): asked where it is now.
        mockAddress.mockImplementation((url: string) =>
            url === BACKDROP ? MOVED : url
        );

        // The list never waits for the network.
        await expect(list([row])).resolves.toEqual([row]);
        expect(mockRequest).not.toHaveBeenCalled();

        jest.advanceTimersByTime(PASS);
        await until(() => mockBroadcast.mock.calls.length > 0);

        expect(mockRequest.mock.calls.map(([url]) => url)).toEqual([
            POSTER,
            MOVED,
            STILL,
        ]);
        // As the page asks for it, and bounded.
        expect(mockRequest.mock.calls[0][1]).toMatchObject({
            headers: { 'User-Agent': 'Aurora' },
            maxContentLength: 8 * 1024 * 1024,
            timeout: 20_000,
        });
        await expect(readFile(join(folder(), nameOf(POSTER)))).resolves.toEqual(
            JPEG
        );
        // Never in his films' folder, and no half file left.
        expect((await readdir(folder())).sort()).toEqual(
            [POSTER, BACKDROP, STILL].map(nameOf).sort()
        );

        await expect(list([row])).resolves.toEqual([
            {
                ...row,
                keptImages: {
                    [POSTER]: fileOf(POSTER),
                    [BACKDROP]: fileOf(BACKDROP),
                    [STILL]: fileOf(STILL),
                },
            },
        ]);
        // Nothing missing, nothing planned: the page is told once.
        expect(jest.getTimerCount()).toBe(0);
        expect(mockBroadcast).toHaveBeenCalledTimes(1);
    });

    it('waits for the end of a download, and for an address of the Internet', async () => {
        await list([
            film(1, { status: 'downloading' }),
            film(2, { posterUrl: 'data:image/png;base64,AAAA' }),
            film(3, { posterUrl: null }),
        ]);

        expect(jest.getTimerCount()).toBe(0);
    });

    it('asks a refused address once, and never takes a web page for a picture', async () => {
        mockRequest
            .mockRejectedValueOnce(new Error('404'))
            .mockResolvedValueOnce({ data: Buffer.from('<!doctype html>') });
        const rows = [film(1), film(2, { posterUrl: BACKDROP })];
        // Asked last: once it is told, the two others are settled.
        const good = film(3, { posterUrl: STILL });

        await list([...rows, good]);
        jest.advanceTimersByTime(PASS);
        await until(() => mockBroadcast.mock.calls.length > 0);
        await new Promise((resolve) => setImmediate(resolve));

        await expect(list([...rows, good])).resolves.toEqual([
            ...rows,
            { ...good, keptImages: { [STILL]: fileOf(STILL) } },
        ]);
        expect(await readdir(folder())).toEqual([nameOf(STILL)]);
        expect(jest.getTimerCount()).toBe(0);
        expect(mockRequest).toHaveBeenCalledTimes(3);

        // Refused ones alone: nothing new, the page is told nothing.
        await list([film(4, { posterUrl: `${POSTER}?404` })]);
        mockRequest.mockRejectedValueOnce(new Error('404'));
        jest.advanceTimersByTime(PASS);
        await until(() => mockRequest.mock.calls.length === 4);
        await new Promise((resolve) => setImmediate(resolve));
        expect(mockBroadcast).toHaveBeenCalledTimes(1);
    });

    it('asks nothing without Internet, and tries again at a later list', async () => {
        mockIsOnline.mockReturnValue(false);

        await list([film(1)]);
        jest.advanceTimersByTime(PASS);
        await until(() => mockIsOnline.mock.calls.length > 0);
        await new Promise((resolve) => setImmediate(resolve));
        expect(mockRequest).not.toHaveBeenCalled();

        mockIsOnline.mockReturnValue(true);
        await list([film(1)]);
        jest.advanceTimersByTime(PASS);
        await until(() => mockBroadcast.mock.calls.length > 0);
        expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it('takes no picture twice when the list is read during a pass', async () => {
        let answer!: (value: { data: Buffer }) => void;
        mockRequest.mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        await list([film(1)]);
        jest.advanceTimersByTime(PASS);
        await until(() => mockRequest.mock.calls.length === 1);

        // Read now, it still misses the picture on its way.
        await list([film(1), film(2, { posterUrl: STILL })]);
        answer({ data: JPEG });
        await until(() => jest.getTimerCount() === 1);
        jest.advanceTimersByTime(PASS);
        await until(() => mockBroadcast.mock.calls.length === 2);

        expect(mockRequest.mock.calls.map(([url]) => url)).toEqual([
            POSTER,
            STILL,
        ]);
    });

    it('erases the picture no download names any more, on the whole list only', async () => {
        await keep(POSTER);
        await keep(BACKDROP);
        await writeFile(join(folder(), 'à moi.txt'), 'x');

        // One account's list: the others' pictures are not lost ones.
        await expect(list([film(1)], false)).resolves.toEqual([
            film(1, { keptImages: { [POSTER]: fileOf(POSTER) } }),
        ]);
        expect(jest.getTimerCount()).toBe(0);

        // A missing picture too: the page told, the pass is over.
        await list([film(1), film(2, { posterUrl: STILL })]);
        jest.advanceTimersByTime(PASS);
        await until(() => mockBroadcast.mock.calls.length > 0);
        // Its own files only: another one's is neither read nor erased.
        expect((await readdir(folder())).sort()).toEqual(
            [nameOf(POSTER), nameOf(STILL), 'à moi.txt'].sort()
        );
        expect(mockRequest.mock.calls.map(([url]) => url)).toEqual([STILL]);
    });

    it('leaves the list as it is when the folder cannot be read', async () => {
        await writeFile(folder(), 'a file in its place');

        await expect(list([film(1)])).resolves.toEqual([film(1)]);
        expect(jest.getTimerCount()).toBe(0);
    });
});
