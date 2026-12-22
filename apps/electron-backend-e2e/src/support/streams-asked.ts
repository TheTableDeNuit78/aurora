import type { APIRequestContext } from '@playwright/test';
import { expect, xtreamMockServer } from '../electron-test-fixtures';

const STREAM = /^\/(?:live|movie|series)\/([^/]+)\/[^/]+\/(\d+)\.\w+$/u;

/**
 * The ids of the streams asked of `account` since `resetMockServers`, oldest
 * first, a film's, an episode's or a channel's — by the page or by the app's
 * main process, which the page's own requests never show
 * (`streams-asked.ts` of the Xtream mock).
 */
export async function streamsAsked(
    request: APIRequestContext,
    account: string
): Promise<number[]> {
    const response = await request.get(`${xtreamMockServer}/streams-asked`);
    expect(response.ok()).toBe(true);
    const { asked } = (await response.json()) as { asked: string[] };
    return asked
        .map((path) => STREAM.exec(path))
        .filter((match) => match?.[1] === account)
        .map((match) => Number(match?.[2]));
}
