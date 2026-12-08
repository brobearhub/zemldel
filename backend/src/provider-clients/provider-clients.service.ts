import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestStatus } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { readPasswordResetConfig } from '../auth/mail/create-mail-sender';
import { LogMailSender } from '../auth/mail/log-mail-sender';
import { MAIL_SENDER, type MailSender } from '../auth/mail/mail-sender';
import { assertContactEmail, lockContactEmail } from '../common/contact-email';
import {
  buildClientRegistrationMail,
  formatMailRequestTitle,
} from './client-mail-template';
import {
  attachClientRequests,
  connectVerifiedCustomerWork,
  ensureProviderClient,
  lockProviderClient,
} from './provider-client-record';

const clientSelect = {
  id: true,
  name: true,
  email: true,
  customerUserId: true,
  source: true,
  createdAt: true,
  invitationExpiresAt: true,
} satisfies Prisma.ProviderClientSelect;

const summaryRequestSelect = {
  status: true,
  createdAt: true,
  service: { select: { title: true } },
} satisfies Prisma.RequestSelect;

type ClientRow = Prisma.ProviderClientGetPayload<{
  select: typeof clientSelect;
}>;
type OrderRow = Prisma.RequestGetPayload<{
  select: typeof summaryRequestSelect;
}>;

function summarize(client: ClientRow, requests: OrderRow[]) {
  const { invitationExpiresAt, ...contact } = client;
  const statuses: Partial<Record<RequestStatus, number>> = {};
  const titles = new Set<string>();
  for (const row of requests) {
    statuses[row.status] = (statuses[row.status] ?? 0) + 1;
    if (titles.size < 3 && row.service?.title) titles.add(row.service.title);
  }
  const invited =
    invitationExpiresAt && invitationExpiresAt.getTime() > Date.now();
  const status = contact.customerUserId
    ? 'CONNECTED'
    : invited
      ? 'INVITED'
      : 'CONTACT';
  return {
    ...contact,
    status,
    ordersCount: requests.length,
    lastOrderAt: requests[0]?.createdAt ?? null,
    recentServiceTitles: [...titles],
    statuses,
  };
}

const INVALID_LINK =
  'Ссылка недействительна. Попросите исполнителя создать новую.';
const CLIENT_INVITATION_TTL_MS = 30 * 24 * 60 * 60_000;
const CLIENT_MAIL_COOLDOWN_MS = 24 * 60 * 60_000;

function invitationHash(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new GoneException(INVALID_LINK);
  return createHash('sha256').update(token).digest('hex');
}

// A provider can compare two issued links without exposing the stored token verifier.
function invitationVersion(hash: string) {
  return createHash('sha256').update(hash).digest('base64url');
}

