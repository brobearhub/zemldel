import { createHash } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizedUser } from './authorization';
import { InternalAuthService } from './internal-auth.service';
import { OAuthAuthService } from './oauth-auth.service';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const CITY_ID = '33333333-3333-4333-8333-333333333333';

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function makeAuthorizedUser(
  overrides: Partial<AuthorizedUser> = {},
): AuthorizedUser {
  return {
    id: USER_ID,
    email: 'user@yandex.ru',
    name: 'Иван Петров',
    person: null,
    image: null,
    phone: null,
    systemRole: 'CUSTOMER',
    accountKind: 'PROVIDER',
    activeProviderId: null,
    customerCity: null,
    memberships: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('InternalAuthService.verifyServiceToken', () => {
  it('принимает валидный сервисный токен и отклоняет просроченный или с неверным scope', () => {
    vi.stubEnv('INTERNAL_API_SECRET', 'test-internal-secret');
    const internalAuth = new InternalAuthService();
    const now = 1_700_000_000_000;
    const valid = InternalAuthService.createServiceToken(
      'auth-oauth',
      'test-internal-secret',
      now,
    );

    expect(
      internalAuth.verifyServiceToken(valid, 'auth-oauth', now + 5_000),
    ).toEqual({ scope: 'auth-oauth', iat: now });

    expect(() =>
      internalAuth.verifyServiceToken(valid, 'other-scope', now),
    ).toThrow(ForbiddenException);

    expect(() =>
      internalAuth.verifyServiceToken(valid, 'auth-oauth', now + 120_000),
    ).toThrow(UnauthorizedException);
  });
});

describe('OAuthAuthService', () => {
  it('возвращает существующего пользователя при найденной связке Account', async () => {
    const authUser = makeAuthorizedUser();
    const tx = {
      $executeRaw: vi.fn(),
      oAuthPendingRegistration: { deleteMany: vi.fn() },
      account: {
        findUnique: vi.fn().mockResolvedValue({ userId: USER_ID }),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const authService = {
      getUserAuthContext: vi.fn().mockResolvedValue(authUser),
    };
    const service = new OAuthAuthService(
      prisma as never,
      authService as never,
      {} as never,
    );

    const result = await service.authenticate({
      provider: 'Yandex',
      providerAccountId: 'ya-123',
      email: 'User@Yandex.ru',
      emailVerified: true,
    });

    expect(result).toEqual({
      status: 'authenticated',
      user: authUser,
      changedRequestIds: [],
    });
    expect(tx.account.findUnique).toHaveBeenCalledWith({
      where: {
        provider_providerAccountId: {
          provider: 'yandex',
          providerAccountId: 'ya-123',
        },
      },
      select: { userId: true },
    });
  });

  it('автоматически привязывает OAuth Account к существующему пользователю по подтверждённому email', async () => {
    const authUser = makeAuthorizedUser();
    const tx = {
      $executeRaw: vi.fn(),
      oAuthPendingRegistration: { deleteMany: vi.fn() },
      account: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'acc-1' }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: USER_ID,
          emailVerified: new Date(),
        }),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const authService = {
      getUserAuthContext: vi.fn().mockResolvedValue(authUser),
    };
    const service = new OAuthAuthService(
      prisma as never,
      authService as never,
      {} as never,
    );

    const result = await service.authenticate({
      provider: 'yandex',
      providerAccountId: 'ya-456',
      email: 'user@yandex.ru',
      emailVerified: true,
    });

    expect(result.status).toBe('authenticated');
    expect(tx.account.create).toHaveBeenCalledWith({
      data: {
        userId: USER_ID,
        type: 'oauth',
        provider: 'yandex',
        providerAccountId: 'ya-456',
      },
    });
  });

  it('не привязывает неподтверждённый email к существующему аккаунту и создаёт сессию дорегистрации', async () => {
    const tx = {
      $executeRaw: vi.fn(),
      oAuthPendingRegistration: {
        deleteMany: vi.fn(),
        upsert: vi.fn().mockResolvedValue({ id: 'pending-1' }),
      },
      account: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const service = new OAuthAuthService(
      prisma as never,
      {} as never,
      {} as never,
    );

    const result = await service.authenticate({
      provider: 'vk',
      providerAccountId: 'vk-999',
      email: 'victim@example.com',
      emailVerified: false,
      firstName: 'Иван',
      lastName: 'Сидоров',
    });

    expect(result.status).toBe('registration_required');
    if (result.status !== 'registration_required')
      throw new Error('expected registration');
    expect(result.oauthToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tx.user.findUnique).not.toHaveBeenCalled();
    expect(tx.account.create).not.toHaveBeenCalled();
    expect(tx.oAuthPendingRegistration.upsert).toHaveBeenCalledOnce();
  });

  it('завершает регистрацию без пароля, создаёт Account + LegalAcceptance и выдаёт одноразовый loginTicket', async () => {
    const oauthToken = 'b'.repeat(43);
    const tx = {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn().mockResolvedValue([]),
      oAuthPendingRegistration: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'pending-1',
          tokenHash: sha256(oauthToken),
          provider: 'yandex',
          providerAccountId: 'ya-777',
          email: 'new@yandex.ru',
          emailVerified: true,
          name: 'Анна Смирнова',
          firstName: 'Анна',
          lastName: 'Смирнова',
          expiresAt: new Date(Date.now() + 60_000),
        }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      account: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'acc-1' }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: USER_ID,
          email: 'new@yandex.ru',
          name: 'Анна',
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      emailVerification: { deleteMany: vi.fn() },
      legalAcceptance: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
      authLoginTicket: {
        create: vi.fn().mockResolvedValue({ id: 'ticket-1' }),
      },
    };
    const prisma = {
      city: {
        findUnique: vi.fn().mockResolvedValue({
          id: CITY_ID,
          status: 'ACTIVE',
          typeName: 'г',
          level: 5,
        }),
      },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const legalDocs = {
      assertCurrentVersions: vi.fn().mockResolvedValue({
        terms: '2026-08-04',
        privacy: '2026-08-04',
        consent: '2026-08-04',
      }),
    };
    const service = new OAuthAuthService(
      prisma as never,
      {} as never,
      legalDocs as never,
    );

    const created = await service.signup({
      oauthToken,
      email: 'new@yandex.ru',
      name: ' Анна ',
      customerCityId: CITY_ID,
      accountKind: 'CUSTOMER',
      acceptedLegal: {
        terms: '2026-08-04',
        privacy: '2026-08-04',
        consent: '2026-08-04',
      },
    });

    expect(created.loginTicket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'new@yandex.ru',
          name: 'Анна',
          passwordHash: null,
          customerCityId: CITY_ID,
          accountKind: 'CUSTOMER',
        }) as unknown,
      }),
    );
    expect(tx.account.create).toHaveBeenCalledWith({
      data: {
        userId: USER_ID,
        type: 'oauth',
        provider: 'yandex',
        providerAccountId: 'ya-777',
      },
    });
    expect(tx.legalAcceptance.createMany).toHaveBeenCalledOnce();
    expect(tx.authLoginTicket.create).toHaveBeenCalledOnce();
  });

  it('гасит одноразовый loginTicket ровно один раз', async () => {
    const ticket = 'c'.repeat(43);
    const authUser = makeAuthorizedUser();
    const tx = {
      authLoginTicket: {
        deleteMany: vi
          .fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'ticket-1',
          userId: USER_ID,
          expiresAt: new Date(Date.now() + 30_000),
        }),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const authService = {
      getUserAuthContext: vi.fn().mockResolvedValue(authUser),
    };
    const service = new OAuthAuthService(
      prisma as never,
      authService as never,
      {} as never,
    );

    const resolved = await service.consumeLoginTicket(ticket);
    expect(resolved).toEqual(authUser);

    tx.authLoginTicket.deleteMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(service.consumeLoginTicket(ticket)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
