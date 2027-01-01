/** What each `play()` of the page waits for: the film moves, or never will. */
export class PhoneVideoPlays {
    private readonly waiting: Array<{
        readonly resolve: () => void;
        readonly reject: (reason: DOMException) => void;
    }> = [];

    wait(): Promise<void> {
        return new Promise((resolve, reject) =>
            this.waiting.push({ resolve, reject })
        );
    }

    keep(): void {
        this.waiting.splice(0).forEach(({ resolve }) => resolve());
    }

    drop(name: 'AbortError' | 'NotSupportedError'): void {
        this.waiting
            .splice(0)
            .forEach(({ reject }) =>
                reject(new DOMException('The film did not play', name))
            );
    }
}
