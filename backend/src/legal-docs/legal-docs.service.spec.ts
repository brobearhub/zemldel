import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LegalDocsController } from './legal-docs.controller';
import { LegalDocsService } from './legal-docs.service';
import { PublicOfferController } from '../public-offer/public-offer.controller';

const backendRoot = join(__dirname, '..', '..');

describe('LegalDocsService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('читает редакцию terms без тарифов по умолчанию и тарифную при TARIFFS_ENABLED=1', async () => {
    vi.stubEnv('TARIFFS_ENABLED', '0');
    const service = new LegalDocsService();
    const withoutTariffs = await service.getCurrent('terms');
    expect(withoutTariffs.id).toBe('terms');
    expect(withoutTariffs.version).toBe('2026-12-01');
    expect(withoutTariffs.markdown).not.toContain('/offer');
    expect(withoutTariffs.markdown).not.toContain('/pricing');

    vi.stubEnv('TARIFFS_ENABLED', '1');
    const withTariffs = await service.getCurrent('terms');
    expect(withTariffs.id).toBe('terms');
    expect(withTariffs.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(withTariffs.markdown).toContain('/offer');
    expect(withTariffs.markdown).toContain('/pricing');
  });

  it('скрывает оферту (404) при выключенных тарифах и открывает при TARIFFS_ENABLED=1', async () => {
    const service = new LegalDocsService();
    const legalController = new LegalDocsController(service);
    const offerController = new PublicOfferController(service);

    vi.stubEnv('TARIFFS_ENABLED', '0');
    expect(() => legalController.getCurrent('offer')).toThrow(
      NotFoundException,
    );
    await expect(offerController.getCurrent()).rejects.toThrow(
      NotFoundException,
    );

    vi.stubEnv('TARIFFS_ENABLED', '1');
    const offerDoc = await legalController.getCurrent('offer');
    expect(offerDoc.id).toBe('offer');
    const publicOffer = await offerController.getCurrent();
    expect(publicOffer.version).toBe(offerDoc.version);
  });

  it('кладёт markdown в dist/legal, откуда его берёт опубликованная сборка', () => {
    execFileSync('sh', ['scripts/copy-legal-docs.sh'], {
      cwd: backendRoot,
    });

    const published = join(
      backendRoot,
      'dist',
      'legal',
      'terms',
      'latest',
      'terms.md',
    );
    const publishedNoTariffs = join(
      backendRoot,
      'dist',
      'legal',
      'terms',
      'notariffs',
      'terms.md',
    );
    expect(readFileSync(published, 'utf8')).toContain(`version:`);
    expect(readFileSync(publishedNoTariffs, 'utf8')).toContain(`version:`);
  });
});
