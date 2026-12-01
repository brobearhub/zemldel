import {
  BadRequestException,
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import crypto from 'crypto';
import { createHash } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import { assertContactPhone } from '../common/contact-phone';
import { assertContactEmail } from '../common/contact-email';
import { assertActiveSelectableCity } from '../cities/city-validation';
import { CreateProviderDto } from './dto/create-provider.dto';
import { UpdateProviderPublicProfileDto } from './dto/update-provider-public-profile.dto';
import { AuthService } from '../auth/auth.service';
import { assertCanCreateProviderProfile } from '../auth/account-kind';
import {
  isPersonalProviderType,
  type ProviderType,
} from '../auth/authorization';
import {
  formatProviderName,
  formatPublicProviderName,
  formatUserName,
} from './provider-display-name';
import { collectProviderFieldErrors } from './provider-legal-details';
import { slugify } from './provider-slug';
import {
  CUSTOM_SLUG_PATTERN,
  lockProviderSlugs,
  providerSlugTaken,
} from './provider-slug-availability';
import { LegalDocsService } from '../legal-docs/legal-docs.service';
import { tariffsEnabled } from '../billing/plan-policy';
import { S3Service } from '../storage/s3.service';
import {
  serviceGeographySelect,
  servicePlacesFromRow,
  type ServiceGeographyRow,
} from '../services/service-places';

import { requireJobTitle } from './provider-job-title';
import { privateInvitationSelect } from './provider-team-select';

const publicTeamSelect = {
  id: true,
  role: true,
  jobTitle: true,
  user: {
    select: { firstName: true, lastName: true, name: true, image: true },
  },
} satisfies Prisma.ProviderMemberSelect;

const publicProviderSelect = {
  id: true,
  name: true,
  type: true,
  city: {
    select: {
      id: true,
      name: true,
      regionCode: true,
      regionName: true,
    },
  },
  slug: true,
  image: true,
  rating: true,
  reviewCount: true,
  subtitle: true,
  about: true,
  phone: true,
  email: true,
  useOwnEmail: true,
  verificationStatus: true,
  stats: true,
  services: {
    where: { status: 'PUBLISHED' },
    select: { id: true, title: true, ...serviceGeographySelect },
    orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
  },
  members: {
    where: { status: 'ACTIVE' },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    select: publicTeamSelect,
  },
  ownerUser: {
    select: {
      image: true,
      email: true,
    },
  },
} as const satisfies Prisma.ProviderSelect;

const providerSelect = {
  id: true,
  name: true,
  slug: true,
  type: true,
  ownerUserId: true,
  cityId: true,
  createdAt: true,
  updatedAt: true,
} as const;

const providerMemberSelect = {
  id: true,
  jobTitle: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
    },
  },
} as const;

const slugLength = 3; // 16 000 000 combinations

function isPersonalProfileUniqueConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error))
    return false;
  if (error.code !== 'P2002') return false;
  const meta =
    'meta' in error && typeof error.meta === 'object' && error.meta !== null
      ? error.meta
      : undefined;
  if (!meta || !('target' in meta)) return false;
  const target = meta.target;
  const text = Array.isArray(target)
    ? target
        .filter((item): item is string => typeof item === 'string')
        .join(' ')
    : typeof target === 'string'
      ? target
      : '';
  return text.includes('ownerUserId') || text.includes('one_personal_profile');
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function sha256Buffer(buf: Buffer) {
  return createHash('sha256').update(buf).digest('hex');
}

function sniffImageExt(buf: Buffer, mimeType: string) {
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) return null;
  if (mimeType === 'image/png') {
    if (
      buf.length >= 8 &&
      buf
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return '.png';
    }
    return null;
  }
  if (mimeType === 'image/jpeg') {
    if (
      buf.length >= 3 &&
      buf[0] === 0xff &&
      buf[1] === 0xd8 &&
      buf[2] === 0xff
    ) {
      return '.jpg';
    }
    return null;
  }
  if (mimeType === 'image/webp') {
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return '.webp';
    }
    return null;
  }
  return null;
}

