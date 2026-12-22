/**
 * A gateway's answer for a backend that is down (nginx's 502/503/504 page),
 * not the backend's own JSON error for a provider that failed.
 */
export function isGatewayOutage(
    status: number,
    contentType: string | null | undefined
): boolean {
    return (
        [502, 503, 504].includes(status) &&
        !contentType?.includes('application/json')
    );
}
