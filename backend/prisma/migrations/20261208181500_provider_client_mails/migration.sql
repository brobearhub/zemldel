CREATE TYPE "ProviderClientMailKind" AS ENUM ('REGISTRATION', 'REQUEST_CREATED');

CREATE TABLE "ProviderClientMail" (
    "id" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "providerClientId" UUID NOT NULL,
    "requestId" UUID,
    "kind" "ProviderClientMailKind" NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderClientMail_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProviderClientMail_tokenHash_key" ON "ProviderClientMail"("tokenHash");
CREATE INDEX "ProviderClientMail_providerClientId_kind_email_sentAt_idx" ON "ProviderClientMail"("providerClientId", "kind", "email", "sentAt");
CREATE INDEX "ProviderClientMail_requestId_kind_email_sentAt_idx" ON "ProviderClientMail"("requestId", "kind", "email", "sentAt");

ALTER TABLE "ProviderClientMail" ADD CONSTRAINT "ProviderClientMail_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "Provider"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderClientMail" ADD CONSTRAINT "ProviderClientMail_providerClientId_fkey" FOREIGN KEY ("providerClientId") REFERENCES "ProviderClient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderClientMail" ADD CONSTRAINT "ProviderClientMail_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE SET NULL ON UPDATE CASCADE;
