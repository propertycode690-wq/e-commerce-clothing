import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashToken } from '../../src/utils/jwt.js';
import {
  ALL_ROLES,
  MANDATORY_ADMIN_PATHS,
  RBAC_FUNCTIONS,
  buildDefaultPermissionsMap,
} from '../../src/utils/rbac.js';

describe('RBAC & token helpers', () => {
  it('defines all 23 application functions and builds default permissions map', () => {
    expect(RBAC_FUNCTIONS).toHaveLength(23);
    const map = buildDefaultPermissionsMap();

    expect(Object.keys(map)).toHaveLength(23);
    expect(map['/dashboard']).toEqual(ALL_ROLES);
    expect(map['/settings/users-roles']).toEqual(['Admin']);
    expect(MANDATORY_ADMIN_PATHS).toContain('/dashboard');
    expect(MANDATORY_ADMIN_PATHS).toContain('/settings/users-roles');
  });

  it('generates cryptographically random opaque tokens and deterministic SHA-256 digests', () => {
    const tokenA = generateOpaqueToken(32);
    const tokenB = generateOpaqueToken(32);

    expect(tokenA).toHaveLength(64);
    expect(tokenA).not.toBe(tokenB);

    const hashA1 = hashToken(tokenA);
    const hashA2 = hashToken(tokenA);
    expect(hashA1).toHaveLength(64);
    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(tokenA);
  });
});
