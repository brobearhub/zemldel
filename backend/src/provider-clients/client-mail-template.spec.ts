import { describe, expect, it } from 'vitest';
import {
  buildClientRegistrationMail,
  buildClientRequestCreatedMail,
  escapeHtml,
  formatMailRequestTitle,
} from './client-mail-template';

describe('client-mail-template', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<script>"alert"&'1'`)).toBe(
      '&lt;script&gt;&quot;alert&quot;&amp;&#39;1&#39;',
    );
  });

  it('formats request title from number, service, and message', () => {
    expect(
      formatMailRequestTitle({
        number: 42,
        message: 'Описание',
        service: { title: 'Межевание участка' },
      }),
    ).toBe('№42 · Межевание участка');
    expect(
      formatMailRequestTitle({
        number: null,
        message: '  Первая   строка\nвторая  ',
        service: null,
      }),
    ).toBe('Первая строка вторая');
    expect(
      formatMailRequestTitle({
        number: 15,
        message: null,
        service: null,
      }),
    ).toBe('Заявка №15');
  });

  it('builds registration email with Земледел logo, signature, and auth links', () => {
    const token = 'a'.repeat(43);
    const mail = buildClientRegistrationMail({
      origin: 'https://zemledel.ru/',
      token,
      providerName: 'Бюро <Кадастр>',
      clientEmail: 'client@example.org',
      clientName: 'Анна',
    });

    expect(mail.subject).toBe(
      'Приглашение в личный кабинет от «Бюро <Кадастр>» — Земледел',
    );
    expect(mail.html).toContain('https://zemledel.ru/zemledel-email-logo.png');
    expect(mail.html).toContain('Команда Земледел');
    expect(mail.html).toContain('Бюро &lt;Кадастр&gt;');
    expect(mail.html).toContain('Здравствуйте, Анна!');
    const encodedReturnTo = encodeURIComponent(`/client-invitations/${token}`);
    expect(mail.html).toContain(
      `https://zemledel.ru/signup?account=customer&amp;returnTo=${encodedReturnTo}`,
    );
    expect(mail.html).toContain(
      `https://zemledel.ru/signin?returnTo=${encodedReturnTo}`,
    );
    expect(mail.text).toContain('Команда Земледел');
    expect(mail.text).toContain('Ссылка действует 30 дней.');
    expect(mail.html).toContain('Ссылка действует 30 дней.');
    expect(mail.text).toContain(
      `https://zemledel.ru/client-invitations/${token}`,
    );
  });

  it('builds request-created email with request summary, logo, and team signature', () => {
    const token = 'b'.repeat(43);
    const mail = buildClientRequestCreatedMail({
      origin: 'https://zemledel.ru',
      token,
      providerName: 'ГеоСервис',
      clientEmail: 'owner@example.org',
      clientName: null,
      requestTitle: '№7 · Вынос границ "Север"',
    });

    expect(mail.subject).toBe(
      'Для вас создана заявка от «ГеоСервис» — Земледел',
    );
    expect(mail.html).toContain('https://zemledel.ru/zemledel-email-logo.png');
    expect(mail.html).toContain('№7 · Вынос границ &quot;Север&quot;');
    expect(mail.html).toContain('Команда Земледел');
    expect(mail.html).toContain(
      `https://zemledel.ru/client-invitations/${token}`,
    );
    expect(mail.text).toContain('Открыть заявку:');
    expect(mail.text).toContain('Ссылка действует 30 дней.');
    expect(mail.html).toContain('Ссылка действует 30 дней.');
    expect(mail.text).toContain('Команда Земледел');
  });
});
