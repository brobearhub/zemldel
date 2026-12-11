import "server-only";

import { createHash, randomUUID, X509Certificate } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import tls from "node:tls";
import { RUSSIAN_TRUSTED_CA_PEMS } from "./russian-trusted-ca";

const SYSTEM_CA_BUNDLE_PATH = "/etc/ssl/certs/ca-certificates.crt";
const DEFAULT_SBER_TIMEOUT_MS = 15_000;
const MAX_SBER_RESPONSE_BYTES = 256 * 1024;
const CLIENT_CERT_EXPIRY_WARNING_DAYS = 30;
const MS_PER_DAY = 86_400_000;
const EXPIRY_LOG_COOLDOWN_MS = 12 * 60 * 60_000;

const agentCache = new Map<string, https.Agent>();
const certExpiryCache = new Map<string, { expiresAtMs: number | null; lastWarnedAt: number }>();

export type ClientCertificateExpiryInfo = {
  readonly status: "valid" | "expiring_soon" | "expired";
  readonly validTo: string;
  readonly daysRemaining: number;
};

export type SberMtlsAgentParams = {
  readonly certPem: string;
  readonly keyPem: string;
  readonly extraCaPem: string | null;
};

export type SberJsonRequestOptions = {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly agent: https.Agent;
  readonly rquid: string;
  readonly operation: "token" | "userinfo";
  readonly timeoutMs?: number;
  readonly debugContext?: Record<string, string>;
};

/**
 * Декодирует PEM-сертификат или ключ из переменной окружения (поддерживает raw PEM и base64).
 */
export function decodePemFromEnv(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("-----BEGIN")) {
    return trimmed.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n");
  }

  const normalizedBase64 = trimmed.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(normalizedBase64)) {
    return null;
  }

  const decoded = Buffer.from(normalizedBase64, "base64").toString("utf8").trim();
  return decoded.includes("-----BEGIN") ? decoded : null;
}

/**
 * Генерирует 32-символьный hex-идентификатор RqUID для трассировки запросов в Сбер ID.
 */
export function generateSberRqUid(): string {
  return randomUUID().replace(/-/g, "");
}

/**
 * Собирает список доверенных корневых сертификатов, включая системные и УЦ Минцифры.
 */
export function buildSberTrustedCaList(extraCaPem: string | null): string[] {
  const certs = new Set<string>(RUSSIAN_TRUSTED_CA_PEMS);
  const tlsWithCa = tls as typeof tls & {
    getCACertificates?: (type?: "default" | "system" | "bundled" | "extra") => readonly string[];
  };

  const defaultCerts =
    typeof tlsWithCa.getCACertificates === "function"
      ? tlsWithCa.getCACertificates("default")
      : tls.rootCertificates;
  for (const cert of defaultCerts) {
    if (cert) certs.add(cert);
  }

  if (typeof tlsWithCa.getCACertificates === "function") {
    for (const cert of tlsWithCa.getCACertificates("system")) {
      if (cert) certs.add(cert);
    }
    try {
      for (const cert of tlsWithCa.getCACertificates("extra")) {
        if (cert) certs.add(cert);
      }
    } catch {
      // Старые версии Node могут не поддерживать тип "extra".
    }
  }

  const extraBundlePaths = [SYSTEM_CA_BUNDLE_PATH, process.env.NODE_EXTRA_CA_CERTS?.trim()];
  for (const bundlePath of extraBundlePaths) {
    if (!bundlePath || !fs.existsSync(bundlePath)) continue;
    try {
      const bundle = fs.readFileSync(bundlePath, "utf8").trim();
      if (bundle) certs.add(bundle);
    } catch {
      // Системный бандл необязателен, если сертификаты уже встроены или переданы через SBER_CA_CERT_BASE64.
    }
  }

  if (extraCaPem) {
    certs.add(extraCaPem);
  }

  return Array.from(certs);
}

