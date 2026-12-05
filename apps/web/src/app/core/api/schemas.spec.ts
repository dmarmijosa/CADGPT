import {
  allowedRootPathSchema,
  createApiKeySchema,
  createBoxPayloadSchema,
  deviceQuerySchema,
  pairingCodeSchema,
} from './schemas';

describe('client Zod validation schemas', () => {
  it('validates device query identifiers', () => {
    expect(deviceQuerySchema.safeParse('dev_123-abc').success).toBe(true);
    expect(deviceQuerySchema.safeParse('../bad').success).toBe(false);
    expect(deviceQuerySchema.safeParse('').success).toBe(false);
  });

  it('validates 12-character pairing codes', () => {
    expect(pairingCodeSchema.safeParse('ABCD-1234-EF').success).toBe(true);
    expect(pairingCodeSchema.safeParse('short').success).toBe(false);
    expect(pairingCodeSchema.safeParse('ABCD 1234 EF').success).toBe(false);
  });

  it('validates API key creation payload', () => {
    expect(
      createApiKeySchema.safeParse({ name: 'Claude Desktop', scopes: ['cad:read', 'cad:write'] })
        .success,
    ).toBe(true);
    expect(createApiKeySchema.safeParse({ name: '   ', scopes: ['cad:read'] }).success).toBe(false);
    expect(
      createApiKeySchema.safeParse({ name: 'a'.repeat(61), scopes: ['cad:read'] }).success,
    ).toBe(false);
  });

  it('validates absolute POSIX, Windows, and UNC paths while blocking traversal', () => {
    expect(allowedRootPathSchema.safeParse('/home/user/designs').success).toBe(true);
    expect(allowedRootPathSchema.safeParse('C:\\Designs\\CAD').success).toBe(true);
    expect(allowedRootPathSchema.safeParse('\\\\fileserver\\cad\\projects').success).toBe(true);
    expect(allowedRootPathSchema.safeParse('relative/path').success).toBe(false);
    expect(allowedRootPathSchema.safeParse('/home/user/../etc').success).toBe(false);
    expect(allowedRootPathSchema.safeParse('C:\\Designs\\..\\Windows').success).toBe(false);
  });

  it('validates createBoxPayload dimensions and confirmation', () => {
    expect(
      createBoxPayloadSchema.safeParse({
        deviceId: 'dev-1',
        cadId: 'cad-1',
        length: 100,
        width: 50,
        height: 20,
        confirmed: true,
      }).success,
    ).toBe(true);
    expect(
      createBoxPayloadSchema.safeParse({
        deviceId: 'dev-1',
        cadId: 'cad-1',
        length: 0,
        width: 50,
        height: 20,
        confirmed: true,
      }).success,
    ).toBe(false);
  });
});