@Injectable()
export class ProviderClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    @Optional()
    @Inject(MAIL_SENDER)
    private readonly mail: MailSender = new LogMailSender(),
  ) {}

  async providerFor(userId: string) {
    const ctx = await this.auth.getOrderManagementContext(userId, 'read');
    if (ctx.isPlatformAdmin || !ctx.providerId)
      throw new ForbiddenException('Доступен кабинет исполнителя');
    return ctx.providerId;
  }

  async list(providerId: string) {
    const rows = await this.prisma.providerClient.findMany({
      where: { providerId },
      select: {
        ...clientSelect,
        requests: {
          where: { providerId },
          select: summaryRequestSelect,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(({ requests, ...client }) => summarize(client, requests));
  }

  async detail(providerId: string, id: string) {
    const row = await this.prisma.providerClient.findFirst({
      where: { providerId, id },
      select: {
        ...clientSelect,
        invitationHash: true,
        requests: {
          where: { providerId },
          orderBy: { createdAt: 'desc' },
          select: {
            ...summaryRequestSelect,
            id: true,
            number: true,
            message: true,
            providerWorkStatus: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Клиент не найден');
    const lastRegistrationMail = await this.prisma.providerClientMail.findFirst(
      {
        where: {
          providerClientId: id,
          email: row.email,
          kind: 'REGISTRATION',
        },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
        select: { sentAt: true },
      },
    );
    const { requests, invitationHash: hash, ...client } = row;
    const summary = summarize(client, requests);
    return {
      ...summary,
      invitationVersion:
        summary.status === 'INVITED' && hash ? invitationVersion(hash) : null,
      invitationExpiresAt:
        summary.status === 'INVITED' ? client.invitationExpiresAt : null,
      registrationEmailSentAt: lastRegistrationMail
        ? lastRegistrationMail.sentAt
        : null,
      registrationEmailNextAt: lastRegistrationMail
        ? new Date(
            lastRegistrationMail.sentAt.getTime() + CLIENT_MAIL_COOLDOWN_MS,
          )
        : null,
      requests: requests.map(({ service, ...r }) => ({
        ...r,
        serviceTitle: service?.title ?? null,
      })),
    };
  }

  async create(
    providerId: string,
    body: { email: string; name?: string | null },
  ) {
    const email = assertContactEmail(body.email).toLowerCase();
    const id = await this.prisma.$transaction(async (tx) => {
      await lockContactEmail(tx, email);
      return ensureProviderClient(
        tx,
        providerId,
        email,
        body.name?.trim() || null,
        'MANUAL',
      );
    });
    return this.detail(providerId, id);
  }

  async edit(
    providerId: string,
    id: string,
    body: { email?: string; name?: string | null },
  ) {
    const email =
      body.email === undefined
        ? undefined
        : assertContactEmail(body.email).toLowerCase();
    const name =
      body.name === undefined ? undefined : body.name?.trim() || null;
    let changedRequestIds: string[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        if (email !== undefined) await lockContactEmail(tx, email);
        const client = await lockProviderClient(tx, providerId, id);
        const changeEmail = email !== undefined && email !== client.email;
        if (changeEmail && client.customerUserId)
          throw new ConflictException(
            'Почту подключённого клиента изменить нельзя',
          );
        await tx.providerClient.update({
          where: { id },
          data: {
            name,
            ...(changeEmail && {
              email,
              invitationHash: null,
              invitationExpiresAt: null,
            }),
          },
        });
        if (changeEmail) {
          await tx.providerClientMail.updateMany({
            where: { providerClientId: id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
        if (changeEmail || name !== undefined) {
          const updated = await tx.request.updateMany({
            where: {
              providerId,
              providerClientId: id,
              providerWorkStatus: { not: null },
              customerUserId: null,
            },
            data: { customerEmail: email, customerName: name },
          });
          if (changeEmail && updated.count) {
            changedRequestIds = await connectVerifiedCustomerWork(tx, {
              clientId: id,
            });
          }
        }
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('У вас уже есть клиент с этим email');
      }
      throw err;
    }
    return { ...(await this.detail(providerId, id)), changedRequestIds };
  }

  async issue(providerId: string, id: string) {
    const token = randomBytes(32).toString('base64url');
    const hash = invitationHash(token);
    const expiresAt = new Date(Date.now() + CLIENT_INVITATION_TTL_MS);
    await this.prisma.$transaction(async (tx) => {
      const client = await lockProviderClient(tx, providerId, id);
      if (client.customerUserId)
        throw new ConflictException('Клиент уже подключён');
      await tx.providerClient.update({
        where: { id },
        data: {
          invitationHash: hash,
          invitationExpiresAt: expiresAt,
        },
      });
    });
    return {
      path: `/client-invitations/${token}`,
      expiresAt,
      version: invitationVersion(hash),
    };
  }

  async sendRegistrationEmail(providerId: string, id: string) {
    const token = randomBytes(32).toString('base64url');
    const hash = invitationHash(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + CLIENT_INVITATION_TTL_MS);

    const prepared = await this.prisma.$transaction(async (tx) => {
      const client = await lockProviderClient(tx, providerId, id);
      if (client.customerUserId)
        throw new ConflictException('Клиент уже подключён');
      const last = await tx.providerClientMail.findFirst({
        where: {
          providerClientId: id,
          email: client.email,
          kind: 'REGISTRATION',
        },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
        select: { sentAt: true },
      });
      if (
        last &&
        last.sentAt.getTime() + CLIENT_MAIL_COOLDOWN_MS > now.getTime()
      ) {
        throw new ConflictException(
          'Письмо о регистрации уже отправлено. Повторно можно отправить раз в сутки.',
        );
      }
      const provider = await tx.provider.findUniqueOrThrow({
        where: { id: providerId },
        select: { name: true },
      });
      const created = await tx.providerClientMail.create({
        data: {
          providerId,
          providerClientId: id,
          kind: 'REGISTRATION',
          email: client.email,
          tokenHash: hash,
          sentAt: now,
          expiresAt,
        },
        select: { id: true },
      });
      return {
        mailId: created.id,
        email: client.email,
        name: client.name,
        providerName: provider.name,
      };
    });

    const origin = readPasswordResetConfig().frontendUrl;
    try {
      await this.mail.send({
        to: prepared.email,
        ...buildClientRegistrationMail({
          origin,
          token,
          providerName: prepared.providerName,
          clientEmail: prepared.email,
          clientName: prepared.name,
        }),
      });
    } catch {
      await this.prisma.providerClientMail.deleteMany({
        where: { id: prepared.mailId },
      });
      throw new BadGatewayException(
        'Не удалось отправить письмо по почте. Попробуйте ещё раз.',
      );
    }

    return {
      sentAt: now,
      nextSendAt: new Date(now.getTime() + CLIENT_MAIL_COOLDOWN_MS),
      expiresAt,
    };
  }

  async revoke(providerId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const client = await lockProviderClient(tx, providerId, id);
      if (client.customerUserId)
        throw new ConflictException('Клиент уже подключён');
      await tx.providerClient.update({
        where: { id },
        data: { invitationHash: null, invitationExpiresAt: null },
      });
    });
    return { ok: true };
  }

  async preview(token: string) {
    const hash = invitationHash(token);
    const client = await this.prisma.providerClient.findUnique({
      where: { invitationHash: hash },
      select: {
        email: true,
        invitationExpiresAt: true,
        customerUserId: true,
        provider: { select: { name: true } },
      },
    });
    if (client) {
      if (
        !client.invitationExpiresAt ||
        client.invitationExpiresAt.getTime() <= Date.now()
      )
        throw new GoneException(INVALID_LINK);
      return {
        email: client.email,
        providerName: client.provider.name,
        expiresAt: client.invitationExpiresAt,
        accepted: Boolean(client.customerUserId),
      };
    }

    const mail = await this.prisma.providerClientMail.findUnique({
      where: { tokenHash: hash },
      select: {
        providerId: true,
        providerClientId: true,
        email: true,
        expiresAt: true,
        revokedAt: true,
        provider: { select: { name: true } },
        providerClient: { select: { email: true, customerUserId: true } },
        request: {
          select: {
            id: true,
            providerId: true,
            providerClientId: true,
            number: true,
            message: true,
            service: { select: { title: true } },
          },
        },
      },
    });
    if (
      !mail ||
      mail.revokedAt ||
      mail.expiresAt.getTime() <= Date.now() ||
      mail.email !== mail.providerClient.email
    )
      throw new GoneException(INVALID_LINK);

    const validRequest =
      mail.request &&
      mail.request.providerId === mail.providerId &&
      mail.request.providerClientId === mail.providerClientId
        ? mail.request
        : null;

    return {
      email: mail.providerClient.email,
      providerName: mail.provider.name,
      expiresAt: mail.expiresAt,
      accepted: Boolean(mail.providerClient.customerUserId),
      ...(validRequest
        ? {
            requestId: validRequest.id,
            requestTitle: formatMailRequestTitle(validRequest),
          }
        : {}),
    };
  }

  async accept(userId: string, token: string) {
    const hash = invitationHash(token);
    return this.prisma.$transaction(async (tx) => {
      const directCandidate = await tx.providerClient.findUnique({
        where: { invitationHash: hash },
        select: { id: true, providerId: true },
      });
      const mailCandidate = directCandidate
        ? null
        : await tx.providerClientMail.findUnique({
            where: { tokenHash: hash },
            select: {
              id: true,
              providerId: true,
              providerClientId: true,
            },
          });
      const providerId =
        directCandidate?.providerId ?? mailCandidate?.providerId;
      const clientId = directCandidate?.id ?? mailCandidate?.providerClientId;
      if (!providerId || !clientId) throw new GoneException(INVALID_LINK);

      const client = await lockProviderClient(tx, providerId, clientId);
      let mailRequestId: string | null = null;
      if (directCandidate) {
        if (
          client.invitationHash !== hash ||
          !client.invitationExpiresAt ||
          client.invitationExpiresAt.getTime() <= Date.now()
        )
          throw new GoneException(INVALID_LINK);
      } else {
        const mail = await tx.providerClientMail.findUnique({
          where: { tokenHash: hash },
          select: {
            email: true,
            expiresAt: true,
            revokedAt: true,
            requestId: true,
          },
        });
        if (
          !mail ||
          mail.revokedAt ||
          mail.expiresAt.getTime() <= Date.now() ||
          mail.email !== client.email
        )
          throw new GoneException(INVALID_LINK);
        mailRequestId = mail.requestId;
      }

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { accountKind: true, email: true, emailVerified: true },
      });
      if (
        !user ||
        !user.emailVerified ||
        user.email.trim().toLowerCase() !== client.email
      )
        throw new ForbiddenException(
          'Войдите с подтверждённой почтой, указанной в приглашении',
        );
      if (user.accountKind !== 'CUSTOMER')
        throw new ForbiddenException('Для подключения нужен аккаунт клиента');
      if (client.customerUserId && client.customerUserId !== userId)
        throw new GoneException(INVALID_LINK);

      const validRequest = mailRequestId
        ? await tx.request.findFirst({
            where: {
              id: mailRequestId,
              providerId: client.providerId,
              providerClientId: client.id,
            },
            select: { id: true },
          })
        : null;

      if (client.customerUserId)
        return {
          clientId: client.id,
          changedRequestIds: [],
          ...(validRequest ? { requestId: validRequest.id } : {}),
        };
      await tx.providerClient.update({
        where: { id: client.id },
        data: { customerUserId: userId },
      });
      const changedRequestIds = await attachClientRequests(
        tx,
        client.providerId,
        client.id,
        userId,
      );
      return {
        clientId: client.id,
        changedRequestIds,
        ...(validRequest ? { requestId: validRequest.id } : {}),
      };
    });
  }
}
