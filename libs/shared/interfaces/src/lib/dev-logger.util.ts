export type DevLogFn = (...args: unknown[]) => void;

/**
 * Angular's own flag. A production build writes `false` for this bare name and
 * sets nothing on `globalThis`: read there, it left these logs on in the
 * shipped app. Outside Angular (the backend), the name does not exist.
 */
declare const ngDevMode: unknown;

function isDevLoggingEnabled(): boolean {
    if (typeof ngDevMode !== 'undefined' && !ngDevMode) return false;

    const global = globalThis as typeof globalThis & {
        process?: { env?: { NODE_ENV?: string } };
    };

    return global.process?.env?.NODE_ENV !== 'test';
}

export function createDevLogger(scope: string): DevLogFn {
    const prefix = `[${scope}]`;

    return (...args: unknown[]) => {
        if (isDevLoggingEnabled()) {
            console.debug(prefix, ...args);
        }
    };
}
