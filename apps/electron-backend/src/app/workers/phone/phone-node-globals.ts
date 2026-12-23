/** In the phone's worker, the two names of Node its operations use as they are. */
const process = { env: {} as Record<string, string>, on: () => process };

const turn = new MessageChannel();
const waiting: (() => void)[] = [];
turn.port1.onmessage = () => waiting.shift()?.();

/** After the messages already there: a « cancel » is heard between two batches. */
function setImmediate(work: () => void): void {
    waiting.push(work);
    turn.port2.postMessage(null);
}

export { process, setImmediate };
