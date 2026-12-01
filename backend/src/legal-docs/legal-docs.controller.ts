import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { tariffsEnabled } from '../billing/plan-policy';
import { ApiStandardErrors } from '../common/swagger/api-standard-errors.decorator';
import { LegalDocsService } from './legal-docs.service';

@ApiTags('legal-docs')
@ApiStandardErrors()
@Controller('legal-docs')
export class LegalDocsController {
  constructor(private readonly legalDocs: LegalDocsService) {}

  @Get(':docId/current')
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        version: { type: 'string' },
        title: { type: 'string' },
        markdown: { type: 'string' },
      },
      required: ['id', 'version', 'title', 'markdown'],
    },
  })
  getCurrent(@Param('docId') docId: string) {
    if (docId.trim().toLowerCase() === 'offer' && !tariffsEnabled()) {
      throw new NotFoundException('Legal doc not found: offer');
    }
    return this.legalDocs.requireDoc(docId);
  }
}
