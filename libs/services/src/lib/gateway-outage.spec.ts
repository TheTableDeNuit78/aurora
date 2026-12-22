import { isGatewayOutage } from './gateway-outage';

describe('isGatewayOutage', () => {
    it.each([502, 503, 504])('a gateway page with a %s: down', (status) => {
        expect(isGatewayOutage(status, 'text/html')).toBe(true);
        expect(isGatewayOutage(status, null)).toBe(true);
    });

    it('not the backend’s own JSON error, nor another status', () => {
        expect(isGatewayOutage(502, 'application/json; charset=utf-8')).toBe(
            false
        );
        expect(isGatewayOutage(500, 'text/html')).toBe(false);
        expect(isGatewayOutage(401, null)).toBe(false);
    });
});
