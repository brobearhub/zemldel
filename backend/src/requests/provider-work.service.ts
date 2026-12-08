import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma, ProviderWorkStatus } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuthService } from '../auth/auth.service';
import { readPasswordResetConfig } from '../auth/mail/create-mail-sender';
import { LogMailSender } from '../auth/mail/log-mail-sender';
import { MAIL_SENDER, type MailSender } from '../auth/mail/mail-sender';
import { assertActiveSelectableCity } from '../cities/city-validation';
import { withWriteOperation } from '../common/idempotency/write-operation';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildClientRequestCreatedMail,
  formatMailRequestTitle,
} from '../provider-clients/client-mail-template';
import {
  connectVerifiedCustomerWork,
  lockProviderClient,
} from '../provider-clients/provider-client-record';
import { parseFixedServicePriceRubles } from './lib/service-price-rubles';

type CreateInput = {
  serviceId?: string;
  message?: string;
  requestCityId?: string;
  location?: string;
  operationId?: string;
};
const noteType = 'PROVIDER_INTERNAL_NOTE';
const TERMINAL_REQUEST_STATUSES = [
  'ACCEPTED',
  'COMPLETED',
  'CANCELLED',
  'CLOSED',
];
const CLIENT_INVITATION_TTL_MS = 30 * 24 * 60 * 60_000;
const CLIENT_MAIL_COOLDOWN_MS = 24 * 60 * 60_000;

async function authorName(tx: Prisma.TransactionClient, actorId: string) {
  const actor = await tx.user.findUniqueOrThrow({
    where: { id: actorId },
    select: { firstName: true, lastName: true, name: true, email: true },
  });
  return (
    [actor.firstName, actor.lastName].filter(Boolean).join(' ').trim() ||
    actor.name?.trim() ||
    actor.email
  );
}

function noteDto(event: {
  id: string;
  createdAt: Date;
  payload: Prisma.JsonValue;
}) {
  const payload = event.payload;
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    typeof payload.text !== 'string' ||
    typeof payload.authorName !== 'string'
  )
    throw new Error('Invalid provider note');
  return {
    id: event.id,
    text: payload.text,
    authorName: payload.authorName,
    createdAt: event.createdAt.toISOString(),
  };
}

