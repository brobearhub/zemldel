import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

function extractPemBlocks(rawOutput) {
  const matches = rawOutput.match(
    /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g,
  );
  return matches ? `${matches.join("\n")}\n` : "";
}

async function promptPassword() {
  const fromEnv = process.env.SBER_P12_PASSWORD;
  if (typeof fromEnv === "string" && fromEnv.length > 0) {
    return fromEnv;
  }

  if (!process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    for await (const line of rl) {
      rl.close();
      return line;
    }
    return "";
  }

  return await new Promise((resolve, reject) => {
    process.stdout.write("Введите пароль от файла .p12: ");
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let password = "";
    const cleanup = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(password);
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("Отменено пользователем"));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          password = password.slice(0, -1);
          continue;
        }
        password += ch;
      }
    };

    stdin.on("data", onData);
  });
}

function runPkcs12(p12Path, extraArgs, password) {
  const baseArgs = ["pkcs12", "-in", p12Path, ...extraArgs, "-passin", "env:SBER_P12_PASSWORD"];
  const env = { ...process.env, SBER_P12_PASSWORD: password };

  try {
    return execFileSync("openssl", [...baseArgs, "-legacy"], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (legacyError) {
    try {
      return execFileSync("openssl", baseArgs, {
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (modernError) {
      const stderr = modernError?.stderr || legacyError?.stderr || modernError?.message;
      throw new Error(`Ошибка openssl pkcs12: ${String(stderr).trim()}`);
    }
  }
}

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    console.error("Использование: node scripts/prepare-sber-certs.mjs <путь-к-файлу.p12>");
    process.exitCode = 1;
    return;
  }

  const resolvedPath = path.resolve(process.cwd(), inputPath);
  if (!fs.existsSync(resolvedPath)) {
    console.error(`Файл не найден: ${resolvedPath}`);
    process.exitCode = 1;
    return;
  }

  const password = await promptPassword();
  if (!password) {
    console.error("Пароль для .p12 не задан.");
    process.exitCode = 1;
    return;
  }

  const clientCertPem = extractPemBlocks(
    runPkcs12(resolvedPath, ["-clcerts", "-nokeys"], password),
  );
  const clientKeyPem = extractPemBlocks(
    runPkcs12(resolvedPath, ["-nocerts", "-nodes"], password),
  );
  const caCertsPem = extractPemBlocks(
    runPkcs12(resolvedPath, ["-cacerts", "-nokeys", "-chain"], password),
  );

  if (!clientCertPem || !clientKeyPem) {
    console.error("Не удалось извлечь клиентский сертификат или закрытый ключ из .p12.");
    process.exitCode = 1;
    return;
  }

  let validToIso = null;
  try {
    const cert = new X509Certificate(clientCertPem);
    const parsedMs = Date.parse(cert.validTo);
    if (Number.isFinite(parsedMs)) {
      validToIso = new Date(parsedMs).toISOString();
    }
  } catch {
    // Игнорируем ошибку парсинга, если openssl вернул нестандартный заголовок.
  }

  console.log("\n# Скопируйте эти переменные в frontend/.env или в настройки Timeweb App Platform:\n");
  if (validToIso) {
    console.log(`# Срок действия клиентского сертификата (validTo): ${validToIso}`);
  }
  console.log(`SBER_CLIENT_CERT_BASE64=${Buffer.from(clientCertPem, "utf8").toString("base64")}`);
  console.log(`SBER_CLIENT_KEY_BASE64=${Buffer.from(clientKeyPem, "utf8").toString("base64")}`);
  if (caCertsPem) {
    console.log(`SBER_CA_CERT_BASE64=${Buffer.from(caCertsPem, "utf8").toString("base64")}`);
  }
  console.log("");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
