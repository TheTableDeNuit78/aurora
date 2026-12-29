/**
 * What TMDB was asked before the click that needs it. The click takes the
 * answer, on its way or here, once; one that failed is forgotten, and past
 * `kept` the oldest one never taken leaves.
 */
export class TmdbAskedAhead<T extends object> {
    private readonly asked = new Map<string, Promise<T | null>>();

    constructor(private readonly kept: number) {}

    ask(key: string, request: () => Promise<T | null>): void {
        if (this.asked.has(key)) return;
        const answer = request();
        this.asked.set(key, answer);
        void answer.then((value) => {
            if (!value && this.asked.get(key) === answer)
                this.asked.delete(key);
        });
        if (this.asked.size <= this.kept) return;
        const oldest = this.asked.keys().next().value;
        if (oldest !== undefined) this.asked.delete(oldest);
    }

    take(key: string): Promise<T | null> | undefined {
        const answer = this.asked.get(key);
        this.asked.delete(key);
        return answer;
    }
}
