/**
 * A failed check, by its message and its first stack frames (file name and
 * line only, never a path), so a drift between the app and the benchmark's
 * expectations names itself instead of a bare "invalid".
 */
export function describeXtreamFailure(error: unknown): string {
    if (!(error instanceof Error)) return 'unknown';
    const frames = [
        ...(error.stack ?? '').matchAll(/([\w.-]+\.ts):(\d+):\d+/gu),
    ]
        .slice(0, 3)
        .map(([, file, line]) => `${file}:${line}`);
    return `${error.message} @ ${frames.join(' < ') || '?'}`;
}
