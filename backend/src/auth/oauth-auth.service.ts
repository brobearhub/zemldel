import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { lockContactEmail } from '../common/contact-email';
import { assertActiveSelectableCity } from '../cities/city-validation';
import { LegalDocsService } from '../legal-docs/legal-docs.service';
import {
  attachLegacySignedClients,
  connectVerifiedCustomerWork,
} from '../provider-clients/provider-client-record';
import { consumeRegistrationVerification } from './email-verification.service';
import { AuthService } from './auth.service';
import type { AuthorizedUser } from './authorization';

const OAUTH_REGISTRATION_LIFETIME_MS = 60 * 60_000;
const LOGIN_TICKET_LIFETIME_MS = 60_000;

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateProofToken(): string {
  return randomBytes(32).toString('base64url');
}

export type OAuthAuthenticateResult =
  | {
      status: 'authenticated';
      user: AuthorizedUser;
      changedRequestIds: string[];
    }
  | {
      status: 'registration_required';
      oauthToken: string;
      changedRequestIds: string[];
    };

export type OAuthPendingSessionView = {
  provider: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
};

@Injectable()
export class OAuthAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly legalDocs: LegalDocsService,
  ) {}

  private isUuid(value: string) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  async authenticate(input: {
    provider: string;
    providerAccountId: string;
    email?: string;
    emailVerified: boolean;
    name?: string;
    firstName?: string;
    lastName?: string;
  }): Promise<OAuthAuthenticateResult> {
    const provider = input.provider.trim().toLowerCase();
    const providerAccountId = input.providerAccountId.trim();
    const email = input.email?.trim().toLowerCase() || null;
    const emailVerified = Boolean(email && input.emailVerified);
    const firstName = input.firstName?.trim() || null;
    const lastName = input.lastName?.trim() || null;
    const name =
      input.name?.trim() ||
      [firstName, lastName].filter(Boolean).join(' ') ||
      null;

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.oAuthPendingRegistration.deleteMany({
        where: { expiresAt: { lte: now } },
      });

      if (email) {
        await lockContactEmail(tx, email);
      }

      const linkedAccount = await tx.account.findUnique({
        where: {
          provider_providerAccountId: { provider, providerAccountId },
        },
        select: { userId: true },
      });

      if (linkedAccount) {
        const authUser = await this.authService.getUserAuthContext(
          linkedAccount.userId,
          tx,
        );
        if (!authUser) {
          throw new UnauthorizedException('User account is unavailable');
        }
        await tx.oAuthPendingRegistration.deleteMany({
          where: { provider, providerAccountId },
        });
        const changedRequestIds =
          authUser.accountKind === 'CUSTOMER'
            ? await connectVerifiedCustomerWork(tx, { userId: authUser.id })
            : [];
        return {
          status: 'authenticated',
          user: authUser,
          changedRequestIds,
        };
      }

      if (email && emailVerified) {
        const existingUser = await tx.user.findUnique({
          where: { email },
          select: { id: true, emailVerified: true },
        });

        if (existingUser) {
          await tx.account.create({
            data: {
              userId: existingUser.id,
              type: 'oauth',
              provider,
              providerAccountId,
            },
          });

          if (!existingUser.emailVerified) {
            await tx.user.update({
              where: { id: existingUser.id },
              data: { emailVerified: now },
            });
            await tx.emailVerification.deleteMany({ where: { email } });
            await attachLegacySignedClients(tx, existingUser.id);
          }

          await tx.oAuthPendingRegistration.deleteMany({
            where: { provider, providerAccountId },
          });

          const authUser = await this.authService.getUserAuthContext(
            existingUser.id,
            tx,
          );
          if (!authUser) {
            throw new UnauthorizedException('User account is unavailable');
          }
          const changedRequestIds =
            authUser.accountKind === 'CUSTOMER'
              ? await connectVerifiedCustomerWork(tx, { userId: authUser.id })
              : [];

          return {
            status: 'authenticated',
            user: authUser,
            changedRequestIds,
          };
        }
      }

      const oauthToken = generateProofToken();
      const tokenHash = sha256Hex(oauthToken);
      const expiresAt = new Date(
        now.getTime() + OAUTH_REGISTRATION_LIFETIME_MS,
      );

      await tx.oAuthPendingRegistration.upsert({
        where: {
          provider_providerAccountId: { provider, providerAccountId },
        },
        create: {
          tokenHash,
          provider,
          providerAccountId,
          email,
          emailVerified,
          name,
          firstName,
          lastName,
          expiresAt,
        },
        update: {
          tokenHash,
          email,
          emailVerified,
          name,
          firstName,
          lastName,
          expiresAt,
        },
      });

      return {
        status: 'registration_required',
        oauthToken,
        changedRequestIds: [],
      };
    });
  }

  async getPendingSession(
    oauthToken: string,
  ): Promise<OAuthPendingSessionView> {
    const tokenHash = sha256Hex(oauthToken.trim());
    const pending = await this.prisma.oAuthPendingRegistration.findFirst({
      where: {
        tokenHash,
        expiresAt: { gt: new Date() },
      },
      select: {
        provider: true,
        providerAccountId: true,
        email: true,
        emailVerified: true,
        name: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!pending) {
      throw new ForbiddenException(
        'Сессия входа истекла. Начните вход ещё раз.',
      );
    }

    const alreadyLinked = await this.prisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider: pending.provider,
          providerAccountId: pending.providerAccountId,
        },
      },
      select: { id: true },
    });

    if (alreadyLinked) {
      throw new ForbiddenException(
        'Аккаунт уже зарегистрирован. Выполните вход.',
      );
    }

    return {
      provider: pending.provider,
      email: pending.email,
      emailVerified: pending.emailVerified,
      name: pending.name,
      firstName: pending.firstName,
      lastName: pending.lastName,
    };
  }

  async signup(input: {
    oauthToken: string;
    registrationToken?: string;
    email: string;
    name?: string;
    customerCityId?: string;
    accountKind: 'CUSTOMER' | 'PROVIDER';
    acceptedLegal: { terms: string; privacy: string; consent: string };
  }) {
    const submittedEmail = input.email.trim().toLowerCase();
    const submittedName = input.name?.trim() || undefined;
    const customerCityId = input.customerCityId?.trim() || undefined;

    if (input.accountKind === 'CUSTOMER') {
      if (!submittedName) throw new BadRequestException('Укажите имя');
      if (!customerCityId) throw new BadRequestException('Выберите город');
    }

    if (customerCityId !== undefined) {
      if (!this.isUuid(customerCityId)) {
        throw new BadRequestException('Invalid customerCityId');
      }
      await assertActiveSelectableCity(this.prisma, customerCityId);
    }

    const versions = await this.legalDocs.assertCurrentVersions({
      terms: input.acceptedLegal.terms,
      privacy: input.acceptedLegal.privacy,
      consent: input.acceptedLegal.consent,
    });

    const tokenHash = sha256Hex(input.oauthToken.trim());

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const pending = await tx.oAuthPendingRegistration.findFirst({
        where: {
          tokenHash,
          expiresAt: { gt: now },
        },
      });

      if (!pending) {
        throw new ForbiddenException(
          'Сессия регистрации истекла. Начните вход через провайдера ещё раз.',
        );
      }

      await lockContactEmail(tx, submittedEmail);

      let emailVerifiedAt: Date;
      if (pending.emailVerified && pending.email) {
        if (submittedEmail !== pending.email) {
          throw new BadRequestException(
            'Email не совпадает с подтверждённым адресом провайдера',
          );
        }
        emailVerifiedAt = now;
      } else {
        if (!input.registrationToken) {
          throw new ForbiddenException(
            'Подтвердите email кодом из письма, чтобы завершить регистрацию.',
          );
        }
        emailVerifiedAt = await consumeRegistrationVerification(
          tx,
          submittedEmail,
          input.registrationToken,
        );
      }

      const existingAccount = await tx.account.findUnique({
        where: {
          provider_providerAccountId: {
            provider: pending.provider,
            providerAccountId: pending.providerAccountId,
          },
        },
        select: { id: true },
      });
      if (existingAccount) {
        throw new ConflictException('Этот аккаунт провайдера уже привязан');
      }

      const existingUser = await tx.user.findUnique({
        where: { email: submittedEmail },
        select: { id: true },
      });
      if (existingUser) {
        throw new ConflictException('user already exists');
      }

      const deletedPending = await tx.oAuthPendingRegistration.deleteMany({
        where: { id: pending.id },
      });
      if (deletedPending.count !== 1) {
        throw new ForbiddenException(
          'Сессия регистрации уже использована. Выполните вход.',
        );
      }

      await tx.emailVerification.deleteMany({
        where: { email: submittedEmail, userId: null },
      });

      const resolvedName =
        input.accountKind === 'CUSTOMER'
          ? submittedName
          : submittedName || pending.name || undefined;

      const user = await tx.user.create({
        data: {
          email: submittedEmail,
          emailVerified: emailVerifiedAt,
          name: resolvedName,
          passwordHash: null,
          customerCityId,
          accountKind: input.accountKind,
        },
        select: {
          id: true,
          email: true,
          name: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.account.create({
        data: {
          userId: user.id,
          type: 'oauth',
          provider: pending.provider,
          providerAccountId: pending.providerAccountId,
        },
      });

      await tx.legalAcceptance.createMany({
        data: [
          {
            userId: user.id,
            docId: 'TERMS',
            version: versions.terms,
            context: 'SIGNUP',
          },
          {
            userId: user.id,
            docId: 'PRIVACY',
            version: versions.privacy,
            context: 'SIGNUP',
          },
          {
            userId: user.id,
            docId: 'CONSENT',
            version: versions.consent,
            context: 'SIGNUP',
          },
        ],
      });

      const loginTicket = generateProofToken();
      await tx.authLoginTicket.create({
        data: {
          tokenHash: sha256Hex(loginTicket),
          userId: user.id,
          expiresAt: new Date(now.getTime() + LOGIN_TICKET_LIFETIME_MS),
        },
      });

      const changedRequestIds =
        input.accountKind === 'CUSTOMER'
          ? await connectVerifiedCustomerWork(tx, { userId: user.id })
          : [];

      return {
        ...user,
        loginTicket,
        changedRequestIds,
      };
    });
  }

  async consumeLoginTicket(ticket: string): Promise<AuthorizedUser> {
    const tokenHash = sha256Hex(ticket.trim());

    const userId = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.authLoginTicket.deleteMany({
        where: { expiresAt: { lte: now } },
      });

      const row = await tx.authLoginTicket.findUnique({
        where: { tokenHash },
        select: { id: true, userId: true, expiresAt: true },
      });

      if (!row || row.expiresAt.getTime() <= now.getTime()) {
        throw new UnauthorizedException('Invalid or expired login ticket');
      }

      const consumed = await tx.authLoginTicket.deleteMany({
        where: { id: row.id, expiresAt: { gt: now } },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException('Login ticket already consumed');
      }

      return row.userId;
    });

    const authUser = await this.authService.getUserAuthContext(userId);
    if (!authUser) {
      throw new UnauthorizedException('User account is unavailable');
    }

    return authUser;
  }
}