function tryExtractKeyFromPublicUrl(input: { url: string; baseUrl: string }) {
  try {
    const u = new URL(input.url);
    const b = new URL(input.baseUrl);
    if (u.origin !== b.origin) return null;
    const key = u.pathname.replace(/^\//, '');
    return key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

type PublicProviderRow = {
  id: string;
  name: string;
  slug: string;
  type: ProviderType;
  rating: number | null;
  reviewCount: number;
  city: {
    id: string;
    name: string;
    regionCode: string;
    regionName: string;
  } | null;
  image: string | null;
  subtitle: string | null;
  about: string | null;
  phone: string | null;
  email: string | null;
  useOwnEmail: boolean;
  verificationStatus: string;
  stats: unknown;
  services: Array<ServiceGeographyRow & { id: string; title: string }>;
  members?: Array<
    Prisma.ProviderMemberGetPayload<{ select: typeof publicTeamSelect }>
  >;
  ownerUser: { image: string | null; email: string | null } | null;
};

@Injectable()
export class ProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly legalDocs: LegalDocsService,
    private readonly s3: S3Service,
  ) {}

  private async getActiveMembership(userId: string, providerId: string) {
    const membership = await this.prisma.providerMember.findUnique({
      where: {
        providerId_userId: {
          providerId,
          userId,
        },
      },
      select: {
        id: true,
        role: true,
        status: true,
      },
    });

    if (!membership || membership.status !== 'ACTIVE') {
      throw new ForbiddenException('Provider access denied');
    }

    return membership;
  }

  private async hasActiveMembership(userId: string, providerId: string) {
    const membership = await this.prisma.providerMember.findFirst({
      where: {
        userId,
        providerId,
        status: 'ACTIVE',
        role: { in: ['OWNER', 'MANAGER'] },
      },
      select: { id: true },
    });
    return Boolean(membership);
  }

  private isUuid(value: string) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private async ensureProviderOwner(userId: string, providerId: string) {
    const membership = await this.getActiveMembership(userId, providerId);

    if (membership.role !== 'OWNER') {
      throw new ForbiddenException('Only provider owner can manage members');
    }

    return membership;
  }

  private async ensureProviderManagerOrOwner(
    userId: string,
    providerId: string,
  ) {
    const membership = await this.getActiveMembership(userId, providerId);

    if (membership.role !== 'OWNER' && membership.role !== 'MANAGER') {
      throw new ForbiddenException('Provider access denied');
    }

    return membership;
  }

  async checkSlugAvailability(slug: string) {
    const normalized = slug.trim().toLowerCase();
    if (!CUSTOM_SLUG_PATTERN.test(normalized)) {
      return { available: false };
    }
    return { available: !(await providerSlugTaken(this.prisma, normalized)) };
  }

  async getPublicProviderProfile(
    providerId: string,
    actorUserId?: string | null,
  ) {
    const id = providerId?.trim();
    if (!id) {
      throw new BadRequestException('providerId is required');
    }

    const provider = await this.prisma.provider.findUnique({
      where: { id },
      select: publicProviderSelect,
    });

    if (!provider) {
      throw new NotFoundException('Provider not found');
    }

    const revealOwnerEmail = actorUserId
      ? await this.hasActiveMembership(actorUserId, id)
      : false;
    return this.toPublicProviderProfile(
      provider as unknown as PublicProviderRow,
      {
        revealOwnerEmail,
      },
    );
  }

  async getPublicProviderProfileBySlug(slug: string) {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) throw new NotFoundException('Provider not found');
    const provider = await this.prisma.provider.findUnique({
      where: { slug: normalized },
      select: publicProviderSelect,
    });
    if (!provider) throw new NotFoundException('Provider not found');
    return this.toPublicProviderProfile(
      provider as unknown as PublicProviderRow,
    );
  }

  async updatePublicProviderProfile(
    actorUserId: string,
    providerId: string,
    input: UpdateProviderPublicProfileDto,
  ) {
    const id = providerId?.trim();
    if (!id) {
      throw new BadRequestException('providerId is required');
    }

    const hasAnyField =
      input.name !== undefined ||
      input.jobTitle !== undefined ||
      input.subtitle !== undefined ||
      input.about !== undefined ||
      input.phone !== undefined ||
      input.email !== undefined ||
      input.useOwnEmail !== undefined ||
      input.stats !== undefined;
    if (!hasAnyField) {
      throw new BadRequestException('No fields to update');
    }

    const nextName =
      input.name !== undefined
        ? typeof input.name === 'string' && input.name.trim().length > 0
          ? input.name.trim()
          : null
        : undefined;

    if (nextName === null) {
      throw new BadRequestException('Invalid name');
    }

    if (nextName !== undefined || input.jobTitle !== undefined) {
      // Why: provider name is a public identifier in UI; only owner can change it.
      await this.ensureProviderOwner(actorUserId, id);
    } else {
      await this.ensureProviderManagerOrOwner(actorUserId, id);
    }

    const nextStats =
      input.stats !== undefined
        ? input.stats.map((s) => ({
            value: s.value.trim(),
            label: s.label.trim(),
          }))
        : undefined;

    const nextPhone =
      input.phone === undefined
        ? undefined
        : input.phone === null
          ? null
          : assertContactPhone(input.phone);

    const nextEmail =
      input.email === undefined
        ? undefined
        : input.email === null
          ? null
          : assertContactEmail(input.email);

    const nextJobTitle =
      input.jobTitle === undefined
        ? undefined
        : requireJobTitle(input.jobTitle);
    const updateProvider = (db: Prisma.TransactionClient) =>
      db.provider.update({
        where: { id },
        data: {
          name: nextName,
          subtitle: input.subtitle,
          about: input.about,
          phone: nextPhone,
          email: nextEmail,
          useOwnEmail: input.useOwnEmail,
          stats: nextStats,
        },
        select: publicProviderSelect,
      });

    const updated =
      nextJobTitle === undefined
        ? await updateProvider(this.prisma)
        : await this.prisma.$transaction(async (tx) => {
            await tx.providerMember.update({
              where: {
                providerId_userId: { providerId: id, userId: actorUserId },
              },
              data: { jobTitle: nextJobTitle },
            });
            return updateProvider(tx);
          });

    return this.toPublicProviderProfile(
      updated as unknown as PublicProviderRow,
      {
        revealOwnerEmail: true,
      },
    );
  }

  private toPublicProviderProfile(
    provider: PublicProviderRow,
    options?: { revealOwnerEmail?: boolean },
  ) {
    function isPublicStats(
      value: unknown,
    ): value is Array<{ value: string; label: string }> {
      if (!Array.isArray(value) || value.length > 3) return false;
      return value.every((item) => {
        if (typeof item !== 'object' || item === null) return false;
        const obj = item as Record<string, unknown>;
        return typeof obj.value === 'string' && typeof obj.label === 'string';
      });
    }

    // Пустые поля не подменяются выдуманными цифрами и статусом: новый профиль публичен без них.
    const subtitle = provider.subtitle?.trim() ?? '';
    const about = provider.about?.trim() ? provider.about.trim() : null;
    const stats = isPublicStats(provider.stats)
      ? provider.stats.map((s) => ({
          value: s.value.trim(),
          label: s.label.trim(),
        }))
      : [];

    return {
      id: provider.id,
      name: options?.revealOwnerEmail
        ? provider.name
        : formatPublicProviderName({
            type: provider.type,
            name: provider.name,
          }),
      slug: provider.slug,
      type: provider.type,
      rating: provider.rating,
      reviewCount: provider.reviewCount,
      city: provider.city,
      serviceGeography: (provider.services ?? []).map((service) => ({
        id: service.id,
        title: service.title,
        places: servicePlacesFromRow(service),
      })),
      providerImage: provider.image ?? null,
      image: provider.image ?? provider.ownerUser?.image ?? null,
      jobTitle:
        provider.members?.find((member) => member.role === 'OWNER')?.jobTitle ??
        null,
      team: (provider.members ?? []).map((member) => ({
        id: member.id,
        name:
          [member.user.firstName, member.user.lastName]
            .filter(Boolean)
            .join(' ') ||
          member.user.name ||
          'Сотрудник',
        image: member.user.image,
        jobTitle: member.jobTitle,
      })),
      subtitle,
      about,
      phone: provider.phone?.trim() ? provider.phone.trim() : null,
      email: provider.email?.trim() ? provider.email.trim() : null,
      useOwnEmail: provider.useOwnEmail,
      ...(options?.revealOwnerEmail
        ? { ownerEmail: provider.ownerUser?.email?.trim() || null }
        : {}),
      verified: provider.verificationStatus === 'VERIFIED',
      availabilityLabel: '',
      stats,
    };
  }

  async uploadProviderImage(input: {
    actorUserId: string;
    providerId: string;
    file: Express.Multer.File;
  }) {
    const providerId = input.providerId?.trim();
    if (!providerId) {
      throw new BadRequestException('providerId is required');
    }

    await this.ensureProviderManagerOrOwner(input.actorUserId, providerId);

    const bucket = this.s3.requirePublicBucket();
    const cdnBase = this.s3.requirePublicCdnBaseUrl();

    const buf = input.file.buffer as Buffer | undefined;
    if (!buf || buf.length === 0) {
      throw new BadRequestException('file is required');
    }

    const ext = sniffImageExt(buf, input.file.mimetype);
    if (!ext) {
      throw new BadRequestException('Unsupported image type');
    }

    const prev = await this.prisma.provider.findUnique({
      where: { id: providerId },
      select: { image: true },
    });
    if (!prev) {
      throw new NotFoundException('Provider not found');
    }

    const hash = sha256Buffer(buf);
    const key = `${this.s3.publicPrefix}providers/${providerId}/${hash}${ext}`;
    const url = `${cdnBase.replace(/\/+$/, '')}/${key}`;

    try {
      await this.s3.client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: buf,
          ACL: 'public-read',
          ContentType: input.file.mimetype,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
    } catch {
      throw new BadGatewayException('File storage unavailable');
    }

    const updated = await this.prisma.provider.update({
      where: { id: providerId },
      data: { image: url },
      select: publicProviderSelect,
    });

    const prevKey =
      prev?.image && this.s3.publicCdnBaseUrl
        ? tryExtractKeyFromPublicUrl({
            url: prev.image,
            baseUrl: this.s3.publicCdnBaseUrl,
          })
        : null;

    if (
      prevKey &&
      prevKey !== key &&
      prevKey.startsWith(`${this.s3.publicPrefix}providers/${providerId}/`)
    ) {
      await this.s3.client
        .send(new DeleteObjectCommand({ Bucket: bucket, Key: prevKey }))
        .catch(() => null);
    }

    return this.toPublicProviderProfile(
      updated as unknown as PublicProviderRow,
      {
        revealOwnerEmail: true,
      },
    );
  }

  async deleteProviderImage(input: {
    actorUserId: string;
    providerId: string;
  }) {
    const providerId = input.providerId?.trim();
    if (!providerId) {
      throw new BadRequestException('providerId is required');
    }

    await this.ensureProviderManagerOrOwner(input.actorUserId, providerId);

    const bucket = this.s3.requirePublicBucket();
    const prev = await this.prisma.provider.findUnique({
      where: { id: providerId },
      select: { image: true },
    });
    if (!prev) {
      throw new NotFoundException('Provider not found');
    }

    const updated = await this.prisma.provider.update({
      where: { id: providerId },
      data: { image: null },
      select: publicProviderSelect,
    });

    const prevKey =
      prev?.image && this.s3.publicCdnBaseUrl
        ? tryExtractKeyFromPublicUrl({
            url: prev.image,
            baseUrl: this.s3.publicCdnBaseUrl,
          })
        : null;

    if (
      prevKey &&
      prevKey.startsWith(`${this.s3.publicPrefix}providers/${providerId}/`)
    ) {
      await this.s3.client
        .send(new DeleteObjectCommand({ Bucket: bucket, Key: prevKey }))
        .catch(() => null);
    }

    return this.toPublicProviderProfile(
      updated as unknown as PublicProviderRow,
      {
        revealOwnerEmail: true,
      },
    );
  }

  async updateProviderSlug(userId: string, providerId: string, slug: string) {
    await this.ensureProviderOwner(userId, providerId);
    void slug;
    throw new BadRequestException(
      'Смена адреса стоит 1 000 ₽ и выполняется после оплаты в настройках профиля',
    );
  }

  private async generateUniqueSlug(
    base: string,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const baseSlug = slugify(base) || crypto.randomBytes(3).toString('hex');

    const exists = await providerSlugTaken(tx, baseSlug);
    if (!exists) return baseSlug;

    for (let i = 2; i <= 20; i++) {
      const candidate = `${baseSlug}-${i}`;
      const taken = await providerSlugTaken(tx, candidate);
      if (!taken) return candidate;
    }

    return `${baseSlug}-${crypto.randomBytes(slugLength).toString('hex')}`;
  }

  async createProvider(userId: string, body: CreateProviderDto) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountKind: true, systemRole: true },
    });
    if (!actor) {
      throw new ForbiddenException('Forbidden');
    }
    assertCanCreateProviderProfile(actor);

    const fieldErrors = collectProviderFieldErrors(body);
    if (Object.keys(fieldErrors).length > 0) {
      throw new BadRequestException({ fieldErrors });
    }

    const jobTitle = requireJobTitle(body.jobTitle);
    const cityId = body.cityId.trim();
    await assertActiveSelectableCity(this.prisma, cityId);

    const legal = body.legal;
    const contact = body.contact;
    const person =
      body.type === 'COMPANY'
        ? {
            firstName: contact?.firstName ?? '',
            lastName: contact?.lastName ?? '',
            middleName: contact?.middleName,
          }
        : {
            firstName: legal.firstName ?? '',
            lastName: legal.lastName ?? '',
            middleName: legal.middleName,
          };
    const name = formatProviderName({
      type: body.type,
      firstName: person.firstName,
      lastName: person.lastName,
      middleName: person.middleName,
      legalName: legal.legalName,
    });
    const userName = formatUserName(person.firstName, person.lastName);

    if (isPersonalProviderType(body.type)) {
      const existingPersonal = await this.prisma.provider.findFirst({
        where: {
          type: { in: ['INDIVIDUAL', 'SELF_EMPLOYED', 'SOLE_PROPRIETOR'] },
          ownerUserId: userId,
        },
        select: { id: true },
      });

      if (existingPersonal) {
        throw new ConflictException(
          'User already owns a personal provider profile',
        );
      }
    }

    let verifiedOfferVersion: string | null = null;
    if (tariffsEnabled()) {
      if (!body.offerVersion?.trim()) {
        throw new BadRequestException(
          'Нужно подтвердить ознакомление с офертой на платные услуги',
        );
      }
      const offerVersions = await this.legalDocs.assertCurrentVersions({
        offer: body.offerVersion,
      });
      verifiedOfferVersion = offerVersions.offer;
    }

    const provider = await this.prisma
      .$transaction(async (tx) => {
        await lockProviderSlugs(tx);
        const slug =
          body.slug?.trim().toLowerCase() ||
          (await this.generateUniqueSlug(name, tx));
        if (await providerSlugTaken(tx, slug))
          throw new ConflictException('Provider slug already exists');
        const createdProvider = await tx.provider.create({
          data: {
            name,
            slug,
            type: body.type,
            ownerUserId: userId,
            cityId,
            verificationStatus: 'NOT_VERIFIED',
          },
          select: providerSelect,
        });

        await tx.providerMember.create({
          data: {
            providerId: createdProvider.id,
            userId,
            role: 'OWNER',
            jobTitle,
            status: 'ACTIVE',
          },
        });

        await tx.providerLegalProfile.create({
          data: {
            providerId: createdProvider.id,
            lastName: body.type === 'COMPANY' ? null : person.lastName.trim(),
            firstName: body.type === 'COMPANY' ? null : person.firstName.trim(),
            middleName:
              body.type === 'COMPANY'
                ? null
                : person.middleName?.trim() || null,
            legalName:
              body.type === 'COMPANY' ? (legal.legalName ?? '').trim() : null,
            // Реквизиты подаются отдельно, на проверке, а не при создании профиля.
            inn: null,
            ogrn: null,
          },
        });

        await tx.user.update({
          where: { id: userId },
          data: {
            activeProviderId: createdProvider.id,
            firstName: person.firstName.trim(),
            lastName: person.lastName.trim(),
            middleName: person.middleName?.trim() || null,
            name: userName,
            // Один город шага профиля: локация исполнителя и город контактного лица.
            customerCityId: cityId,
          },
        });

        if (verifiedOfferVersion !== null) {
          await tx.legalAcceptance.create({
            data: {
              userId,
              docId: 'OFFER',
              version: verifiedOfferVersion,
              context: 'PROVIDER_ONBOARDING',
            },
          });
        }

        return createdProvider;
      })
      .catch((error: unknown) => {
        if (isPersonalProfileUniqueConflict(error)) {
          throw new ConflictException(
            'User already owns a personal provider profile',
          );
        }
        throw error;
      });

    const authContext = await this.authService.getUserAuthContext(userId);

    return {
      provider,
      authContext,
    };
  }

  async updateProviderCity(
    userId: string,
    providerId: string,
    input: { cityId?: string | null },
  ) {
    if (!providerId) {
      throw new BadRequestException('providerId is required');
    }

    let nextCityId: string | null | undefined = input.cityId;

    if (
      nextCityId !== undefined &&
      nextCityId !== null &&
      typeof nextCityId !== 'string'
    ) {
      throw new BadRequestException('Invalid cityId');
    }

    if (typeof nextCityId === 'string') {
      nextCityId = nextCityId.trim();
      if (nextCityId.length === 0) nextCityId = null;
    }

    if (nextCityId === undefined) {
      throw new BadRequestException('cityId is required');
    }

    await this.ensureProviderManagerOrOwner(userId, providerId);

    if (nextCityId !== null) {
      if (!this.isUuid(nextCityId)) {
        throw new BadRequestException('Invalid cityId');
      }
      await assertActiveSelectableCity(this.prisma, nextCityId);
    }

    const updated = await this.prisma.provider.update({
      where: { id: providerId },
      data: {
        cityId: nextCityId,
      },
      select: {
        id: true,
        cityId: true,
        city: {
          select: {
            id: true,
            name: true,
            regionCode: true,
            regionName: true,
          },
        },
        updatedAt: true,
      },
    });

    return {
      id: updated.id,
      cityId: updated.cityId,
      city: updated.city,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async getMyProviders(userId: string) {
    return this.prisma.providerMember.findMany({
      where: {
        userId,
        status: 'ACTIVE',
      },
      orderBy: {
        createdAt: 'asc',
      },
      select: {
        role: true,
        status: true,
        provider: {
          select: providerSelect,
        },
      },
    });
  }

  async activateProvider(userId: string, providerId: string) {
    await this.getActiveMembership(userId, providerId);

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        activeProviderId: providerId,
      },
    });

    return this.authService.getUserAuthContext(userId);
  }

  async getProviderMembers(userId: string, providerId: string) {
    const membership = await this.ensureProviderManagerOrOwner(
      userId,
      providerId,
    );

    const provider = await this.prisma.provider.findUnique({
      where: { id: providerId },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        teamInvitations:
          membership.role === 'OWNER'
            ? {
                where: { acceptedAt: null, revokedAt: null },
                orderBy: { createdAt: 'desc' },
                select: privateInvitationSelect,
              }
            : false,
        members: {
          orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
          select: providerMemberSelect,
        },
      },
    });

    if (!provider) {
      throw new NotFoundException('Provider not found');
    }

    return provider;
  }
}
