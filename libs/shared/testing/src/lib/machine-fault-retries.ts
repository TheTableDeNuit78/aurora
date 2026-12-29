/**
 * Which failures of an e2e CI replays, web and Electron: those of the machine,
 * never those of a check (3O-IDEE-187-REPRISE-SI-MACHINE-F1).
 *
 * Every failure used to be replayed twice, so a real defect that shows one
 * time in three came out green. A failed check is now red at once. Playwright
 * matches each error message of the latest failed attempt on its own, one that
 * answers is enough (`computeRetries`, playwright 1.66.1,
 * lib/runner/index.js:5849-5852).
 *
 * A window closed in the middle of a test is no machine fault: it is the app
 * crashing, or the cleanup of a test past its time. Seen four times, always in
 * dashboard-hero-window-return.e2e.ts:28.
 */

const lost =
    '(?:ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|socket hang up|Target page, context or browser has been closed)';

/** The app or the browser never started, or the test runner itself died. */
const neverStarted = [
    String.raw`Error: (?:electron|browserType)\.launch: .*${lost}`,
    String.raw`Error: (?:(?:electron|browserType)\.launch: )?Process failed to launch!`,
    String.raw`Error: worker process exited unexpectedly`,
];

/**
 * The connection from the test itself to a server of the run. The app names
 * the same codes when its provider is unreachable, inside a failed check:
 * only the test's own calls count.
 */
const connectionLost = [
    String.raw`(?:Aggregate)?Error: apiRequestContext\.\w+: .*(?:ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|socket hang up)`,
    String.raw`Error: page\.(?:goto|reload): net::ERR_(?:CONNECTION_(?:ABORTED|CLOSED|REFUSED|RESET|TIMED_OUT)|EMPTY_RESPONSE|NETWORK_CHANGED|NETWORK_IO_SUSPENDED)\b`,
];

/** Read from the first line only: the rest is logs, code or a check's values. */
export const machineFault = new RegExp(
    `^(?:${[...neverStarted, ...connectionLost].join('|')})`
);

/** On CI only: a run on the PC is judged as it comes. */
export function machineFaultRetries(
    environment: NodeJS.ProcessEnv = process.env
): Array<{ count: number; condition: RegExp }> | number {
    return environment['CI'] ? [{ count: 2, condition: machineFault }] : 0;
}
