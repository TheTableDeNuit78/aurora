import { finished, type Readable } from 'node:stream';
import { DOWNLOAD_IDLE_TIMEOUT_MS } from './download-idle-timeout';
import type { DownloadTask } from './download-task';
import { toRefusedTransfer } from './download-transfer-errors';

const TEXT_TYPE = /mpegurl|html|json|xml|text\//i;
const PLAYLIST_FILE = /\.m3u8?$/i;
const HEAD_BYTES = 512;

/**
 * A provider may say « account expired » with a page and a 200: saved, it
 * would pass for the film, and it would overwrite the one begun earlier. To
 * call before the file is reopened from byte zero.
 *
 * The label alone proves nothing, since some providers serve real films as
 * `text/html`: the first bytes decide, and go back in the stream. An answer
 * that does not call itself text is not looked at, nor one that continues the
 * film (`startsAt`): its last bytes may well look like text.
 */
export async function refuseAPage(
    response: { data: Readable; headers: unknown },
    task: DownloadTask,
    startsAt: number,
    retainedBytes: number
): Promise<void> {
    const headers = response.headers as Record<string, unknown>;
    const type = String(headers['content-type'] ?? '');
    if (startsAt > 0 || !TEXT_TYPE.test(type)) {
        return;
    }

    const head = await readHead(response.data);
    if (hasControlByte(head)) {
        return;
    }
    if (PLAYLIST_FILE.test(task.fileName) && head.includes('#EXTM3U')) {
        return;
    }
    const page = new Error(
        'DOWNLOAD_NOT_A_FILM: The provider answered with a page'
    );
    throw toRefusedTransfer(page, retainedBytes, task.totalBytes) ?? page;
}

/**
 * The address gives another file than the film begun: a clip in its place, or
 * a film the provider replaced. Starting over would empty what is on the disk
 * for it, so that stays and the row says why. Only an answer of the film's
 * own size may start it over, or any when that size was never known. A bigger
 * file of which the disk would hold less than a tenth starts over all the
 * same: the clip came first, or almost nothing was here. To call once the
 * bytes were compared, when the server lets them be. Refused, the answer is
 * left unread.
 */
export function refuseAnotherFile(
    task: DownloadTask,
    answeredBytes: number | null,
    retainedBytes: number,
    answer?: Readable
): void {
    const known = task.totalBytes ?? null;
    if (known === null || answeredBytes === known) return;
    if ((answeredBytes ?? 0) > Math.max(known, retainedBytes * 10)) return;
    const refusal = toRefusedTransfer(
        new Error(
            'DOWNLOAD_ANOTHER_FILE: The provider answered with another file'
        ),
        retainedBytes,
        known
    );
    if (!refusal) return;
    if (answer) abandonAnswer(answer);
    throw refusal;
}

/**
 * Leaves a body nobody will read. Its error events are swallowed, so that
 * destroying a stream nobody is piping cannot crash the process.
 */
export function abandonAnswer(readable: Readable): void {
    readable.on('error', () => undefined);
    readable.destroy();
}

/** Empty when the body is. Fewer than 512 bytes only when it ends before. */
function readHead(readable: Readable): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            readable.destroy(
                Object.assign(
                    new Error('Download response timed out due to inactivity'),
                    { code: 'ETIMEDOUT' }
                )
            );
        }, DOWNLOAD_IDLE_TIMEOUT_MS);
        const settle = () => {
            clearTimeout(timer);
            readable.off('readable', take);
            stopWatching();
        };
        const take = () => {
            const head: Buffer | null = readable.read(HEAD_BYTES);
            if (head !== null) {
                settle();
                readable.unshift(head);
                resolve(head);
            }
        };
        const stopWatching = finished(
            readable,
            { writable: false },
            (error) => {
                settle();
                if (error) {
                    reject(error);
                } else {
                    resolve(Buffer.alloc(0));
                }
            }
        );
        readable.on('readable', take);
    });
}

/** Text has none but tabs and line ends; a film has some in its first bytes. */
function hasControlByte(head: Buffer): boolean {
    return head.some((byte) => byte < 9 || (byte > 13 && byte < 32));
}
