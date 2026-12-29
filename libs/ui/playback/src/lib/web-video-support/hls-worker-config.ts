import Hls, { type HlsConfig } from 'hls.js';
import { workerScript } from './worker-script';

/**
 * hls.js's ESM build demuxes MPEG-TS off the UI thread only when it is given
 * its worker script (copied to `assets/` by apps/web/project.json); without it
 * every segment is transmuxed on the main thread. Its URL carries the bundled
 * hls.js version: the worker speaks a private protocol with the main bundle,
 * and a worker cached from an older release would load fine and then be
 * ignored.
 */
export function hlsWorkerConfig(
    doc?: Pick<Document, 'baseURI'>,
    protocol?: string,
    storage?: Pick<Storage, 'getItem'>
): Partial<HlsConfig> {
    const url = workerScript('hls.worker.js', doc, protocol, storage);
    if (!url) return {};
    url.searchParams.set('v', Hls.version);
    return { workerPath: url.href };
}
