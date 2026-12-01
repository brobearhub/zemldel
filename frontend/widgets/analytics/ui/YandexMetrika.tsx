"use client";

import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { METRIKA_COUNTER_ID, type MetrikaQueue } from "@/shared/lib/metrika";

const SCRIPT_URL = `https://mc.yandex.ru/metrika/tag.js?id=${METRIKA_COUNTER_ID}`;

// Query strings can contain password-reset tokens or personal data. Keep only
// standard campaign tags on public pages and strictly validated funnel params on /signin, /signup.
const CAMPAIGN_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "yclid",
  "gclid",
]);
const NO_QUERY_AUTH_PATHS = new Set(["/forgot-password", "/reset-password"]);
const FUNNEL_AUTH_PATHS = new Set(["/signin", "/signup"]);
const AUTH_FUNNEL_ENUM_PARAMS: Record<string, ReadonlySet<string>> = {
  account: new Set(["customer", "provider"]),
  intent: new Set(["service-request"]),
  kind: new Set(["SERVICE", "CATEGORY", "FREEFORM"]),
};

const INVITATION_PATH = /^\/(?:client|team|partner)-invitations\//;

function trackingUrl(rawUrl: string): string {
  const url = new URL(rawUrl, window.location.origin);
  if (INVITATION_PATH.test(url.pathname)) url.pathname = url.pathname.split("/").slice(0, 2).join("/");
  const isExternal = url.origin !== window.location.origin;
  const normalizedPath = url.pathname.replace(/\/$/, "") || "/";
  for (const key of [...new Set(url.searchParams.keys())]) {
    if (isExternal || NO_QUERY_AUTH_PATHS.has(normalizedPath)) {
      url.searchParams.delete(key);
      continue;
    }
    if (CAMPAIGN_PARAMS.has(key.toLowerCase())) continue;
    if (FUNNEL_AUTH_PATHS.has(normalizedPath)) {
      const values = url.searchParams.getAll(key);
      if (values.length === 1 && AUTH_FUNNEL_ENUM_PARAMS[key]?.has(values[0])) continue;
    }
    url.searchParams.delete(key);
  }
  url.hash = "";
  return url.toString();
}

/** The counter is initialized once; every client-side route change sends one hit. */
export function YandexMetrika() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();

  useEffect(() => {
    if (!pathname || INVITATION_PATH.test(pathname)) return;

    const state = window.__zemledelMetrika ?? { initialized: false };
    window.__zemledelMetrika = state;
    const url = new URL(window.location.href);
    url.hash = "";
    const route = url.toString();
    const currentUrl = trackingUrl(route);
    const externalReferer = document.referrer ? trackingUrl(document.referrer) : "";

    if (!state.initialized) {
      if (!window.ym) {
        const queue: MetrikaQueue = (...args: unknown[]) => {
          (queue.a ??= []).push(args);
        };
        queue.l = Date.now();
        window.ym = queue;
      }

      if (!document.querySelector(`script[src="${SCRIPT_URL}"]`)) {
        const script = document.createElement("script");
        script.async = true;
        script.src = SCRIPT_URL;
        document.head.appendChild(script);
      }

      window.ym(METRIKA_COUNTER_ID, "init", {
        ssr: true,
        webvisor: true,
        clickmap: true,
        ecommerce: "dataLayer",
        referrer: externalReferer,
        url: currentUrl,
        accurateTrackBounce: true,
        trackLinks: true,
        // SPA navigation is tracked explicitly below, including the first page.
        defer: true,
      });
      state.initialized = true;
    }

    if (state.lastUrl === currentUrl) return;

    const referer = state.lastUrl ?? externalReferer;
    window.ym?.(METRIKA_COUNTER_ID, "hit", currentUrl, { referer });
    state.lastUrl = currentUrl;
  }, [pathname, search]);

  if (pathname && INVITATION_PATH.test(pathname)) return null;

  return (
    <noscript>
      {/* The fallback is a tracking pixel, not an optimized content image. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`https://mc.yandex.ru/watch/${METRIKA_COUNTER_ID}`}
        alt=""
        width={1}
        height={1}
        style={{ position: "absolute", left: "-9999px" }}
      />
    </noscript>
  );
}

export function YandexMetrikaInformer() {
  return (
    <a
      href={`https://metrika.yandex.ru/stat/?id=${METRIKA_COUNTER_ID}&from=informer`}
      target="_blank"
      rel="nofollow noopener noreferrer"
      aria-label="Яндекс Метрика: статистика сайта"
      style={{ display: "inline-flex", flexShrink: 0 }}
    >
      <Image
        src={`https://informer.yandex.ru/informer/${METRIKA_COUNTER_ID}/3_0_C0D4C0FF_A0B4A0FF_1_pageviews`}
        width={88}
        height={31}
        alt="Яндекс.Метрика"
        title="Яндекс.Метрика: данные за сегодня (просмотры, визиты и уникальные посетители)"
        unoptimized
      />
    </a>
  );
}