function evaluateExpiryTimestamp(
  expiresAtMs: number,
  nowMs: number,
): ClientCertificateExpiryInfo {
  const msRemaining = expiresAtMs - nowMs;
  const daysRemaining = Math.ceil(msRemaining / MS_PER_DAY);
  let status: ClientCertificateExpiryInfo["status"] = "valid";
  if (msRemaining <= 0) {
    status = "expired";
  } else if (msRemaining <= CLIENT_CERT_EXPIRY_WARNING_DAYS * MS_PER_DAY) {
    status = "expiring_soon";
  }

  return {
    status,
    validTo: new Date(expiresAtMs).toISOString(),
    daysRemaining,
  };
}

function parseCertificateExpiresAtMs(certPem: string): number | null {
  try {
    const cert = new X509Certificate(certPem);
    const expiresAtMs = Date.parse(cert.validTo);
    return Number.isFinite(expiresAtMs) ? expiresAtMs : null;
  } catch {
    return null;
  }
}

/**
 * Проверяет срок действия X.509-сертификата клиента; возвращает null для нераспознанного PEM.
 */
export function inspectClientCertificateExpiry(
  certPem: string,
  nowMs = Date.now(),
): ClientCertificateExpiryInfo | null {
  const expiresAtMs = parseCertificateExpiresAtMs(certPem);
  if (expiresAtMs === null) return null;
  return evaluateExpiryTimestamp(expiresAtMs, nowMs);
}

/**
 * Логирует предупреждение (раз в 12 часов), если клиентский сертификат Сбер ID истёк или истекает в течение 30 дней.
 */
export function checkAndWarnClientCertificateExpiry(certPem: string): void {
  const cacheKey = createHash("sha256").update(certPem).digest("hex");
  let entry = certExpiryCache.get(cacheKey);
  if (!entry) {
    entry = {
      expiresAtMs: parseCertificateExpiresAtMs(certPem),
      lastWarnedAt: 0,
    };
    certExpiryCache.set(cacheKey, entry);
  }

  if (entry.expiresAtMs === null) return;

  const nowMs = Date.now();
  const info = evaluateExpiryTimestamp(entry.expiresAtMs, nowMs);
  if (info.status === "valid") return;
  if (entry.lastWarnedAt > 0 && nowMs - entry.lastWarnedAt < EXPIRY_LOG_COOLDOWN_MS) {
    return;
  }

  entry.lastWarnedAt = nowMs;
  if (info.status === "expired") {
    console.error(
      "[sber-oauth] Client mTLS certificate has EXPIRED — reissue .p12 in id.sber.ru and update SBER_CLIENT_CERT_BASE64 / SBER_CLIENT_KEY_BASE64",
      { validTo: info.validTo, daysRemaining: info.daysRemaining },
    );
    return;
  }

  console.warn(
    "[sber-oauth] Client mTLS certificate expires soon — reissue .p12 in id.sber.ru and update SBER_CLIENT_CERT_BASE64 / SBER_CLIENT_KEY_BASE64",
    { validTo: info.validTo, daysRemaining: info.daysRemaining },
  );
}

/**
 * Возвращает кэшированный mTLS https.Agent для заданной пары клиентского сертификата и ключа.
 */
export function getSberHttpsAgent(params: SberMtlsAgentParams): https.Agent {
  checkAndWarnClientCertificateExpiry(params.certPem);

  const cacheKey = createHash("sha256")
    .update(`${params.certPem}\0${params.keyPem}\0${params.extraCaPem ?? ""}`)
    .digest("hex");

  const existing = agentCache.get(cacheKey);
  if (existing) {
    return existing;
  }

  const agent = new https.Agent({
    cert: params.certPem,
    key: params.keyPem,
    ca: buildSberTrustedCaList(params.extraCaPem),
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
  });
  agentCache.set(cacheKey, agent);
  return agent;
}

/**
 * Безопасно извлекает только коды и описания ошибки шлюза Сбера без токенов, секретов и ПДн.
 */
