"use client";

import { Suspense } from "react";
import Link from "next/link";
import ArrowBackIosIcon from "@mui/icons-material/ArrowBackIos";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  IconButton,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormHelperText,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { REQUEST_INTENT as SERVICE_REQUEST_INTENT, REQUESTS_PROFILE_RESUME_URL, REQUESTS_PROFILE_URL, getPendingRequestEditHref } from "@/entities/request";
import { PendingRequestAuthSummary, usePendingRequestContext } from "@/features/continue-request";
import { resolvePostSignInPath } from "../signin/resolve-post-sign-in-path";
import type { CitySuggestItemDto } from "@/entities/city";
import { LocationField } from "@/features/select-city";
import { Markdown } from "@/shared/ui/Markdown";
import {
  acceptClientInvitation,
  resolveClientInvitationDestination,
  useClientInvitation,
} from "@/features/client-invitation/use-client-invitation";
import { RegistrationEmailForm } from "@/features/registration/RegistrationEmailForm";
import { clearRegistrationProgress, readRegistrationProgress, type RegistrationProgress } from "@/features/registration/registration-progress";
import { OAuthButtons } from "@/features/oauth-sign-in";
import { OAUTH_PROVIDER_META, isOAuthProviderId } from "@/shared/config/oauth-providers";
import { SITE_HEADER_HEIGHT_PX } from "@/shared/config/site-layout";
import { themedAuthBackground } from "@/app/(site)/auth-background";
import { LogoIcon } from "@/shared/ui/LogoIcon";
import { RainGlassPaper } from "@/shared/ui/RainGlassPaper";
import { PasswordVisibilityButton } from "@/shared/ui/PasswordVisibilityButton";
import { reachMetrikaGoal } from "@/shared/lib/metrika";
import { DUPLICATE_EMAIL_MESSAGE, hasSignupFieldErrors, SIGNUP_PASSWORD_MIN_LENGTH, validateSignupForm } from "./validate-signup-form";

type LegalDocId = "terms" | "privacy" | "consent";

type DocState = {
  busy: boolean;
  error: string | null;
  version: string | null;
  markdown: string | null;
};

const emptyDoc = (): DocState => ({
  busy: false,
  error: null,
  version: null,
  markdown: null,
});

export default function SignUpPage() {
  return (
    <Suspense fallback={<SignUpPageFallback />}>
      <SignUpPageContent />
    </Suspense>
  );
}

const signUpShellSx = {
  flex: "1 0 auto",
  width: "100%",
  minHeight: "100dvh",
  display: "flex",
  alignItems: "safe center",
  justifyContent: "center",
  px: { xs: 1.5, sm: 2 },
  minWidth: 0,
  py: {
    xs: `${SITE_HEADER_HEIGHT_PX.xs + 16}px`,
    sm: `${SITE_HEADER_HEIGHT_PX.sm + 24}px`,
    md: 10,
  },
  backgroundImage: themedAuthBackground,
  backgroundSize: "cover",
  backgroundPosition: "center",
  backgroundRepeat: "no-repeat",
} as const;

type SignupAccount = "customer" | "provider";

type OAuthPendingSession = {
  provider: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
};

function SignUpKindChoice({
  verifiedEmail,
  verifiedCaption,
  changeLabel = "Изменить email",
  onChangeEmail,
  onChoose,
}: {
  readonly verifiedEmail: string;
  readonly verifiedCaption?: string;
  readonly changeLabel?: string;
  readonly onChangeEmail: () => void;
  readonly onChoose: (account: SignupAccount) => void;
}) {
  return (
    <Box sx={{ ...signUpShellSx, alignItems: "center" }}>
      <RainGlassPaper sx={{ width: "100%", maxWidth: 440, px: { xs: 2, sm: 4 }, pt: { xs: 2.5, sm: 3.5 }, pb: { xs: 4, sm: 4 }, minWidth: 0 }}>
        <Stack spacing={2.5}>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-around", minWidth: 0, gap: 1 }}>
          
            <Typography variant="h4" component="h1" sx={{ fontWeight: 700, minWidth: 0 }}>
              Регистрация
            </Typography>
            <LogoIcon size={60} tone="dark" priority sx={{ transform: { xs: "translateY(-0.4rem)", md: "translateY(-0.5rem)" } }} />
          </Box>
          
          <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
            <Typography variant="body2" sx={{ px: 1, overflowWrap: "anywhere" }}>
              {verifiedCaption ?? `Почта подтверждена · ${verifiedEmail}`}
            </Typography>
            <Button
              size="small"
              color="inherit"
              onClick={onChangeEmail}
              sx={{ px: 1, justifyContent: "flex-start", textAlign: "left" }}
            >
              {changeLabel}
            </Button>
          </Stack>
          <Stack spacing={0.75}>
            <Button variant="contained" size="large" fullWidth onClick={() => onChoose("customer")}>
              Клиент
            </Button>
            <Typography variant="body2">Оставляете заявки и общаетесь с исполнителями.</Typography>
          </Stack>
          <Stack spacing={0.75}>
            <Button variant="contained" color="secondary" size="large" fullWidth onClick={() => onChoose("provider")}>
              Исполнитель
            </Button>
            <Typography variant="body2">Оказываете услуги и ведёте заявки.</Typography>
          </Stack>
        </Stack>
      </RainGlassPaper>
    </Box>
  );
}

