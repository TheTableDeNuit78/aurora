/** In the phone's worker, the names of Node its operations use as they are. */
const process = { env: {} as Record<string, string>, on: () => process };

const turn = new MessageChannel();
const waiting: (() => void)[] = [];
turn.port1.onmessage = () => waiting.shift()?.();

/** After the messages already there: a « cancel » is heard between two batches. */
function setImmediate(work: () => void): void {
    waiting.push(work);
    turn.port2.postMessage(null);
}

/** Node's timer is an object: one is put off, and never keeps a worker alive. */
class Timer {
    private id = 0;
    constructor(
        private readonly work: () => void,
        private readonly delay?: number
    ) {
        this.refresh();
    }
    refresh(): this {
        browser.clearTimeout(this.id);
        this.id = browser.setTimeout(this.work, this.delay);
        return this;
    }
    unref(): this {
        return this;
    }
    stop(): void {
        browser.clearTimeout(this.id);
    }
}
const browser = globalThis as unknown as {
    setTimeout(work: () => void, delay?: number): number;
    clearTimeout(id: number): void;
};
const setTimeout = (work: () => void, delay?: number) => new Timer(work, delay);
const clearTimeout = (timer?: Timer) => timer?.stop();

export { clearTimeout, process, setImmediate, setTimeout };