export function extractSafeOAuthError(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;

    const parts: string[] = [];
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      parts.push(parsed.error.trim().slice(0, 64));
    }
    if (typeof parsed.error_description === "string" && parsed.error_description.trim()) {
      parts.push(`error_description=${parsed.error_description.trim().slice(0, 160)}`);
    }
    if (
      (typeof parsed.httpCode === "string" || typeof parsed.httpCode === "number") &&
      String(parsed.httpCode).trim()
    ) {
      parts.push(`httpCode=${String(parsed.httpCode).trim().slice(0, 16)}`);
    }
    if (typeof parsed.httpMessage === "string" && parsed.httpMessage.trim()) {
      parts.push(`httpMessage=${parsed.httpMessage.trim().slice(0, 160)}`);
    }
    if (typeof parsed.moreInformation === "string" && parsed.moreInformation.trim()) {
      parts.push(`moreInformation=${parsed.moreInformation.trim().slice(0, 160)}`);
    }
    return parts.length > 0 ? parts.join(" ") : null;
  } catch {
    return null;
  }
}

function logSberError(details: {
  operation: "token" | "userinfo";
  statusCode: number | null;
  rquid: string;
  oauthError: string | null;
  debugContext?: Record<string, string>;
}) {
  console.error("[sber-oauth]", details);
}

/**
 * Выполняет HTTPS-запрос к API Сбер ID с клиентским mTLS-сертификатом и логированием RqUID.
 */
export function requestSberJson<T>(options: SberJsonRequestOptions): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SBER_TIMEOUT_MS;
  const target = new URL(options.url);
  const requestHeaders: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) {
    requestHeaders["content-length"] = String(Buffer.byteLength(options.body, "utf8"));
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finishError = (err: Error, statusCode: number | null, oauthError: string | null) => {
      if (settled) return;
      settled = true;
      logSberError({
        operation: options.operation,
        statusCode,
        rquid: options.rquid,
        oauthError,
        ...(options.debugContext ? { debugContext: options.debugContext } : {}),
      });
      reject(err);
    };

    const req = https.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port ? Number(target.port) : undefined,
        path: `${target.pathname}${target.search}`,
        method: options.method,
        headers: requestHeaders,
        agent: options.agent,
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
          totalBytes += buf.length;
          if (totalBytes > MAX_SBER_RESPONSE_BYTES) {
            res.destroy();
            finishError(
              new Error(
                `Sber ${options.operation} response exceeded ${MAX_SBER_RESPONSE_BYTES} bytes (rquid: ${options.rquid})`,
              ),
              statusCode || null,
              "response_too_large",
            );
            return;
          }
          chunks.push(buf);
        });

        res.on("end", () => {
          if (settled) return;
          const rawBody = Buffer.concat(chunks).toString("utf8");

          if (statusCode < 200 || statusCode >= 300) {
            const oauthError = extractSafeOAuthError(rawBody);
            finishError(
              new Error(
                `Sber ${options.operation} request failed with status ${statusCode}${oauthError ? ` (${oauthError})` : ""} (rquid: ${options.rquid})`,
              ),
              statusCode,
              oauthError,
            );
            return;
          }

          try {
            const parsed = JSON.parse(rawBody) as T;
            settled = true;
            resolve(parsed);
          } catch {
            finishError(
              new Error(
                `Sber ${options.operation} returned invalid JSON (status ${statusCode}, rquid: ${options.rquid})`,
              ),
              statusCode,
              "invalid_json",
            );
          }
        });

        res.on("error", (err) => {
          finishError(
            new Error(
              `Sber ${options.operation} response stream error: ${err.message} (rquid: ${options.rquid})`,
            ),
            statusCode || null,
            "response_stream_error",
          );
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("timeout"));
      finishError(
        new Error(`Sber ${options.operation} request timed out after ${timeoutMs}ms (rquid: ${options.rquid})`),
        null,
        "timeout",
      );
    });

    req.on("error", (err) => {
      finishError(
        new Error(
          `Sber ${options.operation} transport error: ${err.message} (rquid: ${options.rquid})`,
        ),
        null,
        "transport_error",
      );
    });

    if (options.body !== undefined) {
      req.write(options.body, "utf8");
    }
    req.end();
  });
}
