import {
  ConflictException,
  ForbiddenException,
  Injectable,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { consumeRegistrationVerification } from './email-verification.service';
import { connectVerifiedCustomerWork } from '../provider-clients/provider-client-record';
import { assertActiveSelectableCity } from '../cities/city-validation';
import { LegalDocsService } from '../legal-docs/legal-docs.service';
import {
  type AuthMembership,
  type AuthCity,
  canManageOrders,
  type AuthorizedUser,
  type OrderManagementAction,
  canManageServices,
  type ServiceManagementAction,
  toAuthPerson,
} from './authorization';

const userAuthSelect = {
  id: true,
  email: true,
  emailVerified: true,
  name: true,
  lastName: true,
  firstName: true,
  middleName: true,
  image: true,
  phone: true,
  systemRole: true,
  accountKind: true,
  activeProviderId: true,
  customerCity: {
    select: {
      id: true,
      name: true,
      regionCode: true,
      regionName: true,
    },
  },
  passwordHash: true,
  providerMemberships: {
    where: { status: 'ACTIVE' as const },
    select: {
      role: true,
      jobTitle: true,
      status: true,
      provider: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          image: true,
          city: {
            select: {
              id: true,
              name: true,
              regionCode: true,
              regionName: true,
            },
          },
          legalProfile: {
            select: {
              lastName: true,
              firstName: true,
              middleName: true,
            },
          },
        },
      },
    },
  },
};

type UserAuthRow = Prisma.UserGetPayload<{ select: typeof userAuthSelect }>;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly legalDocs: LegalDocsService,
  ) {}

  private isUuid(value: string) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private normalizeMemberships(
    memberships: Array<{
      jobTitle?: string | null;
      role: AuthMembership['role'];
      status: AuthMembership['status'];
      provider: {
        id: string;
        name: string;
        slug: string;
        type: AuthMembership['providerType'];
        image: string | null;
        city: AuthCity | null;
        legalProfile: {
          lastName: string | null;
          firstName: string | null;
          middleName: string | null;
        } | null;
      };
    }>,
  ): AuthMembership[] {
    return memberships.map((membership) => ({
      providerId: membership.provider.id,
      providerName: membership.provider.name,
      providerSlug: membership.provider.slug,
      providerType: membership.provider.type,
      providerCity: membership.provider.city,
      providerImage: membership.provider.image,
      providerPerson: toAuthPerson(membership.provider.legalProfile),
      jobTitle: membership.jobTitle ?? null,
      role: membership.role,
      status: membership.status,
    }));
  }

  private resolveActiveProviderId(
    activeProviderId: string | null,
    memberships: AuthMembership[],
  ) {
    if (
      activeProviderId &&
      memberships.some(
        (membership) => membership.providerId === activeProviderId,
      )
    ) {
      return activeProviderId;
    }

    return memberships[0]?.providerId ?? null;
  }

  private mapAuthorizedUser(user: UserAuthRow | null): AuthorizedUser | null {
    if (!user) return null;

    const memberships = this.normalizeMemberships(user.providerMemberships);

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      person: toAuthPerson(user),
      image: user.image,
      phone: user.phone,
      systemRole: user.systemRole,
      accountKind: user.accountKind,
      activeProviderId: this.resolveActiveProviderId(
        user.activeProviderId,
        memberships,
      ),
      customerCity: user.customerCity,
      memberships,
    };
  }

  async getUserAuthContext(
    userId: string,
    db: Pick<PrismaService, 'user'> = this.prisma,
  ): Promise<AuthorizedUser | null> {
    if (!this.isUuid(userId)) {
      return null;
    }

    const user = await db.user.findUnique({
      where: { id: userId },
      select: userAuthSelect,
    });

    return this.mapAuthorizedUser(user);
  }

  async validateCredentials(emailInput: string, password: string) {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: userAuthSelect,
    });

    if (!user?.passwordHash || !user.emailVerified) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const authUser = this.mapAuthorizedUser(user);
    if (!authUser) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const changedRequestIds =
      authUser.accountKind === 'CUSTOMER'
        ? await this.prisma.$transaction((tx) =>
            connectVerifiedCustomerWork(tx, { userId: authUser.id }),
          )
        : [];
    return { ...authUser, changedRequestIds };
  }

  async signup(input: {
    registrationToken: string;
    email: string;
    password: string;
    name?: string;
    customerCityId?: string;
    accountKind: 'CUSTOMER' | 'PROVIDER';
    acceptedLegal: { terms: string; privacy: string; consent: string };
  }) {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('user already exists');
    }

    const name = input.name?.trim() || undefined;
    const customerCityId = input.customerCityId?.trim() || undefined;
    if (input.accountKind === 'CUSTOMER') {
      if (!name) throw new BadRequestException('Укажите имя');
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

    const created = await this.prisma.$transaction(async (tx) => {
      const emailVerified = await consumeRegistrationVerification(
        tx,
        email,
        input.registrationToken,
      );
      const passwordHash = await bcrypt.hash(input.password, 10);
      const user = await tx.user.create({
        data: {
          email,
          emailVerified,
          name,
          passwordHash,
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

      const changedRequestIds =
        input.accountKind === 'CUSTOMER'
          ? await connectVerifiedCustomerWork(tx, { userId: user.id })
          : [];
      return { ...user, changedRequestIds };
    });

    return created;
  }

  async getServiceManagementContext(
    userId: string,
    action: ServiceManagementAction,
  ) {
    const user = await this.getUserAuthContext(userId);
    if (!user) {
      throw new UnauthorizedException('Unauthorized');
    }

    const context = canManageServices(user, action);
    if (!context) {
      throw new ForbiddenException('Forbidden');
    }

    return context;
  }

  async getOrderManagementContext(
    userId: string,
    action: OrderManagementAction,
  ) {
    const user = await this.getUserAuthContext(userId);
    if (!user) {
      throw new UnauthorizedException('Unauthorized');
    }

    const context = canManageOrders(user, action);
    if (!context) {
      throw new ForbiddenException('Forbidden');
    }

    return context;
  }
}
