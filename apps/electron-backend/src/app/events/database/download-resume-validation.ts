import {
    getPartialDownloadSize,
    type ReservedPartialDownloadFile,
} from './download-file-path';
import type { DownloadTask } from './download-task';

/** The bytes already on the disk, which the request continues after. */
export function getResumeOffset(
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile
): number {
    const resumeOffset = getPartialDownloadSize(reservation.path);
    if (
        task.totalBytes !== null &&
        task.totalBytes !== undefined &&
        resumeOffset > task.totalBytes
    ) {
        throw new Error('Partial download is larger than expected');
    }
    return resumeOffset;
}

/**
 * Byte-exact transfer: Range offsets, totals, and the persisted .part must
 * describe the SAME representation, and axios transparently decodes
 * gzip/brotli — so content codings are refused outright.
 */
export function getTransferHeaders(
    task: DownloadTask,
    resumeOffset: number
): Record<string, string> {
    const headers: Record<string, string> = {
        ...(task.headers ?? {}),
        'Accept-Encoding': 'identity',
    };
    if (resumeOffset > 0) {
        headers.Range = `bytes=${resumeOffset}-`;
        if (task.resumeValidator) {
            headers['If-Range'] = task.resumeValidator;
        }
    }
    return headers;
}

/**
 * Validates the response to a resume request. Returns the offset the transfer
 * may append from: the requested offset for a correct `206`, or zero when the
 * answer starts there: the server ignored `Range`, or `If-Range` detected a
 * changed entity.
 */
export function validateResumeResponse(
    reservation: ReservedPartialDownloadFile,
    status: number,
    headers: unknown,
    resumeOffset: number
): number {
    if (resumeOffset === 0) {
        return 0;
    }

    const contentRange = getHeaderValue(
        headers as Record<string, unknown>,
        'content-range'
    );
    const start = contentRange?.match(/^bytes\s+(\d+)-/i)?.[1];
    if (status !== 206 || Number(start) === 0) {
        console.warn(
            `[Downloads] ${reservation.filename}: the resume request got the file from its beginning (HTTP ${status})`
        );
        return 0;
    }
    if (start === undefined || Number(start) !== resumeOffset) {
        throw new Error('Server returned an invalid resume range');
    }
    return resumeOffset;
}

/**
 * `If-Range` was to say whether the film is still the one begun. A file sent
 * from its beginning under another validator says no; so does another size,
 * from a server that did not look at it. Neither proves it: two servers of one
 * provider may date the same film differently, and a clip may have come before
 * the film. The bytes tell. Under the same validator it is the same film, from
 * a server that resumes nothing: asking again would change nothing.
 */
export function doubtsResumeValidator(
    task: DownloadTask,
    startsAt: number,
    headers: unknown
): boolean {
    if (!task.resumeValidator) return false;
    if (startsAt === 0) {
        return getResponseValidator(headers) !== task.resumeValidator;
    }
    const total = getTotalBytes(headers, startsAt);
    return total !== null && total !== (task.totalBytes ?? total);
}

/** A size already known, as long as the bytes have not reached it. */
export function totalAhead(
    total: number | null | undefined,
    bytes: number
): number | null {
    return total != null && bytes < total ? total : null;
}

export function getResponseValidator(headers: unknown): string | null {
    const headerMap = headers as Record<string, unknown>;
    const etag = getHeaderValue(headerMap, 'etag');
    // If-Range only accepts strong validators, so skip weak W/ ETags.
    if (etag && !etag.startsWith('W/')) {
        return etag;
    }
    return getHeaderValue(headerMap, 'last-modified') ?? null;
}

export function getTotalBytes(
    headers: unknown,
    resumeOffset: number
): number | null {
    const headerMap = headers as Record<string, unknown>;
    const contentRange = getHeaderValue(headerMap, 'content-range');
    if (contentRange) {
        const match = contentRange.match(/\/(\d+)$/);
        // An indeterminate total (`bytes 200-299/*`) means the representation
        // length is unknown; Content-Length then describes only the selected
        // range, and deriving a "total" from it would declare the transfer
        // complete at the end of that range.
        return match ? Number(match[1]) : null;
    }

    const contentLength = getHeaderValue(headerMap, 'content-length');
    if (!contentLength) {
        return null;
    }

    const parsed = Number(contentLength);
    return Number.isFinite(parsed) ? resumeOffset + parsed : null;
}

/**
 * End (exclusive) of an indeterminate range: `Content-Range: bytes 200-299/*`
 * yields 300. The entity provably extends at least this far even though its
 * total is withheld, so a response ending earlier is short and one delivering
 * its full range is complete BY ITS OWN evidence.
 */
export function getIndeterminateRangeEnd(headers: unknown): number | null {
    const contentRange = getHeaderValue(
        headers as Record<string, unknown>,
        'content-range'
    );
    const match = contentRange?.match(/^bytes\s+\d+-(\d+)\/\*$/i);
    return match ? Number(match[1]) + 1 : null;
}

// Total from a 416's `Content-Range: bytes */N`. A compliant server states
// the current representation length when refusing a range; equal to the
// partial's size it CONFIRMS the file is complete rather than shrunk.
export function getUnsatisfiedRangeTotal(headers: unknown): number | null {
    if (!headers || typeof headers !== 'object') {
        return null;
    }
    const contentRange = getHeaderValue(
        headers as Record<string, unknown>,
        'content-range'
    );
    const match = contentRange?.match(/^bytes\s+\*\/(\d+)$/i);
    return match ? Number(match[1]) : null;
}

/** The server can resume this entity with `Range`: it just did (206), or says so. */
export function acceptsByteRanges(status: number, headers: unknown): boolean {
    if (status === 206) {
        return true;
    }
    const value = getHeaderValue(
        (headers ?? {}) as Record<string, unknown>,
        'accept-ranges'
    );
    return value !== undefined && /\bbytes\b/i.test(value);
}

function getHeaderValue(
    headers: Record<string, unknown>,
    name: string
): string | undefined {
    const value = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(value)) {
        return value.length > 0 ? String(value[0]) : undefined;
    }
    return value === undefined ? undefined : String(value);
}