@Injectable()
export class ProviderWorkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    @Optional()
    @Inject(MAIL_SENDER)
    private readonly mail: MailSender = new LogMailSender(),
  ) {}

  private async providerId(actorId: string) {
    const ctx = await this.auth.getOrderManagementContext(actorId, 'read');
    if (!ctx.providerId || ctx.isPlatformAdmin)
      throw new ForbiddenException('Требуется профиль исполнителя');
    return ctx.providerId;
  }

  async create(
    actorId: string,
    clientId: string,
    input: CreateInput,
    onConnected?: (requestIds: string[]) => void,
  ) {
    const providerId = await this.providerId(actorId);
    const message = input.message?.trim() || null;
    if (!input.serviceId && !message)
      throw new BadRequestException('Опишите задачу клиента');
    const result = await this.prisma.$transaction(async (tx) => {
      const client = await lockProviderClient(tx, providerId, clientId);
      const op = await withWriteOperation(
        tx,
        {
          actorUserId: actorId,
          scope: 'provider-client-request:' + clientId,
          key: input.operationId,
          input,
        },
        async () => {
          const service = input.serviceId
            ? await tx.service.findFirst({
                where: {
                  id: input.serviceId,
                  providerId,
                  status: 'PUBLISHED',
                },
                select: { id: true, price: true },
              })
            : null;
          if (input.serviceId && !service)
            throw new NotFoundException(
              'Услуга не найдена в профиле исполнителя',
            );
          if (input.requestCityId) {
            await assertActiveSelectableCity(tx, input.requestCityId);
          }
          const price = parseFixedServicePriceRubles(service?.price);
          return tx.request.create({
            data: {
              providerId,
              providerClientId: client.id,
              providerWorkStatus: 'PLANNED',
              lockedAt: new Date(),
              status: 'DISCUSSING',
              serviceId: service?.id,
              customerUserId: client.customerUserId,
              customerEmail: client.email,
              customerName: client.name,
              message,
              requestCityId: input.requestCityId,
              location: input.location?.trim() || null,
              servicePriceRubles: price,
              totalAmountRubles: price,
              events: {
                create: {
                  type: 'PROVIDER_CREATED_REQUEST',
                  actorUserId: actorId,
                  actorProviderId: providerId,
                  payload: {
                    status: 'PLANNED',
                    authorName: await authorName(tx, actorId),
                  },
                },
              },
              ...(price != null && {
                priceProposals: {
                  create: {
                    amountRubles: price,
                    authorSide: 'PROVIDER',
                    proposedByUserId: actorId,
                    providerId,
                    isDirectSet: true,
                  },
                },
              }),
            },
            select: { id: true },
          });
        },
      );
      const changedRequestIds = client.customerUserId
        ? []
        : await connectVerifiedCustomerWork(tx, { clientId });
      return { ...op.value, changedRequestIds };
    });
    onConnected?.(result.changedRequestIds);
    return { id: result.id };
  }

  private async requirePrivateRequest(
    db: Pick<Prisma.TransactionClient, 'request'>,
    providerId: string,
    id: string,
  ) {
    const row = await db.request.findFirst({
      where: { id, providerId, providerWorkStatus: { not: null } },
      select: {
        status: true,
        providerWorkStatus: true,
        providerClientId: true,
        customerEmail: true,
        providerClient: { select: { email: true } },
      },
    });
    if (!row) throw new NotFoundException('Приватная заявка не найдена');
    return row;
  }

  async setStatus(actorId: string, id: string, status: ProviderWorkStatus) {
    const providerId = await this.providerId(actorId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Request" WHERE id = ${id}::uuid AND "providerId" = ${providerId}::uuid FOR UPDATE`;
      const row = await this.requirePrivateRequest(tx, providerId, id);
      if (row.providerWorkStatus !== status) {
        if (TERMINAL_REQUEST_STATUSES.includes(row.status)) {
          throw new ConflictException('Работа по этой заявке завершена');
        }
        await tx.request.update({
          where: { id },
          data: {
            providerWorkStatus: status,
            events: {
              create: {
                type: 'PROVIDER_WORK_STATUS_CHANGED',
                actorUserId: actorId,
                actorProviderId: providerId,
                payload: {
                  previous: row.providerWorkStatus,
                  status,
                  authorName: await authorName(tx, actorId),
                },
              },
            },
          },
        });
      }
      return { status };
    });
  }

  async history(actorId: string, id: string) {
    const providerId = await this.providerId(actorId);
    const row = await this.requirePrivateRequest(this.prisma, providerId, id);
    const rows = await this.prisma.requestEvent.findMany({
      where: {
        requestId: id,
        actorProviderId: providerId,
        type: {
          in: ['PROVIDER_CREATED_REQUEST', 'PROVIDER_WORK_STATUS_CHANGED'],
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true, payload: true },
    });
    const events = rows.map((item) => {
      const data = item.payload as {
        status: ProviderWorkStatus;
        authorName: string;
      };
      return {
        id: item.id,
        createdAt: item.createdAt.toISOString(),
        status: data.status,
        authorName: data.authorName,
      };
    });
    const effectiveEmail =
      row.providerClient?.email ??
      row.customerEmail?.trim().toLowerCase() ??
      null;
    const canSend = Boolean(
      row.providerClientId &&
      effectiveEmail &&
      !TERMINAL_REQUEST_STATUSES.includes(row.status),
    );
    const lastMail =
      row.providerClientId && effectiveEmail
        ? await this.prisma.providerClientMail.findFirst({
            where: {
              requestId: id,
              email: effectiveEmail,
              kind: 'REQUEST_CREATED',
            },
            orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
            select: { sentAt: true },
          })
        : null;
    return {
      events,
      clientMail: {
        canSend,
        email: effectiveEmail,
        sentAt: lastMail ? lastMail.sentAt.toISOString() : null,
        nextSendAt: lastMail
          ? new Date(
              lastMail.sentAt.getTime() + CLIENT_MAIL_COOLDOWN_MS,
            ).toISOString()
          : null,
      },
    };
  }

  async sendClientEmail(actorId: string, id: string) {
    const providerId = await this.providerId(actorId);
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + CLIENT_INVITATION_TTL_MS);

    const prepared = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Request" WHERE id = ${id}::uuid AND "providerId" = ${providerId}::uuid FOR UPDATE`;
      const row = await tx.request.findFirst({
        where: { id, providerId, providerWorkStatus: { not: null } },
        select: {
          id: true,
          status: true,
          providerClientId: true,
          number: true,
          message: true,
          service: { select: { title: true } },
          provider: { select: { name: true } },
        },
      });
      if (!row) throw new NotFoundException('Приватная заявка не найдена');
      if (TERMINAL_REQUEST_STATUSES.includes(row.status))
        throw new ConflictException('Работа по этой заявке завершена');
      if (!row.providerClientId)
        throw new ConflictException('К заявке не привязан клиент');
      const client = await lockProviderClient(
        tx,
        providerId,
        row.providerClientId,
      );
      const last = await tx.providerClientMail.findFirst({
        where: {
          requestId: id,
          email: client.email,
          kind: 'REQUEST_CREATED',
        },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
        select: { sentAt: true },
      });
      if (
        last &&
        last.sentAt.getTime() + CLIENT_MAIL_COOLDOWN_MS > now.getTime()
      ) {
        throw new ConflictException(
          'Письмо о создании заявки уже отправлено. Повторно можно отправить раз в сутки.',
        );
      }
      const created = await tx.providerClientMail.create({
        data: {
          providerId,
          providerClientId: client.id,
          requestId: row.id,
          kind: 'REQUEST_CREATED',
          email: client.email,
          tokenHash,
          sentAt: now,
          expiresAt,
        },
        select: { id: true },
      });
      return {
        mailId: created.id,
        email: client.email,
        clientName: client.name,
        providerName: row.provider?.name ?? 'Исполнитель',
        requestTitle: formatMailRequestTitle({
          number: row.number,
          message: row.message,
          service: row.service,
        }),
      };
    });

    const origin = readPasswordResetConfig().frontendUrl;
    try {
      await this.mail.send({
        to: prepared.email,
        ...buildClientRequestCreatedMail({
          origin,
          token,
          providerName: prepared.providerName,
          clientEmail: prepared.email,
          clientName: prepared.clientName,
          requestTitle: prepared.requestTitle,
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
      email: prepared.email,
      sentAt: now.toISOString(),
      nextSendAt: new Date(
        now.getTime() + CLIENT_MAIL_COOLDOWN_MS,
      ).toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
  }

  async listNotes(actorId: string, id: string) {
    const providerId = await this.providerId(actorId);
    await this.requirePrivateRequest(this.prisma, providerId, id);
    const notes = await this.prisma.requestEvent.findMany({
      where: { requestId: id, actorProviderId: providerId, type: noteType },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, payload: true, createdAt: true },
    });
    return notes.map(noteDto);
  }

  async addNote(
    actorId: string,
    id: string,
    input: { text: string; operationId?: string },
  ) {
    const providerId = await this.providerId(actorId);
    const text = input.text.trim();
    if (!text) throw new BadRequestException('Введите текст заметки');
    return this.prisma.$transaction(async (tx) => {
      await this.requirePrivateRequest(tx, providerId, id);
      const op = await withWriteOperation(
        tx,
        {
          actorUserId: actorId,
          scope: 'provider-work-note:' + id,
          key: input.operationId,
          input,
        },
        async () => {
          return noteDto(
            await tx.requestEvent.create({
              data: {
                requestId: id,
                actorProviderId: providerId,
                actorUserId: actorId,
                type: noteType,
                payload: { text, authorName: await authorName(tx, actorId) },
              },
            }),
          );
        },
      );
      return op.value;
    });
  }
}
