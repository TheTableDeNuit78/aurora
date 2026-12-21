export type SpeedTestVerdict = 'excellent' | 'good' | 'fair' | 'poor';

/** Mb/s from which a line plays each quality without waiting. */
export const SPEED_TEST_THRESHOLDS_MBPS = {
    excellent: 40, // 4K
    good: 15, // 1080p
    fair: 5,
} as const;

export interface SpeedTestJudgement {
    megabitsPerSecond: number;
    verdict: SpeedTestVerdict;
    /** True when this test is far under the best rate ever seen. */
    limitedNow: boolean;
}

/**
 * Judges a finished test. `recordBytesPerSec` is the throughput record of
 * real downloads (0 = none yet): a fair line under half of it, or a poor one
 * under 40 % of it, is the server or the network limiting right now.
 */
export function judgeSpeedTest(
    bytes: number,
    seconds: number,
    recordBytesPerSec: number
): SpeedTestJudgement {
    const bytesPerSec = seconds > 0 ? bytes / seconds : 0;
    const megabitsPerSecond = (bytesPerSec * 8) / 1_000_000;
    const verdict: SpeedTestVerdict =
        megabitsPerSecond >= SPEED_TEST_THRESHOLDS_MBPS.excellent
            ? 'excellent'
            : megabitsPerSecond >= SPEED_TEST_THRESHOLDS_MBPS.good
              ? 'good'
              : megabitsPerSecond >= SPEED_TEST_THRESHOLDS_MBPS.fair
                ? 'fair'
                : 'poor';
    const share = verdict === 'fair' ? 0.5 : verdict === 'poor' ? 0.4 : 0;
    return {
        megabitsPerSecond,
        verdict,
        limitedNow:
            recordBytesPerSec > 0 && bytesPerSec < recordBytesPerSec * share,
    };
}
