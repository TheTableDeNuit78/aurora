import type { XtreamVodInfo } from '@iptvnator/shared/interfaces';
import { durationMinutes } from './vod-details-downloads.service';

// The length a download keeps for its offline sheet, read as the online
// sheet reads it (window 5, 22 Nov 2026: get_vod_info of Hugo's provider).
describe('durationMinutes', () => {
    const info = (fields: Record<string, unknown>) =>
        fields as unknown as XtreamVodInfo;

    it('keeps the minutes of a film whose provider sent them as its seconds', () => {
        // « Un bon avocat »: « 121 » was kept as two minutes.
        expect(
            durationMinutes(
                info({
                    duration_secs: '121',
                    duration: '02:01:00',
                    episode_run_time: 121,
                })
            )
        ).toBe(121);
    });

    it('reads the seconds as text, the TMDB minutes, and nothing as nothing', () => {
        expect(
            durationMinutes(
                info({ duration_secs: '5040', duration: '01:24:00' })
            )
        ).toBe(84);
        expect(
            durationMinutes(
                info({
                    duration_secs: '0',
                    duration: '00:00:00',
                    episode_run_time: 132,
                })
            )
        ).toBe(132);
        expect(durationMinutes(info({ duration_secs: 'N/A' }))).toBeUndefined();
        expect(durationMinutes(null)).toBeUndefined();
    });
});
