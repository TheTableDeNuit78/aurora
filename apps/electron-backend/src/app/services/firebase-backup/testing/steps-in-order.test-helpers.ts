/**
 * The numbered steps of a two-PC scenario, played as ONE case, in the order
 * they are written (3O-MELANGE-15-SUITES-DEPENDENT-ORDRE-F2). Each step starts
 * where the one before left both PCs and Firebase, but jest's `--randomize`
 * (the night's pass shuffles every file since 16 Dec 2026) shuffles a file's
 * cases: as separate cases, « 3. B, started again » ran before A's change and
 * fell. Played again from the start for each step, they would cost every
 * Electron session again; as one case they cost what they did.
 *
 * `step(name, run, limitMs)` collects a step (its own limit, as its case had);
 * `step.inOneCase(title)` registers the case, its limit the sum of theirs. The
 * first step that fails names itself and ends the scenario: the next ones
 * need it.
 */
type Run = () => Promise<unknown> | unknown;

export interface StepsInOrder {
    (name: string, run: Run, limitMs?: number): void;
    inOneCase(title: string): void;
}

/** jest's own default for a case without a limit. */
const DEFAULT_LIMIT_MS = 5_000;

export function stepsInOrder(): StepsInOrder {
    const steps: { name: string; run: Run; limitMs: number }[] = [];
    let registered = false;
    const step = ((name: string, run: Run, limitMs = DEFAULT_LIMIT_MS) => {
        if (registered)
            throw new Error(`« ${name} »: a step after inOneCase never runs`);
        steps.push({ name, run, limitMs });
    }) as StepsInOrder;
    step.inOneCase = (title: string) => {
        if (registered || steps.length === 0)
            throw new Error(`« ${title} »: inOneCase once, after its steps`);
        registered = true;
        it(
            title,
            async () => {
                for (const { name, run, limitMs } of steps)
                    await playStep(name, run, limitMs);
            },
            steps.reduce((sum, { limitMs }) => sum + limitMs, 0)
        );
    };
    return step;
}

async function playStep(name: string, run: Run, limitMs: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`took more than ${limitMs} ms`)),
            limitMs
        );
    });
    try {
        await Promise.race([Promise.resolve().then(run), late]);
    } catch (error) {
        throw named(name, error);
    } finally {
        clearTimeout(timer);
    }
}

/** The step's name before the failure jest prints (its message and stack). */
function named(name: string, error: unknown): unknown {
    const prefix = `step « ${name} »: `;
    if (!(error instanceof Error)) return new Error(prefix + String(error));
    // V8 writes the stack on its first read, with the message of that moment:
    // read it first, so the step's name is written once.
    const stack = error.stack;
    const message = error.message;
    error.message = prefix + message;
    if (stack) error.stack = stack.replace(message, error.message);
    return error;
}
