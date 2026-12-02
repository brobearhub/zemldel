import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AcceptedLegalVersionsDto } from './signup.dto';

const PROVIDER_ID_PATTERN = /^[a-z0-9_-]{2,32}$/;
const PROOF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class OAuthAuthenticateDto {
  @ApiProperty({ example: 'yandex' })
  @IsString()
  @Matches(PROVIDER_ID_PATTERN)
  provider!: string;

  @ApiProperty({ example: '1234567890' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  providerAccountId!: string;

  @ApiPropertyOptional({ example: 'user@yandex.ru' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  emailVerified!: boolean;

  @ApiPropertyOptional({ example: 'Иван Петров' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'Иван' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Петров' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  lastName?: string;
}

export class OAuthPendingSessionQueryDto {
  @ApiProperty({
    description: 'Одноразовый токен незавершённой OAuth-регистрации',
  })
  @Matches(PROOF_TOKEN_PATTERN)
  oauthToken!: string;
}

export class OAuthSignupDto {
  @ApiProperty({
    description: 'Одноразовый токен незавершённой OAuth-регистрации',
  })
  @Matches(PROOF_TOKEN_PATTERN)
  oauthToken!: string;

  @ApiPropertyOptional({
    description:
      'Токен подтверждения почты кодом, если провайдер не вернул подтверждённый email',
  })
  @IsOptional()
  @Matches(PROOF_TOKEN_PATTERN)
  registrationToken?: string;

  @ApiProperty({ example: 'user@yandex.ru' })
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({ example: 'Иван Петров' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiProperty({ enum: ['CUSTOMER', 'PROVIDER'] })
  @IsIn(['CUSTOMER', 'PROVIDER'])
  accountKind!: 'CUSTOMER' | 'PROVIDER';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerCityId?: string;

  @ApiProperty({ type: AcceptedLegalVersionsDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => AcceptedLegalVersionsDto)
  acceptedLegal!: AcceptedLegalVersionsDto;
}

export class ConsumeLoginTicketDto {
  @ApiProperty({ description: 'Одноразовый короткоживущий тикет входа' })
  @Matches(PROOF_TOKEN_PATTERN)
  ticket!: string;
}
