import { expect, type APIRequestContext } from '@playwright/test';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

// The mock server's EPG account and its « Timezone News » channel, read by
// xtream.e2e.ts's EPG fixture tests (moved here unchanged, 20 Nov 2026, to
// keep that file under the tests' 1200-line ceiling).

export const EPG_USERNAME = 'epg';
export const EPG_PASSWORD = 'epg';

type XtreamLiveStream = {
    category_id: string;
    name: string;
    stream_id: number;
};

export async function getEpgFixtureStream(
    request: APIRequestContext
): Promise<XtreamLiveStream> {
    // The cached "current" programme expires during a long full-suite run.
    const reset = await request.post(
        `${MOCK_SERVER}/reset?username=${EPG_USERNAME}&password=${EPG_PASSWORD}`
    );
    expect(reset.ok()).toBeTruthy();
    const categories = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?username=${EPG_USERNAME}&password=${EPG_PASSWORD}&action=get_live_categories`
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;

    const epgCategory = categories.find(
        (category) => category.category_name === 'EPG Focus'
    );
    if (!epgCategory) {
        throw new Error('Expected the EPG fixture category to exist.');
    }

    const streams = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?username=${EPG_USERNAME}&password=${EPG_PASSWORD}&action=get_live_streams&category_id=${epgCategory.category_id}`
        )
    ).json()) as XtreamLiveStream[];

    const stream = streams.find((item) => item.name === 'Timezone News');
    if (!stream) {
        throw new Error('Expected the EPG fixture stream to exist.');
    }
    return stream;
}

export function decodeXtreamText(value: string): string {
    return Buffer.from(value, 'base64').toString('utf-8');
}

export function formatXtreamDateTime(timestampSeconds: number): string {
    return new Date(timestampSeconds * 1000)
        .toISOString()
        .replace('T', ' ')
        .replace('.000Z', '');
}
