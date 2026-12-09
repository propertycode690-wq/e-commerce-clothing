import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import {
  ALL_ROLES,
  MANDATORY_ADMIN_PATHS,
  RBAC_BY_KEY,
  RBAC_BY_PATH,
  RBAC_FUNCTIONS,
} from '../utils/rbac.js';

let defaultPermissionsReadyPromise = null;

/**
 * Idempotently ensures every (routePath, role) permission record exists
 * without overwriting customized permissions on restarts.
 * Cached per non-test process so logins avoid repeated remote DB round-trips.
 */
export const ensureDefaultPermissions = async () => {
  if (env.NODE_ENV !== 'test' && defaultPermissionsReadyPromise) {
    return defaultPermissionsReadyPromise;
  }

  const seed = async () => {
    const rows = [];
    for (const fn of RBAC_FUNCTIONS) {
      for (const role of ALL_ROLES) {
        rows.push({
          routePath: fn.path,
          functionKey: fn.id,
          role,
          isAllowed: fn.defaultRoles.includes(role),
        });
      }
    }

    await prisma.rolePermission.createMany({
      data: rows,
      skipDuplicates: true,
    });

    // Always enforce mandatory Admin safety permissions
    await Promise.all(
      MANDATORY_ADMIN_PATHS.map((mandatoryPath) => {
        const fn = RBAC_BY_PATH[mandatoryPath];
        if (!fn) return Promise.resolve();
        return prisma.rolePermission.upsert({
          where: {
            routePath_role: {
              routePath: mandatoryPath,
              role: ROLES.ADMIN,
            },
          },
          update: { isAllowed: true },
          create: {
            routePath: mandatoryPath,
            functionKey: fn.id,
            role: ROLES.ADMIN,
            isAllowed: true,
          },
        });
      })
    );
  };

  if (env.NODE_ENV === 'test') {
    return seed();
  }

  defaultPermissionsReadyPromise = seed().catch((err) => {
    defaultPermissionsReadyPromise = null;
    throw err;
  });
  return defaultPermissionsReadyPromise;
};

export const getRbacMatrix = async () => {
  await ensureDefaultPermissions();

  const records = await prisma.rolePermission.findMany({
    orderBy: [{ routePath: 'asc' }, { role: 'asc' }],
  });

  const permissionsMap = {};
  for (const fn of RBAC_FUNCTIONS) {
    permissionsMap[fn.path] = [];
  }

  for (const rec of records) {
    if (!permissionsMap[rec.routePath]) {
      permissionsMap[rec.routePath] = [];
    }
    if (rec.isAllowed) {
      permissionsMap[rec.routePath].push(rec.role);
    }
  }

  return {
    functions: RBAC_FUNCTIONS,
    permissionsMap,
    records,
  };
};

export const getPermissionsForRole = async (role) => {
  await ensureDefaultPermissions();

  const allRecords = await prisma.rolePermission.findMany({
    where: { isAllowed: true },
    select: {
      routePath: true,
      functionKey: true,
      role: true,
    },
  });

  const permissionsMap = {};
  for (const fn of RBAC_FUNCTIONS) {
    permissionsMap[fn.path] = [];
  }

  const allowedPaths = [];
  const allowedKeys = [];

  for (const rec of allRecords) {
    if (!permissionsMap[rec.routePath]) {
      permissionsMap[rec.routePath] = [];
    }
    permissionsMap[rec.routePath].push(rec.role);

    if (rec.role === role) {
      allowedPaths.push(rec.routePath);
      allowedKeys.push(rec.functionKey);
    }
  }

  return {
    allowedPaths,
    allowedKeys,
    permissionsMap,
  };
};

export const hasRolePermission = async (role, keyOrPath) => {
  const fn = RBAC_BY_KEY[keyOrPath] || RBAC_BY_PATH[keyOrPath];
  if (!fn) return false;

  await ensureDefaultPermissions();

  const record = await prisma.rolePermission.findUnique({
    where: {
      routePath_role: {
        routePath: fn.path,
        role,
      },
    },
    select: { isAllowed: true },
  });

  return Boolean(record?.isAllowed);
};

export const updateRbacMatrix = async (permissionsMap) => {
  await ensureDefaultPermissions();

  // Validate paths & enforce mandatory Admin permissions
  for (const [routePath, roles] of Object.entries(permissionsMap)) {
    if (!RBAC_BY_PATH[routePath]) {
      throw new ApiError(422, `Unknown RBAC function route: ${routePath}`, {
        code: 'INVALID_RBAC_PATH',
      });
    }

    if (MANDATORY_ADMIN_PATHS.includes(routePath) && !roles.includes(ROLES.ADMIN)) {
      throw new ApiError(
        400,
        `Mandatory Admin access for "${routePath}" cannot be disabled`,
        { code: 'MANDATORY_ADMIN_PERMISSION' }
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    for (const [routePath, roles] of Object.entries(permissionsMap)) {
      const fn = RBAC_BY_PATH[routePath];
      const uniqueRoles = new Set(roles);

      for (const role of ALL_ROLES) {
        const isAllowed =
          MANDATORY_ADMIN_PATHS.includes(routePath) && role === ROLES.ADMIN
            ? true
            : uniqueRoles.has(role);

        await tx.rolePermission.upsert({
          where: {
            routePath_role: {
              routePath,
              role,
            },
          },
          update: {
            functionKey: fn.id,
            isAllowed,
          },
          create: {
            routePath,
            functionKey: fn.id,
            role,
            isAllowed,
          },
        });
      }
    }
  });

  return getRbacMatrix();
};
