/** The drawing box of the throughput curve (the validated mock-up's). */
export const SPARKLINE_WIDTH = 520;
export const SPARKLINE_HEIGHT = 72;
/** Keeps the top of the line inside the box (its stroke is 2.2 px). */
const TOP_MARGIN = 4;

export interface SparklinePaths {
    readonly line: string;
    readonly area: string;
    /** Where both start; they end on the right edge. */
    readonly startX: number;
}

function format(value: number): string {
    return String(Math.round(value * 10) / 10);
}

/**
 * The line and the area under it, the newest point on the right edge and one
 * slot per point of `capacity`: three minutes stay three minutes wide while
 * the curve grows from the right. Scaled on the highest point; a flat zero
 * lies on the bottom. Null below two points (nothing to draw yet).
 */
export function buildSparklinePaths(
    points: readonly number[],
    capacity: number
): SparklinePaths | null {
    const shown = points.slice(-Math.max(2, capacity));
    if (shown.length < 2) return null;
    const slots = Math.max(capacity, shown.length);
    const step = SPARKLINE_WIDTH / (slots - 1);
    const firstX = SPARKLINE_WIDTH - step * (shown.length - 1);
    const highest = Math.max(...shown.map((value) => Math.max(0, value)));
    const usable = SPARKLINE_HEIGHT - TOP_MARGIN;
    const coordinates = shown.map((value, index) => {
        const ratio = highest > 0 ? Math.max(0, value) / highest : 0;
        return `${format(firstX + step * index)},${format(
            SPARKLINE_HEIGHT - ratio * usable
        )}`;
    });
    const line = `M${coordinates.join(' L')}`;
    const area = `${line} L${format(SPARKLINE_WIDTH)},${SPARKLINE_HEIGHT} L${format(
        firstX
    )},${SPARKLINE_HEIGHT} Z`;
    return { line, area, startX: Number(format(firstX)) };
}
