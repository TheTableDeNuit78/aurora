import { RELEASED_STREAM_GRACE_MS } from '../account-info/account-connections';
import type { XtreamApiService } from '../services/xtream-api.service';
import { liveCheckCredentials } from './live-check-rules';
import type { LiveCheckAccount, LiveCheckPlayback } from './live-check-types';
import { ourStreamsOnAccount, readRefusalVerdict } from './muted-probe';

/**
 * C255 b: a channel's ask refused — is it the channel's own refusal, not the
 * account full of this app's own reads (its players, those stopped within
 * the grace, its downloads)? Out of the checker (C362 c: its 400 lines).
 */
export async function liveRefusalIsChannel(
    api: Pick<XtreamApiService, 'getAccountInfo'>,
    account: LiveCheckAccount,
    playback: LiveCheckPlayback | undefined,
    pulling: number,
    streamUrl: string
): Promise<boolean> {
    const ours = ourStreamsOnAccount(
        {
            playingUrls: playback?.playingUrls() ?? [],
            stoppedRecently:
                playback?.stoppedWithin(RELEASED_STREAM_GRACE_MS, Date.now()) ??
                [],
            pulling,
        },
        account,
        streamUrl
    );
    return (
        (await readRefusalVerdict(api, liveCheckCredentials(account), ours)) ===
        'channel'
    );
}