function SignUpPageFallback({ isOAuth = false }: { readonly isOAuth?: boolean } = {}) {
  return (
    <Box sx={signUpShellSx}>
      <RainGlassPaper sx={{ width: "100%", maxWidth: 440, p: { xs: 2.5, sm: 4 } }}>
        <Stack spacing={2.5}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Typography component="h1" variant="h5" sx={{ flex: 1, fontWeight: 700 }}>
              {isOAuth ? "Подключение аккаунта" : "Регистрация"}
            </Typography>
            <LogoIcon size={48} tone="dark" priority />
          </Stack>
          <Stack direction="row" spacing={2} sx={{ alignItems: "center", py: 1 }}>
            <CircularProgress
              size={24}
              thickness={4.5}
              sx={{ color: "common.white", flexShrink: 0 }}
            />
            <Typography variant="body2" sx={{ opacity: 0.9 }}>
              {isOAuth
                ? "Получаем подтверждённые данные и подготавливаем регистрацию…"
                : "Подготавливаем форму регистрации…"}
            </Typography>
          </Stack>
        </Stack>
      </RainGlassPaper>
    </Box>
  );
}

function SignUpPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const submitted = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const cityRef = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState("");
  const invitation = useClientInvitation(searchParams.get("returnTo"));
  const isOAuthParam = searchParams.get("oauth") === "1" && !invitation.path;
  const [oauthSession, setOAuthSession] = useState<OAuthPendingSession | null>(null);
  const [oauthLoaded, setOAuthLoaded] = useState(!isOAuthParam);
  const [savedRegistration, setRegistration] = useState<RegistrationProgress | null>(null);
  const [registrationLoaded, setRegistrationLoaded] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [retryEmail, setRetryEmail] = useState("");
  const registration = invitation.path && savedRegistration?.email !== invitation.preview?.email ? null : savedRegistration;
  const isOAuthMode = Boolean(oauthSession);
  const oauthProviderLabel =
    oauthSession && isOAuthProviderId(oauthSession.provider)
      ? OAUTH_PROVIDER_META[oauthSession.provider].shortName
      : "внешний сервис";
  const hasOAuthVerifiedEmail = Boolean(oauthSession?.emailVerified && oauthSession.email);
  const isEmailVerified = hasOAuthVerifiedEmail || registration?.stage === "verified";
  const email = hasOAuthVerifiedEmail && oauthSession?.email ? oauthSession.email : (registration?.email ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [duplicateEmail, setDuplicateEmail] = useState(false);
  const [customerCity, setCustomerCity] = useState<CitySuggestItemDto | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [termsPrivacyAccepted, setTermsPrivacyAccepted] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [legalError, setLegalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [legalDocOpen, setLegalDocOpen] = useState<LegalDocId | null>(null);
  const [docs, setDocs] = useState<Record<LegalDocId, DocState>>({
    terms: emptyDoc(),
    privacy: emptyDoc(),
    consent: emptyDoc(),
  });
  const [versionsReady, setVersionsReady] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);

  const intent = searchParams.get("intent");
  const isRequestIntent = intent === SERVICE_REQUEST_INTENT;
  const pending = usePendingRequestContext({
    intent,
    kind: searchParams.get("kind"),
    serviceId: searchParams.get("serviceId"),
    categoryId: searchParams.get("categoryId"),
  });
  const accountParam = searchParams.get("account");
  const accountKind = (invitation.path || isRequestIntent) ? "CUSTOMER" : accountParam === "provider" ? "PROVIDER" : accountParam === "customer" ? "CUSTOMER" : null;
  const invitationPath = /^\/(?:client|team|partner)-invitations\/[A-Za-z0-9_-]{43}$/.test(searchParams.get("returnTo") ?? "") ? searchParams.get("returnTo") : null;
  const signInParams = new URLSearchParams(searchParams.toString());
  signInParams.delete("oauth");
  const signInHref = signInParams.toString() ? `/signin?${signInParams.toString()}` : "/signin";

  const chooseAccount = (account: SignupAccount) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("account", account);
    router.replace(`/signup?${params.toString()}`);
  };

  useEffect(() => {
    setRegistration(readRegistrationProgress());
    setRegistrationLoaded(true);
  }, []);

  const latestRouterRef = useRef(router);
  latestRouterRef.current = router;
  const latestSearchStringRef = useRef("");
  latestSearchStringRef.current = searchParams.toString();

  useEffect(() => {
    if (!isOAuthParam) {
      setOAuthSession((prev) => (prev === null ? prev : null));
      setOAuthLoaded((prev) => (prev ? prev : true));
      return;
    }

    let cancelled = false;
    async function loadOAuthSession() {
      try {
        const res = await fetch("/api/auth/signup/oauth-session", { cache: "no-store" });
        const payload = (await res.json().catch(() => null)) as Partial<OAuthPendingSession> | null;
        if (cancelled) return;
        if (!res.ok || !payload || typeof payload.provider !== "string") {
          setOAuthSession(null);
          setOAuthLoaded(true);
          setVerificationNotice(
            "Сессия входа через внешний сервис истекла. Попробуйте ещё раз или зарегистрируйтесь по почте.",
          );
          const nextParams = new URLSearchParams(latestSearchStringRef.current);
          nextParams.delete("oauth");
          const query = nextParams.toString();
          latestRouterRef.current.replace(query ? `/signup?${query}` : "/signup");
          return;
        }

        const loadedSession: OAuthPendingSession = {
          provider: payload.provider,
          email: typeof payload.email === "string" ? payload.email : null,
          emailVerified: payload.emailVerified === true,
          name: typeof payload.name === "string" ? payload.name : null,
        };
        setOAuthSession(loadedSession);
        if (loadedSession.name) {
          setName((current) => current || loadedSession.name || "");
        }
        setOAuthLoaded(true);
      } catch {
        if (!cancelled) {
          setOAuthSession(null);
          setOAuthLoaded(true);
          setVerificationNotice("Не удалось загрузить данные внешнего аккаунта. Попробуйте ещё раз.");
        }
      }
    }

    void loadOAuthSession();
    return () => {
      cancelled = true;
    };
  }, [isOAuthParam]);

  const showConfirmPassword = password.length > 0;
  const passwordMismatch = showConfirmPassword && confirmPassword.length > 0 && confirmPassword !== password;

  useEffect(() => {
    if (!pending.draft) return;
    if (pending.draft.requestCity) setCustomerCity(pending.draft.requestCity);
    if (pending.draft.kind === "SERVICE") {
      setName(pending.draft.customerName ?? "");
    }
  }, [pending.draft]);

  useEffect(() => {
    if (submitted.current || status !== "authenticated" || !session?.user) return;
    if (isRequestIntent && !pending.loaded) return;
    if (isRequestIntent && session.user.accountKind === "PROVIDER") {
      router.replace(signInHref);
      return;
    }
    const hasProviderMembership = session.user.memberships.some((membership) => membership.status === "ACTIVE");
    router.replace(
      invitationPath ?? (isRequestIntent
        ? resolvePostSignInPath({
            accountKind: session.user.accountKind === "PROVIDER" ? "PROVIDER" : "CUSTOMER",
            hasProviderMembership,
            returnTo: pending.draft ? REQUESTS_PROFILE_RESUME_URL : REQUESTS_PROFILE_URL,
          })
        : session.user.accountKind === "PROVIDER"
        ? hasProviderMembership
          ? "/pro/requests/feed"
          : "/providers/new"
        : "/profile"),
    );
  }, [status, session, router, isRequestIntent, pending.loaded, pending.draft, signInHref, invitationPath]);

  useEffect(() => {
    if (!isEmailVerified || !accountKind) return;
    let cancelled = false;
    async function loadVersions() {
      setVersionsError(null);
      try {
        const ids: LegalDocId[] = ["terms", "privacy", "consent"];
        const results = await Promise.all(
          ids.map(async (id) => {
            const res = await fetch(`/api/legal-docs/${id}/current`, { cache: "no-store" });
            const payload = (await res.json().catch(() => null)) as
              | { version?: string; error?: string }
              | null;
            if (!res.ok || !payload?.version) {
              throw new Error(payload?.error ?? `Не удалось загрузить ${id}`);
            }
            return [id, payload.version] as const;
          }),
        );
        if (cancelled) return;
        setDocs((prev) => {
          const next = { ...prev };
          for (const [id, version] of results) {
            next[id] = { ...next[id], version };
          }
          return next;
        });
        setVersionsReady(true);
      } catch (e) {
        if (!cancelled) {
          setVersionsError(e instanceof Error ? e.message : "Не удалось загрузить версии документов");
        }
      }
    }
    void loadVersions();
    return () => {
      cancelled = true;
    };
  }, [isEmailVerified, accountKind]);

  async function openLegalDoc(doc: LegalDocId) {
    setLegalDocOpen(doc);
    setDocs((prev) => {
      if (prev[doc].busy || prev[doc].markdown) return prev;
      return { ...prev, [doc]: { ...prev[doc], busy: true, error: null } };
    });

    const current = docs[doc];
    if (current.busy || current.markdown) return;

    try {
      const res = await fetch(`/api/legal-docs/${doc}/current`, { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as
        | { version?: string; markdown?: string; title?: string; error?: string }
        | null;
      if (!res.ok || !payload?.markdown || !payload.version) {
        throw new Error(payload?.error ?? "Не удалось загрузить документ");
      }
      setDocs((prev) => ({
        ...prev,
        [doc]: {
          busy: false,
          error: null,
          version: payload.version ?? null,
          markdown: payload.markdown ?? null,
        },
      }));
    } catch (e) {
      setDocs((prev) => ({
        ...prev,
        [doc]: {
          ...prev[doc],
          busy: false,
          error: e instanceof Error ? e.message : "Не удалось загрузить документ",
        },
      }));
    }
  }

  function changeVerifiedEmail(expiredNotice?: string) {
    if (isOAuthMode) {
      void fetch("/api/auth/signup/oauth-session", { method: "DELETE" }).catch(() => null);
      setOAuthSession(null);
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("oauth");
      const query = nextParams.toString();
      router.replace(query ? `/signup?${query}` : "/signup");
    } else {
      setRetryEmail(email);
    }
    clearRegistrationProgress();
    setRegistration(null);
    setVerificationNotice(expiredNotice ?? null);
    setFormError(null);
    setDuplicateEmail(false);
    setEmailError(null);
    setName(pending.draft?.kind === "SERVICE" ? pending.draft.customerName ?? "" : "");
    setCustomerCity(pending.draft?.requestCity ?? null);
    setNameError(null);
    setCityError(null);
    setPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setConfirmPasswordVisible(false);
    setPasswordError(null);
    setConfirmPasswordError(null);
    setTermsPrivacyAccepted(false);
    setConsentAccepted(false);
    setLegalError(null);
  }

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setNameError(null);
    setEmailError(null);
    setPasswordError(null);
    setFormError(null);
    setCityError(null);
    setLegalError(null);
    setConfirmPasswordError(null);
    setDuplicateEmail(false);

    if (!accountKind) {
      setFormError("Выберите, кем зарегистрироваться");
      return;
    }

    const fieldErrors = validateSignupForm({
      accountKind,
      name,
      email,
      password,
      confirmPassword,
      hasCity: Boolean(customerCity?.id),
      termsPrivacyAccepted,
      consentAccepted,
      requirePassword: !isOAuthMode,
    });
    setNameError(fieldErrors.name);
    setEmailError(fieldErrors.email);
    setPasswordError(fieldErrors.password);
    setConfirmPasswordError(fieldErrors.confirmPassword);
    setCityError(fieldErrors.city);
    setLegalError(fieldErrors.legal);

    const terms = docs.terms.version;
    const privacy = docs.privacy.version;
    const consent = docs.consent.version;
    if (!terms || !privacy || !consent) {
      setLegalError("Версии документов ещё не загружены. Подождите или обновите страницу.");
      return;
    }

    if (hasSignupFieldErrors(fieldErrors) || (accountKind === "CUSTOMER" && !customerCity?.id)) {
      const focus =
        (fieldErrors.name ? nameRef.current : null) ??
        (fieldErrors.password ? passwordRef.current : null) ??
        (fieldErrors.confirmPassword ? confirmRef.current : null) ??
        (fieldErrors.city ? cityRef.current : null);
      focus?.focus();
      return;
    }

    setLoading(true);
    let navigated = false;

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          ...(isOAuthMode ? { authMethod: "oauth" } : { password }),
          ...(accountKind === "CUSTOMER"
            ? { name, customerCityId: customerCity?.id }
            : isOAuthMode && name.trim()
              ? { name }
              : {}),
          accountKind,
          acceptedLegal: { terms, privacy, consent },
        }),
      });

      if (res.status === 403) {
        if (isOAuthMode) {
          changeVerifiedEmail(
            "Сессия входа через внешний сервис истекла. Попробуйте ещё раз или зарегистрируйтесь по почте.",
          );
          return;
        }
        clearRegistrationProgress();
        setRetryEmail(email);
        setRegistration(null);
        setVerificationNotice("Получите новый код и подтвердите почту ещё раз, чтобы завершить регистрацию.");
        return;
      }

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | {
            fieldErrors?: {
              name?: string;
              email?: string;
              password?: string;
              customerCityId?: string;
              acceptedLegal?: string;
            };
            error?: string;
            message?: string;
          }
          | null;

        if (data?.fieldErrors) {
          setNameError(data.fieldErrors.name ?? null);
          const serverEmailError = data.fieldErrors.email ?? null;
          setEmailError(serverEmailError);
          setDuplicateEmail(serverEmailError === DUPLICATE_EMAIL_MESSAGE);
          setPasswordError(data.fieldErrors.password ?? null);
          setCityError(data.fieldErrors.customerCityId ?? null);
          if (data.fieldErrors.acceptedLegal) setLegalError(data.fieldErrors.acceptedLegal);
        }

        const fallback = data?.error ?? data?.message ?? "Не удалось зарегистрироваться";
        const onlyDuplicate =
          data?.fieldErrors?.email === DUPLICATE_EMAIL_MESSAGE &&
          !data.fieldErrors.name &&
          !data.fieldErrors.password &&
          !data.fieldErrors.customerCityId &&
          !data.fieldErrors.acceptedLegal;
        if (!onlyDuplicate && (!data?.fieldErrors || Object.values(data.fieldErrors).every((v) => !v))) {
          setFormError(fallback);
        }
        return;
      }

      const createdData = (await res.json().catch(() => null)) as
        | { loginTicket?: string }
        | null;

      clearRegistrationProgress();
      reachMetrikaGoal("signup_completed", {
        account: accountKind === "PROVIDER" ? "provider" : "customer",
        intent: invitationPath ? "invitation" : isRequestIntent ? "service-request" : "direct",
        ...(isOAuthMode && oauthSession ? { method: oauthSession.provider } : {}),
      });
      submitted.current = true;
      const signInRes = isOAuthMode
        ? createdData?.loginTicket
          ? await signIn("auth-ticket", {
              ticket: createdData.loginTicket,
              redirect: false,
            }).catch(() => null)
          : null
        : await signIn("credentials", {
            email,
            password,
            redirect: false,
          }).catch(() => null);

      if (!signInRes?.ok || signInRes.error) {
        navigated = true;
        router.replace(signInHref);
        return;
      }

      let nextPath = invitationPath ?? (
        accountKind === "PROVIDER"
          ? "/providers/new?welcome=1"
          : isRequestIntent
            ? pending.draft ? REQUESTS_PROFILE_RESUME_URL : REQUESTS_PROFILE_URL
            : `${REQUESTS_PROFILE_URL}&welcome=1`);

      if (invitation.path) {
        try {
          const accepted = await acceptClientInvitation(invitation.path);
          nextPath = resolveClientInvitationDestination(
            accepted?.requestId ?? invitation.preview?.requestId,
          );
        } catch {
          // The account exists. The invitation screen can show an expired link or retry the connection.
          nextPath = invitation.path;
        }
      }

      navigated = true;
      router.replace(nextPath);
      router.refresh();
    } catch {
      setFormError("Не удалось зарегистрироваться. Попробуйте ещё раз.");
    } finally {
      if (!navigated) setLoading(false);
    }
  };

  const openDoc = legalDocOpen ? docs[legalDocOpen] : null;
  const dialogTitle =
    legalDocOpen === "terms"
      ? "Пользовательское соглашение"
      : legalDocOpen === "privacy"
        ? "Политика обработки персональных данных"
        : legalDocOpen === "consent"
          ? "Согласие на обработку персональных данных"
          : "";

  if (invitation.error) return <Box sx={signUpShellSx}><Alert severity="warning">{invitation.error}</Alert></Box>;
  if (invitation.loading || !registrationLoaded || !oauthLoaded || (isRequestIntent && !pending.loaded)) {
    return <SignUpPageFallback isOAuth={isOAuthParam} />;
  }

  if (!isEmailVerified) {
    const challenge = registration?.stage === "code" ? registration : null;
    const title = challenge ? "Подтверждение почты" : accountKind === "PROVIDER"
      ? "Регистрация исполнителя" : accountKind === "CUSTOMER" ? "Регистрация клиента" : "Регистрация";
    return (
      <Box sx={signUpShellSx}>
        <RainGlassPaper sx={{ width: "100%", maxWidth: 440, p: { xs: 2.5, sm: 4 } }}>
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
              <Typography component="h1" variant="h5" sx={{ flex: 1, fontWeight: 700 }}>
                {title}
              </Typography>
              <LogoIcon size={48} tone="dark" priority />
            </Stack>
            {isRequestIntent ? <PendingRequestAuthSummary draft={pending.draft} loaded={pending.loaded} mode="signup" /> : null}
            {isOAuthMode && !challenge ? (
              <Alert
                severity="info"
                action={
                  <Button color="inherit" size="small" onClick={() => changeVerifiedEmail()}>
                    Отменить
                  </Button>
                }
              >
                Вход через {oauthProviderLabel} выполнен. Укажите и подтвердите email для уведомлений и договоров.
              </Alert>
            ) : null}
            <RegistrationEmailForm
              accountKind={accountKind}
              fixedEmail={invitation.preview?.email}
              initialEmail={retryEmail || oauthSession?.email || (pending.draft?.kind === "SERVICE" ? pending.draft.customerEmail ?? "" : "")}
              challenge={challenge}
              notice={verificationNotice}
              onChange={(progress) => {
                setRegistration(progress);
                setVerificationNotice(null);
                if (progress?.stage === "verified" && !accountKind && progress.accountKind) {
                  chooseAccount(progress.accountKind === "PROVIDER" ? "provider" : "customer");
                }
              }}
              onPasswordRequired={() => router.replace(signInHref)}
            />
            {!challenge && !invitation.preview?.email && !isOAuthMode ? (
              <OAuthButtons mode="signup" searchParams={searchParams} />
            ) : null}
            <Typography variant="body2" sx={{ textAlign: "center" }}>
              Уже есть аккаунт?{" "}
              <Link href={signInHref} style={{ color: "inherit", fontWeight: 700 }}>Войти</Link>
            </Typography>
          </Stack>
        </RainGlassPaper>
      </Box>
    );
  }

  if (!accountKind) {
    return (
      <SignUpKindChoice
        verifiedEmail={email}
        verifiedCaption={
          isOAuthMode ? `Подключён ${oauthProviderLabel} · ${email}` : undefined
        }
        changeLabel={isOAuthMode ? "Другой способ регистрации" : "Изменить email"}
        onChangeEmail={() => changeVerifiedEmail()}
        onChoose={(account) => {
          reachMetrikaGoal("signup_role_selected", { account });
          chooseAccount(account);
        }}
      />
    );
  }

  const registrationTitle = accountKind === "PROVIDER" ? "Регистрация исполнителя" : "Завершите регистрацию";
  const registrationSubtitle = isOAuthMode
    ? accountKind === "PROVIDER"
      ? `Аккаунт подтверждён через ${oauthProviderLabel} — примите условия сервиса`
      : `Аккаунт подтверждён через ${oauthProviderLabel} — укажите имя и город`
    : accountKind === "PROVIDER"
      ? "Почта подтверждена — придумайте пароль для входа"
      : "Почта подтверждена — укажите имя, город и пароль";
  const emailHelper = emailError ?? (isOAuthMode ? `Подтверждено через ${oauthProviderLabel}` : "Почта подтверждена");

  return (
    <Box sx={signUpShellSx}>
      <RainGlassPaper
        sx={(theme) => ({
          width: "100%",
          maxWidth: { xs: 440, tablet: 920 },
          minWidth: 0,
          p: { xs: 2, sm: 4, md: 5 },
          "& .MuiFormHelperText-root.Mui-error, & .MuiFormHelperText-root.Mui-error.Mui-error": {
            color: "common.white",
            bgcolor: "transparent",
          },
          [theme.media.phoneLandscape]: {
            maxWidth: 440,
          },
        })}
      >
        <Box
          component="form"
          noValidate
          onSubmit={onSubmit}
          sx={{
            width: "100%",
            maxWidth: "100%",
            minWidth: 0,
            "& .MuiFormHelperText-root.Mui-error": {
              color: "common.white",
              bgcolor: "transparent",
            },
          }}
        >
          <Box
            sx={(theme) => ({
              display: "grid",
              width: "100%",
              minWidth: 0,
              gridTemplateColumns: { xs: "1fr", tablet: "1fr 30px 1fr" },
              rowGap: { xs: 2.5, tablet: 0 },
              columnGap: { tablet: 4 },
              alignItems: { xs: "start", tablet: "stretch" },
              [theme.media.phoneLandscape]: {
                gridTemplateColumns: "1fr",
                rowGap: 2.5,
                columnGap: 0,
                alignItems: "start",
              },
            })}
          >
            <Box
              sx={(theme) => ({
                gridColumn: { xs: "1", tablet: "1 / -1" },
                width: "100%",
                minWidth: 0,
                mb: { tablet: 2.5 },
                [theme.media.phoneLandscape]: {
                  gridColumn: "1",
                  mb: 0,
                },
              })}
            >
              <Box 
                sx={(theme) => ({ 
                  display: "flex", 
                  alignItems: "center", 
                  minWidth: 0,
                  pb: { tablet: 1.5 },
                  [theme.media.phoneLandscape]: { pb: 0 },
                })}>
                <IconButton
                  type="button"
                  aria-label={invitation.path ? "Вернуться к приглашению" : isRequestIntent ? "Вернуться к заявке" : "Изменить роль"}
                  onClick={() => {
                    if (invitation.path) {
                      router.push(invitation.path);
                      return;
                    }
                    if (isRequestIntent) {
                      router.push(pending.draft ? getPendingRequestEditHref(pending.draft) : "/");
                      return;
                    }
                    const params = new URLSearchParams(searchParams.toString());
                    params.delete("account");
                    const query = params.toString();
                    router.replace(query ? `/signup?${query}` : "/signup");
                  }}
                  sx={{
                    flex: "0 0 44px",
                    color: "inherit",
                    minWidth: 44,
                    minHeight: 44,
                  }}
                >
                  <ArrowBackIosIcon sx={{ fontSize: 18, ml: "2px" }} />
                </IconButton>
                <Typography
                  variant="h4"
                  component="h1"
                  sx={{
                    flex: "1 1 auto",
                    minWidth: 0,
                    fontWeight: 700,
                    textAlign: "center",
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                    fontSize: { xs: 20, sm: 22, md: 34 },
                    lineHeight: 1.2,
                  }}
                >
                  {registrationTitle}
                </Typography>
                <Box aria-hidden sx={{ flex: "0 0 44px" }} />
              </Box>
              <Typography sx={{ textAlign: "center" }}>{registrationSubtitle}</Typography>
              {isRequestIntent ? (
                <Typography variant="body2" sx={{ textAlign: "center", mt: 1 }}>
                  Уже есть аккаунт? <Link href={signInHref} style={{ color: "inherit", fontWeight: 700 }}>Войти и продолжить</Link>
                </Typography>
              ) : null}
              {isRequestIntent ? (
                <Box sx={{ mt: 2 }}><PendingRequestAuthSummary draft={pending.draft} loaded={pending.loaded} mode="signup" /></Box>
              ) : null}
              <Box
                aria-hidden
                sx={(theme) => ({
                  display: { xs: "block", tablet: "none" },
                  mt: 2,
                  ml: { xs: -2, sm: -4 },
                  width: { xs: "calc(100% + 32px)", sm: "calc(100% + 64px)" },
                  height: "1px",
                  bgcolor: "primary.main",
                  opacity: 0.3,
                  [theme.media.phoneLandscape]: { display: "block" },
                })}
              />
            </Box>

            <Stack 
              spacing={2.5} 
              sx={{ 
                width: "100%", 
                minWidth: 0, 
                wordBreak: "break-word",  
              }}
            >
              {duplicateEmail ? (
                <Alert severity="warning" role="alert">
                  Этот email уже зарегистрирован.{" "}
                  <Link href={signInHref} style={{ color: "inherit", fontWeight: 700 }}>
                    Войти
                  </Link>
                </Alert>
              ) : null}
              {formError ? (
                <Alert severity="warning" role="alert">
                  {formError}
                </Alert>
              ) : null}
              {versionsError ? (
                <Alert severity="error" role="alert">
                  {versionsError}
                </Alert>
              ) : null}

              <Stack 
                spacing={0.5} 
                sx={{ 
                  minWidth: 0,
                  pt: 1.5,
                }}>
                {accountKind === "CUSTOMER" ? (
                <TextField
                  label="Имя"
                  inputRef={nameRef}
                  fullWidth
                  autoComplete="name"
                  size="small"
                  margin="dense"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                  disabled={loading}
                  error={Boolean(nameError)}
                  helperText={nameError ?? " "}
                  slotProps={{
                    htmlInput: { maxLength: 120, suppressHydrationWarning: true },
                    formHelperText: { sx: { mt: 0.5, minHeight: 18 } },
                  }}
                />
                ) : null}
                <TextField
                  label="Email"
                  type="email"
                  fullWidth
                  autoComplete="email"
                  size="small"
                  margin="dense"
                  value={email}
                  error={Boolean(emailError)}
                  helperText={
                    <>
                      {emailHelper}
                      {!invitation.path && (
                        <>
                          {" · "}
                          <Button
                            type="button"
                            size="small"
                            color="inherit"
                            disabled={loading}
                            onClick={() => changeVerifiedEmail()}
                            aria-label={isOAuthMode ? "Другой способ регистрации" : "Изменить email"}
                            sx={{ p: 0, minWidth: 0, fontSize: "inherit", textDecoration: "underline" }}
                          >
                            {isOAuthMode ? "Другой способ" : "Изменить"}
                          </Button>
                        </>
                      )}
                    </>
                  }
                  slotProps={{
                    input: { readOnly: true },
                    formHelperText: { sx: { mt: 0.5, minHeight: 18 } },
                  }}
                />
                {!isOAuthMode ? (
                  <>
                    <TextField
                      label="Пароль"
                      inputRef={passwordRef}
                      type={passwordVisible ? "text" : "password"}
                      fullWidth
                      autoComplete="new-password"
                      size="small"
                      margin="dense"
                      value={password}
                      onChange={(e) => {
                        const nextPassword = e.target.value;
                        setPassword(nextPassword);
                        if (!nextPassword) {
                          setConfirmPassword("");
                          setConfirmPasswordVisible(false);
                        }
                        if (passwordError) setPasswordError(null);
                        if (confirmPasswordError) setConfirmPasswordError(null);
                      }}
                      disabled={loading}
                      error={Boolean(passwordError)}
                      helperText={passwordError ?? `Не короче ${SIGNUP_PASSWORD_MIN_LENGTH} символов`}
                      slotProps={{
                        input: {
                          endAdornment: (
                            <PasswordVisibilityButton
                              visible={passwordVisible}
                              onToggle={() => setPasswordVisible((current) => !current)}
                            />
                          ),
                        },
                        htmlInput: { maxLength: 120 },
                        formHelperText: { sx: { mt: 0.5, minHeight: 18 } },
                      }}
                    />
                    <Box
                      aria-hidden={showConfirmPassword ? undefined : true}
                      sx={{
                        visibility: showConfirmPassword ? "visible" : "hidden",
                        pointerEvents: showConfirmPassword ? "auto" : "none",
                      }}
                    >
                      <TextField
                        label="Подтвердите пароль"
                        inputRef={confirmRef}
                        type={confirmPasswordVisible ? "text" : "password"}
                        fullWidth
                        autoComplete="new-password"
                        size="small"
                        margin="dense"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (confirmPasswordError) setConfirmPasswordError(null);
                        }}
                        disabled={loading}
                        error={passwordMismatch || Boolean(confirmPasswordError)}
                        helperText={confirmPasswordError ?? (passwordMismatch ? "Пароль должен совпадать" : " ")}
                        slotProps={{
                          input: {
                            endAdornment: (
                              <PasswordVisibilityButton
                                visible={confirmPasswordVisible}
                                onToggle={() => setConfirmPasswordVisible((current) => !current)}
                              />
                            ),
                          },
                          htmlInput: { maxLength: 120, tabIndex: showConfirmPassword ? 0 : -1 },
                          formHelperText: { sx: { mt: 0.5, minHeight: 18 } },
                        }}
                      />
                    </Box>
                  </>
                ) : null}
              </Stack>
            </Stack>

            <Box
              aria-hidden
              sx={(theme) => ({
                display: { xs: "none", tablet: "flex" },
                flexDirection: "column",
                justifyContent: "center",
                alignItems: "center",
                height: "100%",
                [theme.media.phoneLandscape]: { display: "none" },
              })}
            >
              <Box sx={{ width: "1px", bgcolor: "primary.main", flex: 1, borderRadius: 1, opacity: 0.3 }} />
              <LogoIcon size={70} priority />
              <Box sx={{ width: "1px", bgcolor: "primary.main", flex: 1, borderRadius: 1, opacity: 0.3 }} />
            </Box>

            <Stack spacing={2.5} sx={{ width: "100%", minWidth: 0, wordBreak: "break-word" }}>
              {accountKind === "CUSTOMER" ? (
              <Box sx={(theme) => ({ display: "flex", justifyContent: "center", transform: { xs: "translateY(-0.5rem)", tablet: "translateY(0)" }, [theme.media.phoneLandscape]: { transform: "translateY(-0.5rem)" } })}>
                <LocationField
                  label="Город профиля"
                  caption={isRequestIntent ? "Город профиля" : undefined}
                  helperText={isRequestIntent ? pending.draft?.requestCityId
                    ? "Можно изменить. Место работ в заявке останется прежним."
                    : "Город вашего профиля. Место работ можно уточнить в чате с исполнителем."
                    : undefined}
                  emptyLabel="Выберите город"
                  tone="light"
                  value={customerCity}
                  onChange={(next) => {
                    setCustomerCity(next);
                    if (cityError) setCityError(null);
                  }}
                  disabled={loading}
                  error={Boolean(cityError)}
                  buttonRef={cityRef}
                />
              </Box>
              ) : null}

              <FormControl error={Boolean(legalError)} variant="standard" sx={{ minWidth: 0 }}>
                <Stack spacing={1}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={termsPrivacyAccepted}
                        onChange={(e) => {
                          setTermsPrivacyAccepted(e.target.checked);
                          if (legalError) setLegalError(null);
                        }}
                        disabled={loading || !versionsReady}
                      />
                    }
                    label={
                      <Typography variant="caption" sx={{ opacity: 0.9, overflowWrap: "anywhere" }}>
                        Принимаю{" "}
                        <Link
                          href="/terms"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void openLegalDoc("terms");
                          }}
                          style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}
                        >
                          пользовательское соглашение
                        </Link>{" "}
                        и{" "}
                        <Link
                          href="/privacy"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void openLegalDoc("privacy");
                          }}
                          style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}
                        >
                          политику обработки персональных данных
                        </Link>
                        . Это правила сервиса.
                      </Typography>
                    }
                    sx={{ alignItems: "flex-start", m: 0, width: "100%", minWidth: 0, "& .MuiFormControlLabel-label": { minWidth: 0 } }}
                  />
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={consentAccepted}
                        onChange={(e) => {
                          setConsentAccepted(e.target.checked);
                          if (legalError) setLegalError(null);
                        }}
                        disabled={loading || !versionsReady}
                      />
                    }
                    label={
                      <Typography variant="caption" sx={{ opacity: 0.9, overflowWrap: "anywhere" }}>
                        Даю отдельное{" "}
                        <Link
                          href="/consent"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void openLegalDoc("consent");
                          }}
                          style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}
                        >
                          согласие на обработку персональных данных
                        </Link>
                      </Typography>
                    }
                    sx={{ alignItems: "flex-start", m: 0, width: "100%", minWidth: 0, "& .MuiFormControlLabel-label": { minWidth: 0 } }}
                  />
                </Stack>
                <FormHelperText sx={{ mt: 0 }}>{legalError ?? " "}</FormHelperText>
              </FormControl>

              <Button
                variant="contained"
                size="large"
                fullWidth
                color="secondary"
                type="submit"
                loading={loading}
                disabled={!versionsReady || (isRequestIntent && !pending.loaded)}
              >
                {isRequestIntent && pending.draft ? "Завершить регистрацию и отправить заявку" : "Завершить регистрацию"}
              </Button>
              {!versionsReady && !versionsError ? (
                <Typography variant="body2" sx={{ textAlign: "center" }}>
                  Загружаем документы…
                </Typography>
              ) : null}
            </Stack>

            <Typography
              variant="body2"
              sx={(theme) => ({
                opacity: 0.9,
                gridColumn: { xs: "1", tablet: "1 / -1" },
                textAlign: "center",
                mt: { xs: 0, tablet: 2.5 },
                fontWeight: 300,
                fontSize: 12,
                color: "text.secondary",
                [theme.media.phoneLandscape]: {
                  gridColumn: "1",
                  mt: 0,
                },
              })}
            >
              Уже есть аккаунт?{" "}
              <Link href={signInHref} style={{ color: "inherit", fontWeight: 700, fontSize: 14 }}>
                Войти
              </Link>
            </Typography>
          </Box>
        </Box>
      </RainGlassPaper>

      <Dialog
        open={Boolean(legalDocOpen)}
        onClose={() => setLegalDocOpen(null)}
        fullWidth
        maxWidth="md"
        scroll="paper"
      >
        <DialogTitle>{dialogTitle}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            {openDoc?.version ? (
              <Typography variant="body2" sx={{ opacity: 0.8 }}>
                Версия: {openDoc.version}
              </Typography>
            ) : null}
            {openDoc?.error ? <Alert severity="error">{openDoc.error}</Alert> : null}
            {openDoc?.busy ? <Typography sx={{ opacity: 0.8 }}>Загрузка…</Typography> : null}
            {!openDoc?.busy && openDoc?.markdown ? (
              <Markdown markdown={openDoc.markdown} skipFirstH1 />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLegalDocOpen(null)}>Закрыть</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
