import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { env } from '../../src/config/env.js';
import { ensureDefaultPermissions } from '../../src/services/rbac.service.js';
import {
  REFRESH_COOKIE_NAME,
  requestPasswordReset,
} from '../../src/services/auth.service.js';
import {
  generateOpaqueToken,
  hashToken,
  signAccessToken,
} from '../../src/utils/jwt.js';
import { hashPassword } from '../../src/utils/password.js';
import { buildDefaultPermissionsMap } from '../../src/utils/rbac.js';

const extractRefreshCookie = (setCookieHeaders = []) => {
  const target = setCookieHeaders.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!target) return null;
  return target.split(';')[0];
};

const cleanupTestDatabase = async () => {
  await prisma.wishlistItem.deleteMany();
  await prisma.wishlist.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.walletTransaction.deleteMany();
  await prisma.wallet.deleteMany();
  await prisma.address.deleteMany();
  await prisma.customerProfile.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.user.deleteMany();
};

describe('Phase 7: Authentication, Sessions, Recovery, RBAC & Admin Management', () => {
  let adminUser;
  let adminToken;

  beforeAll(async () => {
    expect(env.DATABASE_URL).toContain('e_commerce_test');
    await cleanupTestDatabase();
    await ensureDefaultPermissions();

    const adminPasswordHash = await hashPassword('AdminPass123');
    adminUser = await prisma.user.create({
      data: {
        name: 'Ananya Mehta',
        email: 'admin@laprimora.com',
        passwordHash: adminPasswordHash,
        role: 'Admin',
        department: 'Executive Atelier',
        status: 'Active',
      },
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'admin@laprimora.com',
      password: 'AdminPass123',
    });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupTestDatabase();
    await prisma.$disconnect();
  });

  describe('A. Customer Registration', () => {
    it('registers a customer, creates CustomerProfile + Wallet, hashes password, and sets HttpOnly cookie', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Riya Kapoor',
        email: '  Riya.Kapoor@Example.com ',
        password: 'Password123',
        phone: '+91 98200 11223',
        city: 'Mumbai',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeTruthy();
      expect(res.body.data.user).toMatchObject({
        name: 'Riya Kapoor',
        email: 'riya.kapoor@example.com',
        role: 'Customer',
        status: 'Active',
        walletBalance: 250,
        rewardPoints: 500,
      });
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(res.body.data.refreshToken).toBeUndefined();

      const setCookie = res.headers['set-cookie'] || [];
      const refreshCookie = setCookie.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
      expect(refreshCookie).toBeTruthy();
      expect(refreshCookie.toLowerCase()).toContain('httponly');

      const dbUser = await prisma.user.findUnique({
        where: { email: 'riya.kapoor@example.com' },
        include: { customerProfile: true, wallet: true },
      });
      expect(dbUser).toBeTruthy();
      expect(dbUser.passwordHash).not.toBe('Password123');
      expect(dbUser.passwordHash.startsWith('$2')).toBe(true);
      expect(dbUser.customerProfile?.city).toBe('Mumbai');
      expect(Number(dbUser.wallet?.balance)).toBe(250);
    });

    it('rejects duplicate email registration', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Duplicate User',
        email: 'riya.kapoor@example.com',
        password: 'Password123',
      });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_EXISTS');
    });

    it('rejects invalid email and weak passwords', async () => {
      const badEmailRes = await request(app).post('/api/auth/register').send({
        name: 'Bad Email',
        email: 'invalid-email',
        password: 'Password123',
      });
      expect(badEmailRes.status).toBe(422);

      const weakPassRes = await request(app).post('/api/auth/register').send({
        name: 'Weak Pass',
        email: 'weak@example.com',
        password: 'short',
      });
      expect(weakPassRes.status).toBe(422);

      const alphaOnlyPassRes = await request(app).post('/api/auth/register').send({
        name: 'No Number',
        email: 'nonumber@example.com',
        password: 'OnlyLettersPassword',
      });
      expect(alphaOnlyPassRes.status).toBe(422);
    });

    it('prevents public registration from assigning Admin, Manager, or Staff roles', async () => {
      for (const roleAttempt of ['Admin', 'Manager', 'Staff']) {
        const res = await request(app).post('/api/auth/register').send({
          name: 'Privilege Attempt',
          email: `attempt_${roleAttempt.toLowerCase()}@example.com`,
          password: 'Password123',
          role: roleAttempt,
        });

        expect(res.status).toBe(422);
        const exists = await prisma.user.findUnique({
          where: { email: `attempt_${roleAttempt.toLowerCase()}@example.com` },
        });
        expect(exists).toBeNull();
      }
    });
  });

  describe('B. Login & Account Status Verification', () => {
    it('logs in registered customer with valid credentials and loads permissions', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'Password123',
        rememberMe: true,
      });

      expect(res.status).toBe(200);
      expect(res.body.data.user.role).toBe('Customer');
      expect(Array.isArray(res.body.data.user.permissions)).toBe(true);
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(extractRefreshCookie(res.headers['set-cookie'])).toBeTruthy();

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${res.body.data.accessToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.user.email).toBe('riya.kapoor@example.com');
    });

    it('rejects wrong password and unknown email without demo fallback', async () => {
      const wrongPass = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'WrongPassword123',
      });
      expect(wrongPass.status).toBe(401);
      expect(wrongPass.body.error.code).toBe('INVALID_CREDENTIALS');

      const unknownEmail = await request(app).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: 'Password123',
      });
      expect(unknownEmail.status).toBe(401);
      expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects Suspended and Inactive accounts', async () => {
      const suspHash = await hashPassword('Password123');
      await prisma.user.createMany({
        data: [
          {
            name: 'Suspended User',
            email: 'suspended@example.com',
            passwordHash: suspHash,
            role: 'Customer',
            status: 'Suspended',
          },
          {
            name: 'Inactive User',
            email: 'inactive@example.com',
            passwordHash: suspHash,
            role: 'Customer',
            status: 'Inactive',
          },
        ],
      });

      const suspRes = await request(app).post('/api/auth/login').send({
        email: 'suspended@example.com',
        password: 'Password123',
      });
      expect(suspRes.status).toBe(403);
      expect(suspRes.body.error.code).toBe('ACCOUNT_INACTIVE');

      const inactRes = await request(app).post('/api/auth/login').send({
        email: 'inactive@example.com',
        password: 'Password123',
      });
      expect(inactRes.status).toBe(403);
      expect(inactRes.body.error.code).toBe('ACCOUNT_INACTIVE');
    });
  });

  describe('C. Session, Refresh Rotation & Logout', () => {
    it('rotates refresh token, rejects reused/expired/revoked tokens, and revokes on logout', async () => {
      const loginRes = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'Password123',
      });

      const cookie1 = extractRefreshCookie(loginRes.headers['set-cookie']);
      expect(cookie1).toBeTruthy();

      // Refresh succeeds and issues rotated cookie2
      const refreshRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', cookie1);
      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.data.accessToken).toBeTruthy();

      const cookie2 = extractRefreshCookie(refreshRes.headers['set-cookie']);
      expect(cookie2).toBeTruthy();
      expect(cookie2).not.toBe(cookie1);

      // Reusing old cookie1 fails and revokes active sessions (including cookie2)
      const reuseRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', cookie1);
      expect(reuseRes.status).toBe(401);
      expect(reuseRes.body.error.code).toBe('REFRESH_TOKEN_REVOKED');

      const cookie2AfterReuse = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', cookie2);
      expect(cookie2AfterReuse.status).toBe(401);

      // Expired refresh token rejection
      const expiredRaw = generateOpaqueToken(48);
      const riya = await prisma.user.findUnique({
        where: { email: 'riya.kapoor@example.com' },
      });
      await prisma.refreshToken.create({
        data: {
          userId: riya.id,
          tokenHash: hashToken(expiredRaw),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });
      const expiredRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${expiredRaw}`);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');

      // Logout revokes current session
      const freshLogin = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'Password123',
      });
      const activeCookie = extractRefreshCookie(freshLogin.headers['set-cookie']);

      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', activeCookie);
      expect(logoutRes.status).toBe(200);

      const afterLogoutRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', activeCookie);
      expect(afterLogoutRefresh.status).toBe(401);

      // Invalid access token returns 401
      const badTokenMe = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badTokenMe.status).toBe(401);
    });
  });

  describe('D. Password Recovery & Reset', () => {
    it('prevents email enumeration, hashes reset token, updates password, revokes sessions, and blocks reuse', async () => {
      const unknownForgot = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'doesnotexist@example.com' });
      const knownForgot = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'riya.kapoor@example.com' });

      expect(unknownForgot.status).toBe(200);
      expect(knownForgot.status).toBe(200);
      expect(unknownForgot.body.message).toBe(knownForgot.body.message);
      expect(JSON.stringify(knownForgot.body)).not.toContain('tokenHash');

      // Verify stored token in DB is hashed and previous unused tokens get invalidated
      const riya = await prisma.user.findUnique({
        where: { email: 'riya.kapoor@example.com' },
      });
      const storedResetRows = await prisma.passwordResetToken.findMany({
        where: { userId: riya.id, usedAt: null },
      });
      expect(storedResetRows).toHaveLength(1);
      expect(storedResetRows[0].tokenHash).toHaveLength(64);

      // Create active session before reset to verify revocation
      const preResetLogin = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'Password123',
      });
      const preResetCookie = extractRefreshCookie(preResetLogin.headers['set-cookie']);

      // Expired reset token check
      const expiredResetRaw = generateOpaqueToken(32);
      await prisma.passwordResetToken.create({
        data: {
          userId: riya.id,
          tokenHash: hashToken(expiredResetRaw),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });
      const expiredResetRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: expiredResetRaw, newPassword: 'NewPassword123' });
      expect(expiredResetRes.status).toBe(400);
      expect(expiredResetRes.body.error.code).toBe('RESET_TOKEN_EXPIRED');

      // Valid reset token check (simulating token generated for email delivery)
      await requestPasswordReset('riya.kapoor@example.com');
      const validRawToken = generateOpaqueToken(32);
      await prisma.passwordResetToken.updateMany({
        where: { userId: riya.id, usedAt: null },
        data: { tokenHash: hashToken(validRawToken) },
      });

      const resetRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: validRawToken, newPassword: 'NewPassword999' });
      expect(resetRes.status).toBe(200);

      // Reusing same reset token fails
      const reuseResetRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: validRawToken, newPassword: 'AnotherPassword999' });
      expect(reuseResetRes.status).toBe(400);
      expect(reuseResetRes.body.error.code).toBe('INVALID_RESET_TOKEN');

      // Prior refresh cookie is now revoked
      const postResetRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', preResetCookie);
      expect(postResetRefresh.status).toBe(401);

      // Old password no longer works; new password works
      const oldPassLogin = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'Password123',
      });
      expect(oldPassLogin.status).toBe(401);

      const newPassLogin = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'NewPassword999',
      });
      expect(newPassLogin.status).toBe(200);
    });
  });

  describe('E & F. Admin User Management, RBAC Enforcement & Customer Ownership Isolation', () => {
    let managerUser;
    let managerToken;
    let staffToken;
    let customerAToken;
    let customerBToken;

    beforeAll(async () => {
      // Admin creates Manager and Staff users
      const mgrCreate = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Aarav Patel',
          email: 'manager@laprimora.com',
          password: 'ManagerPass123',
          role: 'Manager',
          department: 'Merchandising',
        });
      expect(mgrCreate.status).toBe(201);
      managerUser = mgrCreate.body.data.user;

      const staffCreate = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Priya Verma',
          email: 'staff@laprimora.com',
          password: 'StaffPass123',
          role: 'Staff',
          department: 'Fulfillment',
        });
      expect(staffCreate.status).toBe(201);

      // Login as Manager, Staff, Customer A, Customer B
      const mgrLogin = await request(app).post('/api/auth/login').send({
        email: 'manager@laprimora.com',
        password: 'ManagerPass123',
      });
      managerToken = mgrLogin.body.data.accessToken;

      const staffLogin = await request(app).post('/api/auth/login').send({
        email: 'staff@laprimora.com',
        password: 'StaffPass123',
      });
      staffToken = staffLogin.body.data.accessToken;

      const custALogin = await request(app).post('/api/auth/login').send({
        email: 'riya.kapoor@example.com',
        password: 'NewPassword999',
      });
      customerAToken = custALogin.body.data.accessToken;

      const custBReg = await request(app).post('/api/auth/register').send({
        name: 'Kabir Mehta',
        email: 'kabir.mehta@example.com',
        password: 'Password123',
      });
      customerBToken = custBReg.body.data.accessToken;
    });

    it('supports Admin listing, search, role filter, pagination, duplicate check, and role/status updates without exposing hashes', async () => {
      const listRes = await request(app)
        .get('/api/admin/users?role=Manager&search=Aarav&page=1&limit=10')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(listRes.status).toBe(200);
      expect(listRes.body.data.users).toHaveLength(1);
      expect(listRes.body.data.users[0].email).toBe('manager@laprimora.com');
      expect(listRes.body.data.users[0].passwordHash).toBeUndefined();
      expect(listRes.body.meta.total).toBe(1);

      const dupStaff = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Duplicate Mgr',
          email: 'manager@laprimora.com',
          password: 'ManagerPass123',
          role: 'Manager',
        });
      expect(dupStaff.status).toBe(409);

      // Unauthorized roles cannot call admin user management
      for (const nonAdminToken of [managerToken, staffToken, customerAToken]) {
        const denied = await request(app)
          .get('/api/admin/users')
          .set('Authorization', `Bearer ${nonAdminToken}`);
        expect(denied.status).toBe(403);
      }

      // Unauthenticated returns 401
      const unauth = await request(app).get('/api/admin/users');
      expect(unauth.status).toBe(401);
    });

    it('enforces role boundaries across Admin, Manager, Staff, and Customer and rejects tampered JWT role claims', async () => {
      // Admin can access reports, settings, admin/rbac
      const adminRbac = await request(app)
        .get('/api/admin/rbac')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminRbac.status).toBe(200);
      expect(Object.keys(adminRbac.body.data.permissionsMap)).toHaveLength(23);

      // Manager blocked from Admin-only reports & settings (403)
      const mgrReports = await request(app)
        .get('/api/reports')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(mgrReports.status).toBe(403);

      const mgrSettings = await request(app)
        .get('/api/settings/store')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(mgrSettings.status).toBe(403);

      // Manager allowed on analytics/sales (passes RBAC middleware -> implemented 200 handler)
      const mgrSales = await request(app)
        .get('/api/analytics/sales')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(mgrSales.status).toBe(200);

      // Staff blocked from analytics/sales (403), allowed on customers (implemented 200 handler)
      const staffSales = await request(app)
        .get('/api/analytics/sales')
        .set('Authorization', `Bearer ${staffToken}`);
      expect(staffSales.status).toBe(403);

      const staffCustomers = await request(app)
        .get('/api/customers')
        .set('Authorization', `Bearer ${staffToken}`);
      expect(staffCustomers.status).toBe(200);

      // Customer blocked from internal routes
      for (const path of ['/api/customers', '/api/analytics/sales', '/api/reports']) {
        const custDenied = await request(app)
          .get(path)
          .set('Authorization', `Bearer ${customerAToken}`);
        expect(custDenied.status).toBe(403);
      }

      // Tampered JWT claiming role: 'Admin' for a Customer user ID still gets live DB role ('Customer')
      const custRecord = await prisma.user.findUnique({
        where: { email: 'riya.kapoor@example.com' },
      });
      const forgedToken = signAccessToken({
        sub: custRecord.id,
        email: custRecord.email,
        role: 'Admin',
      });
      const forgedCheck = await request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${forgedToken}`);
      expect(forgedCheck.status).toBe(403);
    });

    it('enforces live database RBAC updates and protects mandatory Admin permissions and last active Admin', async () => {
      const currentMap = buildDefaultPermissionsMap();

      // Admin disables /analytics/sales for Manager
      const updatedMap = {
        ...currentMap,
        '/analytics/sales': ['Admin'],
      };
      const putRes = await request(app)
        .put('/api/admin/rbac')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ permissionsMap: updatedMap });
      expect(putRes.status).toBe(200);

      // Manager is immediately blocked on /api/analytics/sales
      const blockedMgr = await request(app)
        .get('/api/analytics/sales')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(blockedMgr.status).toBe(403);

      // Attempt to disable Admin from mandatory /settings/users-roles fails
      const disableMandatoryAdmin = await request(app)
        .put('/api/admin/rbac')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          permissionsMap: {
            ...currentMap,
            '/settings/users-roles': [],
          },
        });
      expect(disableMandatoryAdmin.status).toBe(400);
      expect(disableMandatoryAdmin.body.error.code).toBe('MANDATORY_ADMIN_PERMISSION');

      // Restore defaults
      const restoreRes = await request(app)
        .put('/api/admin/rbac')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ permissionsMap: buildDefaultPermissionsMap() });
      expect(restoreRes.status).toBe(200);

      // Protect last active Admin from self-demotion, demotion, deactivation, or deletion
      const demoteLastAdmin = await request(app)
        .patch(`/api/admin/users/${adminUser.id}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'Manager' });
      expect(demoteLastAdmin.status).toBe(400);
      expect(demoteLastAdmin.body.error.code).toBe('SELF_LOCKOUT_PREVENTED');

      const deleteSelf = await request(app)
        .delete(`/api/admin/users/${adminUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(deleteSelf.status).toBe(400);

      // Admin updates Manager department/status & restores
      const suspendMgr = await request(app)
        .patch(`/api/admin/users/${managerUser.id}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'Suspended' });
      expect(suspendMgr.status).toBe(200);
      expect(suspendMgr.body.data.user.status).toBe('Suspended');

      // Suspended manager's existing access token is rejected on protected requests
      const suspendedAttempt = await request(app)
        .get('/api/analytics/sales')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(suspendedAttempt.status).toBe(403);
      expect(suspendedAttempt.body.error.code).toBe('ACCOUNT_INACTIVE');
    });

    it('enforces customer resource ownership isolation for private addresses & profile', async () => {
      const createAddr = await request(app)
        .post('/api/users/addresses')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          recipientName: 'Riya Kapoor',
          phone: '+91 98200 11223',
          type: 'Home',
          house: '402 Marine Heights',
          street: 'Worli Sea Face',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400018',
          isDefault: true,
        });
      expect(createAddr.status).toBe(201);
      const addrId = createAddr.body.data.address.id;

      // Customer B lists their own addresses -> empty
      const listB = await request(app)
        .get('/api/users/addresses')
        .set('Authorization', `Bearer ${customerBToken}`);
      expect(listB.status).toBe(200);
      expect(listB.body.data.addresses).toHaveLength(0);

      // Customer B attempts to modify or delete Customer A's address -> 404 (not accessible)
      const patchB = await request(app)
        .patch(`/api/users/addresses/${addrId}`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({ city: 'Delhi' });
      expect(patchB.status).toBe(404);

      const deleteB = await request(app)
        .delete(`/api/users/addresses/${addrId}`)
        .set('Authorization', `Bearer ${customerBToken}`);
      expect(deleteB.status).toBe(404);

      // Customer A still owns intact address
      const listA = await request(app)
        .get('/api/users/addresses')
        .set('Authorization', `Bearer ${customerAToken}`);
      expect(listA.body.data.addresses).toHaveLength(1);
      expect(listA.body.data.addresses[0].city).toBe('Mumbai');
    });

    it('supports quick demo login for Admin and Customer only in non-production environments', async () => {
      const adminDemo = await request(app)
        .post('/api/auth/demo-login')
        .send({ role: 'Admin' });
      expect(adminDemo.status).toBe(200);
      expect(adminDemo.body.data.accessToken).toBeTruthy();
      expect(adminDemo.body.data.user.role).toBe('Admin');
      expect(adminDemo.body.data.user.email).toBe('demo.admin@laprimora.com');

      const customerDemo = await request(app)
        .post('/api/auth/demo-login')
        .send({ role: 'Customer' });
      expect(customerDemo.status).toBe(200);
      expect(customerDemo.body.data.accessToken).toBeTruthy();
      expect(customerDemo.body.data.user.role).toBe('Customer');
      expect(customerDemo.body.data.user.email).toBe('demo.customer@laprimora.com');
      expect(customerDemo.body.data.user.walletBalance).toBe(250);

      const invalidDemo = await request(app)
        .post('/api/auth/demo-login')
        .send({ role: 'Staff' });
      expect(invalidDemo.status).toBe(422);

      // Direct /api/auth/login role sign-in for Admin & Customer buttons
      const adminRoleLogin = await request(app)
        .post('/api/auth/login')
        .send({ role: 'Admin' });
      expect(adminRoleLogin.status).toBe(200);
      expect(adminRoleLogin.body.data.accessToken).toBeTruthy();
      expect(adminRoleLogin.body.data.user.role).toBe('Admin');

      const customerRoleLogin = await request(app)
        .post('/api/auth/login')
        .send({ role: 'Customer' });
      expect(customerRoleLogin.status).toBe(200);
      expect(customerRoleLogin.body.data.accessToken).toBeTruthy();
      expect(customerRoleLogin.body.data.user.role).toBe('Customer');

      const invalidRoleLogin = await request(app)
        .post('/api/auth/login')
        .send({ role: 'Staff' });
      expect(invalidRoleLogin.status).toBe(422);
    });
  });
});
