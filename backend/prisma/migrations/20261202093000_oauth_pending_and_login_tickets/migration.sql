CREATE TABLE "OAuthPendingRegistration" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tokenHash" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "email" TEXT,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OAuthPendingRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OAuthPendingRegistration_tokenHash_key" ON "OAuthPendingRegistration"("tokenHash");
CREATE UNIQUE INDEX "OAuthPendingRegistration_provider_providerAccountId_key" ON "OAuthPendingRegistration"("provider", "providerAccountId");
CREATE INDEX "OAuthPendingRegistration_expiresAt_idx" ON "OAuthPendingRegistration"("expiresAt");

CREATE TABLE "AuthLoginTicket" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthLoginTicket_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AuthLoginTicket_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AuthLoginTicket_tokenHash_key" ON "AuthLoginTicket"("tokenHash");
CREATE INDEX "AuthLoginTicket_userId_idx" ON "AuthLoginTicket"("userId");
CREATE INDEX "AuthLoginTicket_expiresAt_idx" ON "AuthLoginTicket"("expiresAt");
