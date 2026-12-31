import type { Express } from 'express';

/**
 * A provider that gives its channels in `.ts` alone, as some do: `ts.<name>`
 * is the account `<name>` in everything but the formats it says it has.
 * Nobody chooses the format in Settings any more (OPTION-FORMAT-DU-FLUX-F5,
 * Hugo, 30 Dec 2026, #3332): a test that wants a channel's `.ts` at once adds
 * its account that way. Nothing is kept, so nothing leaks to the next test.
 */
export function installTsOnlyAccounts(app: Express): void {
    app.use((request, _response, next) => {
        request.url = request.url
            .replace(/^(\/(?:live|movie|series|timeshift)\/)ts\./u, '$1')
            .replace(/([?&]username=)ts\.([^&]*)/u, '$1$2&only=ts');
        next();
    });
}
