import { Readable } from 'stream';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';

const postMessage = jest.fn();
const insertChannels = jest.fn();
const insertPrograms = jest.fn();
const closeDatabase = jest.fn();
const commitImport = jest.fn();
const openEpgSourceStream = jest.fn();
let handleMessage: (message: { type: string; url: string }) => Promise<void>;

jest.mock('worker_threads', () => ({
    workerData: {},
    parentPort: {
        on: (_event: string, listener: typeof handleMessage) => {
            handleMessage = listener;
        },
        postMessage: (...args: unknown[]) => postMessage(...args),
    },
}));
jest.mock('./worker-runtime-paths', () => ({
    getWorkerDataNativeModuleSearchPaths: () => [],
    getNativeModuleSearchPaths: () => [],
    registerNativeModuleSearchPaths: jest.fn(),
    loadNativeModuleFromSearchPaths: () => jest.fn(),
}));
jest.mock('./epg-database', () => ({
    EpgDatabase: jest.fn().mockImplementation(() => ({
        createImport: () => ({
            insertChannels,
            insertPrograms,
            commit: commitImport,
        }),
        close: closeDatabase,
    })),
}));
jest.mock('./epg-source-stream', () => ({
    openEpgSourceStream: (...args: unknown[]) => openEpgSourceStream(...args),
}));
jest.mock('../util/network-defaults', () => ({
    applyElectronNetworkDefaults: jest.fn(),
}));
jest.mock('../util/epg-logger', () => ({
    epgLogger: { log: jest.fn(), error: jest.fn() },
}));

import './epg-parser.worker';

const sourceUrl = 'https://example.com/guide.xml';
const channelId = 'café-東京-📺';
const channelName = 'Новости café 東京 📺';
const title = 'Été 日本 🎬';
const description = 'Программа café 東京 📻';
const xml = `<?xml version="1.0" encoding="UTF-8"?><tv>
<channel id="${channelId}"><display-name>${channelName}</display-name></channel>
<programme start="20261015080000 +0000" stop="20261015090000 +0000" channel="${channelId}"><title>${title}</title><desc>${description}</desc></programme>
</tv>`;

function storedChannels(): ParsedChannel[] {
    return insertChannels.mock.calls.flatMap(([channels]) => channels);
}

function storedPrograms(): ParsedProgram[] {
    return insertPrograms.mock.calls.flatMap(([programs]) => programs);
}

describe('EPG worker UTF-8 input', () => {
    beforeEach(() => jest.clearAllMocks());

    it.each([1, 2, 3, 7])(
        'preserves XMLTV identifiers and text with %i-byte chunks',
        async (chunkSize) => {
            const bytes = Buffer.from(xml);
            const chunks: Buffer[] = [];
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                chunks.push(bytes.subarray(offset, offset + chunkSize));
            }
            openEpgSourceStream.mockResolvedValue(Readable.from(chunks));

            await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

            expect(storedChannels()).toEqual([
                expect.objectContaining({
                    id: channelId,
                    displayName: [{ lang: '', value: channelName }],
                }),
            ]);
            expect(storedPrograms()).toEqual([
                expect.objectContaining({
                    channel: channelId,
                    title: [{ lang: '', value: title }],
                    desc: [{ lang: '', value: description }],
                }),
            ]);
            expect(postMessage).toHaveBeenCalledWith({
                type: 'EPG_COMPLETE',
                url: sourceUrl,
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            expect(commitImport).toHaveBeenCalledTimes(1);
            expect(closeDatabase).toHaveBeenCalledTimes(1);
        }
    );

    // C579 A: each of these faults lost the whole guide, a title or an hour.
    it('publishes a badly written guide, its faults repaired', async () => {
        openEpgSourceStream.mockResolvedValue(
            Readable.from([
                Buffer.from(
                    '<tv><channel id="a&e"><display-name>A&E</display-name></channel>' +
                        '<programme start="202612192000 +01:00" stop="20261219210000 CET" channel="a&e">' +
                        '<title><![CDATA[Tom & Jerry]]></title><desc>L&rsquo;&eacute;t&eacute;&nbsp;\u0001de Tom & Jerry</desc></programme></tv>'
                ),
            ])
        );

        await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

        expect(storedChannels()).toEqual([
            expect.objectContaining({
                id: 'a&e',
                displayName: [{ lang: '', value: 'A&E' }],
            }),
        ]);
        expect(storedPrograms()).toEqual([
            expect.objectContaining({
                channel: 'a&e',
                start: '2026-12-19T19:00:00.000Z',
                stop: '2026-12-19T20:00:00.000Z',
                title: [{ lang: '', value: 'Tom & Jerry' }],
                desc: [{ lang: '', value: 'L’été de Tom & Jerry' }],
            }),
        ]);
        expect(commitImport).toHaveBeenCalledTimes(1);
        expect(postMessage).toHaveBeenCalledWith({
            type: 'EPG_COMPLETE',
            url: sourceUrl,
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
    });

    // The main process stops the thread on its answer: a file still closing
    // then stayed open in the app, and could not be deleted.
    it.each([
        ['EPG_COMPLETE', xml],
        ['EPG_ERROR', xml.replace('</tv>', '<!broken ></tv>')],
    ])('answers %s only once its source is closed', async (answer, text) => {
        const closed = jest.fn();
        openEpgSourceStream.mockResolvedValue(
            new Readable({
                read() {
                    this.push(Buffer.from(text));
                    this.push(null);
                },
                destroy(error, callback) {
                    setTimeout(() => {
                        closed();
                        callback(error);
                    }, 20);
                },
            })
        );

        await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

        const answered = postMessage.mock.calls.findIndex(
            ([message]) => message.type === answer
        );
        expect(answered).toBeGreaterThanOrEqual(0);
        expect(closed).toHaveBeenCalledTimes(1);
        expect(closed.mock.invocationCallOrder[0]).toBeLessThan(
            postMessage.mock.invocationCallOrder[answered]
        );
    });

    it('reports a stream failure while a UTF-8 character is incomplete', async () => {
        openEpgSourceStream.mockResolvedValue(
            Readable.from(
                (async function* () {
                    yield Buffer.from('<tv><channel id="');
                    yield Buffer.from([0xf0, 0x9f]);
                    throw new Error('interrupted source');
                })()
            )
        );

        await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

        expect(postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'EPG_ERROR',
                error: 'interrupted source',
            })
        );
        expect(postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'EPG_COMPLETE' })
        );
        expect(commitImport).not.toHaveBeenCalled();
        expect(insertChannels).not.toHaveBeenCalled();
        expect(closeDatabase).toHaveBeenCalled();
    });
});
