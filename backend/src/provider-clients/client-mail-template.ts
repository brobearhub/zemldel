export type ClientMailPayload = {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
};

type BaseClientMailInput = {
  readonly origin: string;
  readonly token: string;
  readonly providerName: string;
  readonly clientEmail: string;
  readonly clientName?: string | null;
};

export type ClientRegistrationMailInput = BaseClientMailInput;

export type ClientRequestCreatedMailInput = BaseClientMailInput & {
  readonly requestTitle: string;
};

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/$/, '');
}

function buildAuthLinks(origin: string, token: string) {
  const cleanOrigin = normalizeOrigin(origin);
  const returnTo = `/client-invitations/${token}`;
  const encodedReturnTo = encodeURIComponent(returnTo);
  return {
    origin: cleanOrigin,
    invitationUrl: `${cleanOrigin}${returnTo}`,
    signUpUrl: `${cleanOrigin}/signup?account=customer&returnTo=${encodedReturnTo}`,
    signInUrl: `${cleanOrigin}/signin?returnTo=${encodedReturnTo}`,
  };
}

function greetingFor(clientName?: string | null): string {
  const trimmed = clientName?.trim();
  return trimmed ? `Здравствуйте, ${trimmed}!` : 'Здравствуйте!';
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

export function formatMailRequestTitle(request: {
  number: number | null;
  message: string | null;
  service?: { title: string } | null;
}): string {
  const serviceTitle = request.service?.title
    ? collapseWhitespace(request.service.title)
    : '';
  const messageTitle = request.message
    ? truncateText(collapseWhitespace(request.message), 80)
    : '';
  const numPrefix = request.number != null ? `№${request.number}` : '';

  if (numPrefix && serviceTitle) return `${numPrefix} · ${serviceTitle}`;
  if (serviceTitle) return serviceTitle;
  if (numPrefix && messageTitle) return `${numPrefix} · ${messageTitle}`;
  if (messageTitle) return messageTitle;
  if (numPrefix) return `Заявка ${numPrefix}`;
  return 'Новая заявка';
}

function renderZemledelEmailLayout(params: {
  readonly origin: string;
  readonly preheader: string;
  readonly heading: string;
  readonly providerName: string;
  readonly bodyHtml: string;
}): string {
  const safeOrigin = escapeHtml(params.origin);
  const logoSrc = `${safeOrigin}/zemledel-email-logo.png`;
  const safePreheader = escapeHtml(params.preheader);
  const safeHeading = escapeHtml(params.heading);
  const safeProviderName = escapeHtml(params.providerName);

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#f0f0e6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#1f2e25;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${safePreheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f0f0e6;width:100%;margin:0;padding:28px 12px;">
    <tr>
      <td align="center" style="padding:0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#ffffff;border:1px solid #dfe3db;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#006E4D;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #eceee8;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" style="vertical-align:middle;">
                    <a href="${safeOrigin}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;">
                      <img src="${logoSrc}" width="142" height="47" alt="Земледел" style="display:block;border:0;outline:none;text-decoration:none;width:142px;height:47px;" />
                    </a>
                  </td>
                </tr>
                <tr>
                  <td style="padding-top:10px;font-size:13px;line-height:18px;color:#6e7471;">
                    Платформа земельных и кадастровых услуг
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 12px 32px;">
              <h1 style="margin:0 0 18px 0;font-size:22px;line-height:29px;font-weight:700;color:#1b2d22;">
                ${safeHeading}
              </h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:12px 32px 28px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #eceee8;">
                <tr>
                  <td style="padding-top:20px;">
                    <p style="margin:0 0 6px 0;font-size:14px;line-height:20px;color:#6e7471;">
                      С уважением и заботой о ваших земельных задачах,
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="width:8px;height:8px;background-color:#FA5018;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>
                        <td style="padding-left:8px;font-size:15px;line-height:22px;font-weight:700;color:#325e49;">
                          Команда Земледел
                        </td>
                      </tr>
                    </table>
                    <p style="margin:6px 0 0 0;font-size:13px;line-height:19px;">
                      <a href="${safeOrigin}" target="_blank" rel="noopener noreferrer" style="color:#006E4D;text-decoration:underline;">
                        Сервис земельных и кадастровых услуг
                      </a>
                    </p>
                  </td>
                </tr>
                <tr>
                  <td style="padding-top:18px;font-size:12px;line-height:18px;color:#6e7471;">
                    Письмо отправлено по запросу исполнителя «${safeProviderName}» на платформе Земледел. Если письмо пришло к вам по ошибке, просто проигнорируйте его.
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildClientRegistrationMail(
  input: ClientRegistrationMailInput,
): ClientMailPayload {
  const links = buildAuthLinks(input.origin, input.token);
  const greeting = greetingFor(input.clientName);
  const subject = `Приглашение в личный кабинет от «${input.providerName}» — Земледел`;

  const safeGreeting = escapeHtml(greeting);
  const safeProvider = escapeHtml(input.providerName);
  const safeEmail = escapeHtml(input.clientEmail);
  const safeInvitationUrl = escapeHtml(links.invitationUrl);
  const safeSignUpUrl = escapeHtml(links.signUpUrl);
  const safeSignInUrl = escapeHtml(links.signInUrl);

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:23px;color:#1f2e25;">
      ${safeGreeting}
    </p>
    <p style="margin:0 0 18px 0;font-size:15px;line-height:23px;color:#1f2e25;">
      Исполнитель <strong>«${safeProvider}»</strong> приглашает вас в личный кабинет клиента на платформе Земледел. В кабинете вы сможете отслеживать ход работ, общаться в чате и получать документы по своим заявкам.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f8f5;border:1px solid #e2e7df;border-radius:12px;margin:0 0 22px 0;">
      <tr>
        <td style="padding:16px 18px;">
          <p style="margin:0 0 6px 0;font-size:13px;line-height:18px;color:#6e7471;">Исполнитель</p>
          <p style="margin:0 0 12px 0;font-size:15px;line-height:21px;font-weight:600;color:#1b2d22;">${safeProvider}</p>
          <p style="margin:0 0 4px 0;font-size:13px;line-height:18px;color:#6e7471;">Почта для регистрации или входа</p>
          <p style="margin:0;font-size:15px;line-height:21px;font-weight:600;color:#325e49;word-break:break-all;">${safeEmail}</p>
        </td>
      </tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;">
      <tr>
        <td align="center" style="background-color:#006E4D;border-radius:10px;">
          <a href="${safeSignUpUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
            Зарегистрироваться в кабинете
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 12px 0;font-size:14px;line-height:21px;color:#1f2e25;">
      Уже есть аккаунт на Земледеле? <a href="${safeSignInUrl}" target="_blank" rel="noopener noreferrer" style="color:#006E4D;font-weight:600;text-decoration:underline;">Войти в кабинет</a>
    </p>
    <p style="margin:0 0 10px 0;font-size:13px;line-height:20px;color:#6e7471;word-break:break-all;">
      Если кнопка не открывается, перейдите по ссылке приглашения:<br />
      <a href="${safeInvitationUrl}" target="_blank" rel="noopener noreferrer" style="color:#006E4D;text-decoration:underline;">${safeInvitationUrl}</a>
    </p>
    <p style="margin:0;font-size:13px;line-height:20px;color:#6e7471;">
      Используйте почту ${safeEmail}. Ссылка действует 30 дней.
    </p>
  `;

  const html = renderZemledelEmailLayout({
    origin: links.origin,
    preheader: `Исполнитель «${input.providerName}» приглашает вас в личный кабинет на Земледеле`,
    heading: 'Приглашение в личный кабинет',
    providerName: input.providerName,
    bodyHtml,
  });

  const text = [
    greeting,
    '',
    `Исполнитель «${input.providerName}» приглашает вас в личный кабинет клиента на Земледеле.`,
    'В кабинете вы сможете отслеживать ход работ, общаться в чате и получать документы по заявкам.',
    '',
    `Зарегистрироваться в кабинете: ${links.signUpUrl}`,
    `Уже есть аккаунт? Войти: ${links.signInUrl}`,
    `Открыть приглашение: ${links.invitationUrl}`,
    '',
    `Используйте email ${input.clientEmail}. Ссылка действует 30 дней.`,
    '',
    'С уважением и заботой о ваших земельных задачах,',
    'Команда Земледел',
    links.origin,
    '',
    `Письмо отправлено по запросу исполнителя «${input.providerName}» на платформе Земледел. Если письмо пришло к вам по ошибке, просто проигнорируйте его.`,
  ].join('\n');

  return { subject, text, html };
}

export function buildClientRequestCreatedMail(
  input: ClientRequestCreatedMailInput,
): ClientMailPayload {
  const links = buildAuthLinks(input.origin, input.token);
  const greeting = greetingFor(input.clientName);
  const subject = `Для вас создана заявка от «${input.providerName}» — Земледел`;

  const safeGreeting = escapeHtml(greeting);
  const safeProvider = escapeHtml(input.providerName);
  const safeEmail = escapeHtml(input.clientEmail);
  const safeRequestTitle = escapeHtml(input.requestTitle);
  const safeInvitationUrl = escapeHtml(links.invitationUrl);
  const safeSignUpUrl = escapeHtml(links.signUpUrl);
  const safeSignInUrl = escapeHtml(links.signInUrl);

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:23px;color:#1f2e25;">
      ${safeGreeting}
    </p>
    <p style="margin:0 0 18px 0;font-size:15px;line-height:23px;color:#1f2e25;">
      Исполнитель <strong>«${safeProvider}»</strong> создал для вас новую заявку на платформе Земледел.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f8f5;border:1px solid #e2e7df;border-left:4px solid #FA5018;border-radius:12px;margin:0 0 22px 0;">
      <tr>
        <td style="padding:16px 18px;">
          <p style="margin:0 0 4px 0;font-size:13px;line-height:18px;color:#6e7471;">Заявка</p>
          <p style="margin:0 0 12px 0;font-size:16px;line-height:22px;font-weight:700;color:#1b2d22;">${safeRequestTitle}</p>
          <p style="margin:0 0 4px 0;font-size:13px;line-height:18px;color:#6e7471;">Исполнитель</p>
          <p style="margin:0 0 12px 0;font-size:15px;line-height:21px;font-weight:600;color:#1b2d22;">${safeProvider}</p>
          <p style="margin:0 0 4px 0;font-size:13px;line-height:18px;color:#6e7471;">Почта клиента</p>
          <p style="margin:0;font-size:15px;line-height:21px;font-weight:600;color:#325e49;word-break:break-all;">${safeEmail}</p>
        </td>
      </tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;">
      <tr>
        <td align="center" style="background-color:#006E4D;border-radius:10px;">
          <a href="${safeInvitationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
            Открыть заявку
          </a>
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fafaf6;border:1px solid #eceee8;border-radius:10px;margin:0 0 14px 0;">
      <tr>
        <td style="padding:14px 16px;font-size:14px;line-height:21px;color:#1f2e25;">
          <p style="margin:0 0 8px 0;">
            Если аккаунта ещё нет — <a href="${safeSignUpUrl}" target="_blank" rel="noopener noreferrer" style="color:#006E4D;font-weight:600;text-decoration:underline;">зарегистрируйтесь с почтой ${safeEmail}</a>, и сразу после регистрации откроется ваша заявка.
          </p>
          <p style="margin:0;">
            Если аккаунт уже есть — <a href="${safeSignInUrl}" target="_blank" rel="noopener noreferrer" style="color:#006E4D;font-weight:600;text-decoration:underline;">войдите в кабинет</a>, чтобы перейти к заявке.
          </p>
        </td>
      </tr>
    </table>
    <p style="margin:0;font-size:13px;line-height:20px;color:#6e7471;">
      Используйте почту ${safeEmail}. Ссылка действует 30 дней.
    </p>
  `;

  const html = renderZemledelEmailLayout({
    origin: links.origin,
    preheader: `Новая заявка «${input.requestTitle}» от исполнителя «${input.providerName}»`,
    heading: 'Для вас создана новая заявка',
    providerName: input.providerName,
    bodyHtml,
  });

  const text = [
    greeting,
    '',
    `Исполнитель «${input.providerName}» создал для вас новую заявку на Земледеле: ${input.requestTitle}.`,
    '',
    `Открыть заявку: ${links.invitationUrl}`,
    `Если аккаунта ещё нет, зарегистрируйтесь с почтой ${input.clientEmail}: ${links.signUpUrl}`,
    `Если аккаунт уже есть, войдите в кабинет: ${links.signInUrl}`,
    '',
    'Ссылка действует 30 дней.',
    '',
    'С уважением и заботой о ваших земельных задачах,',
    'Команда Земледел',
    links.origin,
    '',
    `Письмо отправлено по запросу исполнителя «${input.providerName}» на платформе Земледел. Если письмо пришло к вам по ошибке, просто проигнорируйте его.`,
  ].join('\n');

  return { subject, text, html };
}
