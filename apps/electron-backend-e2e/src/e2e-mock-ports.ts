/**
 * The mock servers' ports of one Playwright worker
 * (3R-830-ELECTRON-2-WORKERS-F4).
 *
 * Almost every Electron e2e resets the mocks before it starts
 * (`resetMockServers`: `POST /reset` without an account resets them all), so
 * two workers sharing one pair of mocks would wipe each other's state. With
 * AURORA_E2E_MOCK_PORT_STEP set, worker n (Playwright's TEST_PARALLEL_INDEX)
 * talks to its own pair at base + n × step, and the runner config starts one
 * pair per worker. Unset — IPTVnator's single worker — every port stays what
 * it was, worker 0 included.
 */
export const mockPortStepVariable = 'AURORA_E2E_MOCK_PORT_STEP';

export function workerMockPort(
    base: string,
    environment: NodeJS.ProcessEnv = process.env
): string {
    const step = whole(
        environment[mockPortStepVariable] ?? '0',
        mockPortStepVariable
    );
    const index = whole(
        environment['TEST_PARALLEL_INDEX'] ?? '0',
        'TEST_PARALLEL_INDEX'
    );
    if (step === 0 || index === 0) {
        return base;
    }
    const port = whole(base, 'the base mock port') + index * step;
    if (port > 65535) {
        throw new Error(
            `Mock port ${port} (base ${base} + ${index} × ${step}) is past 65535.`
        );
    }
    return String(port);
}

/**
 * The port of the source-sync test backend for one Playwright worker
 * (3O-2W-SYNCHRO-PORT-PAR-WORKER-F4).
 *
 * The Xtream selection e2e start that backend outside the source-sync config,
 * so they run with the other e2e; two workers on the one default port would
 * make the second backend exit (EADDRINUSE). Worker n moves it like the mocks;
 * with no step, every worker keeps SOURCE_SYNC_PORT, or 3347.
 */
export function workerSourceSyncPort(
    environment: NodeJS.ProcessEnv = process.env
): string {
    return workerMockPort(
        environment['SOURCE_SYNC_PORT'] ?? '3347',
        environment
    );
}

function whole(value: string, name: string): number {
    if (!/^\d+$/.test(value)) {
        throw new Error(`${name} must be a whole number, not "${value}".`);
    }
    return Number(value);
}
