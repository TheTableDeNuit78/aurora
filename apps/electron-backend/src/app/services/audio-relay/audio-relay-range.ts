import type { RelaySourceAnswer } from './audio-relay-source';

/** `bytes=N-` or no range at all; null: another form, passed on as it is. */
export function askedFrom(range: string | undefined): number | null {
    if (range === undefined) return 0;
    const asked = /^bytes=(\d+)-$/.exec(range.trim());
    return asked ? Number(asked[1]) : null;
}

/** The film's length by `Content-Range: bytes A-B/T`, `from` being A. */
export function rangedTotal(
    answer: RelaySourceAnswer,
    from: number
): number | null {
    if (answer.status !== 206) return null;
    const said = /^bytes (\d+)-\d+\/(\d+)$/i.exec(
        String(answer.headers['content-range'] ?? '').trim()
    );
    return said && Number(said[1]) === from ? Number(said[2]) : null;
}
