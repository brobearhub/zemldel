"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { setLastCabinetRole } from "@/widgets/cabinet-chrome/lib/cabinet-role-storage";
import { CabinetNotices } from "@/widgets/cabinet-chrome";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Container,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { CitySuggestItemDto } from "@/entities/city";
import { sitePageContainerSx } from "@/shared/config/site-layout";
import { useTariffsEnabled } from "@/shared/config/tariffs-config";
import { LocationField } from "@/features/select-city";
import Link from "@/shared/ui/Link";
import {
  hasProviderOnboardingFieldErrors,
  validateProviderOnboarding,
  type ProviderOnboardingFieldErrors,
  type ProviderOnboardingType,
} from "./validate-provider-onboarding";
import { JobTitleField } from "@/shared/ui/JobTitleField";
import { AvatarPickerField } from "./AvatarPickerField";

const TYPE_OPTIONS: Array<{ value: ProviderOnboardingType; label: string }> = [
  { value: "INDIVIDUAL", label: "Физлицо" },
  { value: "SELF_EMPLOYED", label: "Самозанятый" },
  { value: "SOLE_PROPRIETOR", label: "ИП" },
  { value: "COMPANY", label: "Организация" },
];

export function ProviderOnboardingForm({ returnTo }: { returnTo?: string } = {}) {
  const router = useRouter();
  const { update: updateSession } = useSession();
  const [type, setType] = useState<ProviderOnboardingType | null>(null);
  const [jobTitle, setJobTitle] = useState("");
  const [lastName, setLastName] = useState("");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [contactLastName, setContactLastName] = useState("");
  const [contactFirstName, setContactFirstName] = useState("");
  const [contactMiddleName, setContactMiddleName] = useState("");
  const [city, setCity] = useState<CitySuggestItemDto | null>(null);
  const [providerAvatar, setProviderAvatar] = useState<File | null>(null);
  const [contactAvatar, setContactAvatar] = useState<File | null>(null);
  const [avatarProcessing, setAvatarProcessing] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ProviderOnboardingFieldErrors>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [offerAcknowledged, setOfferAcknowledged] = useState(false);
  const [offerVersion, setOfferVersion] = useState<string | null>(null);
  const [offerLoadError, setOfferLoadError] = useState<string | null>(null);
  const tariffsEnabled = useTariffsEnabled();

  const isCompany = type === "COMPANY";

  useEffect(() => {
    if (!tariffsEnabled) return;
    let cancelled = false;
    async function loadOfferVersion() {
      try {
        const res = await fetch("/api/legal-docs/offer/current", {
          cache: "no-store",
        });
        const payload = (await res.json().catch(() => null)) as {
          version?: string;
          error?: string;
        } | null;
        if (!res.ok || !payload?.version) {
          throw new Error(payload?.error ?? "Не удалось загрузить оферту");
        }
        if (!cancelled) setOfferVersion(payload.version);
      } catch (e) {
        if (!cancelled) {
          setOfferLoadError(
            e instanceof Error ? e.message : "Не удалось загрузить оферту",
          );
        }
      }
    }
    void loadOfferVersion();
    return () => {
      cancelled = true;
    };
  }, [tariffsEnabled]);

  function clearField(key: keyof ProviderOnboardingFieldErrors) {
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function uploadAvatar(url: string, file: File): Promise<boolean> {
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch(url, { method: "POST", body: formData });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function uploadAvatars(
    providerId: string | null,
  ): Promise<string | null> {
    const [providerOk, contactOk] = await Promise.all([
      providerAvatar
        ? providerId
          ? uploadAvatar(`/api/providers/${providerId}/image`, providerAvatar)
          : Promise.resolve(false)
        : Promise.resolve(true),
      isCompany && contactAvatar
        ? uploadAvatar("/api/users/me/image", contactAvatar)
        : Promise.resolve(true),
    ]);
    if (!providerOk && !contactOk) return "avatars-failed";
    if (!providerOk) return "provider-avatar-failed";
    if (!contactOk) return "contact-avatar-failed";
    return null;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || avatarProcessing) return;
    setError(null);

    const nextErrors = validateProviderOnboarding({
      type,
      jobTitle,
      cityId: city?.id ?? null,
      lastName,
      firstName,
      legalName,
      contactLastName,
      contactFirstName,
    });
    setFieldErrors(nextErrors);
    if (hasProviderOnboardingFieldErrors(nextErrors)) return;

    if (!type || !city?.id) return;
    if (tariffsEnabled && (!offerAcknowledged || !offerVersion)) {
      setError("Нужно подтвердить ознакомление с офертой на платные услуги");
      return;
    }

    setLoading(true);
    let navigated = false;

    try {
      const response = await fetch("/api/providers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type,
          jobTitle: jobTitle.trim(),
          cityId: city.id,
          ...(tariffsEnabled && offerVersion ? { offerVersion } : {}),
          legal: isCompany
            ? { legalName: legalName.trim() }
            : {
                lastName: lastName.trim(),
                firstName: firstName.trim(),
                ...(middleName.trim() ? { middleName: middleName.trim() } : {}),
              },
          ...(isCompany
            ? {
                contact: {
                  lastName: contactLastName.trim(),
                  firstName: contactFirstName.trim(),
                  ...(contactMiddleName.trim()
                    ? { middleName: contactMiddleName.trim() }
                    : {}),
                },
              }
            : {}),
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        provider?: { id?: string };
        error?: string;
        message?: string | string[];
        fieldErrors?: ProviderOnboardingFieldErrors;
      } | null;

      if (!response.ok) {
        if (
          payload?.fieldErrors &&
          Object.keys(payload.fieldErrors).length > 0
        ) {
          setFieldErrors(payload.fieldErrors);
          return;
        }
        const message = Array.isArray(payload?.message)
          ? payload.message.join(", ")
          : payload?.message;
        setError(
          payload?.error ?? message ?? "Не удалось создать профиль исполнителя",
        );
        return;
      }

      // Why: профиль уже создан, поэтому сбой загрузки фото не должен оставлять пользователя на форме.
      const avatarNotice = await uploadAvatars(payload?.provider?.id ?? null);

      setLastCabinetRole("provider");
      // Why: jwt клиента ещё без профиля, поэтому город исполнителя не попадает в форму услуги.
      await updateSession().catch(() => undefined);
      navigated = true;
      router.push(
        returnTo ?? (avatarNotice
          ? `/pro/requests/feed?welcome=1&notice=${avatarNotice}`
          : "/pro/requests/feed?welcome=1"),
      );
      router.refresh();
    } catch {
      setError("Не удалось создать профиль исполнителя");
    } finally {
      // Why: router.push не ждёт перехода, а повторный сабмит создал бы второй профиль.
      if (!navigated) setLoading(false);
    }
  }

  return (
    <main>
      <Container maxWidth="sm" sx={sitePageContainerSx}>
        <Paper sx={{ p: { xs: 2, sm: 4 } }}>
          <Stack spacing={3}>
            <Stack spacing={1}>
              <Typography variant="h1" component="h1" sx={{ fontWeight: 700 }}>
                Создайте профиль
              </Typography>
              <Typography sx={{ color: "text.secondary" }}>
                Реквизиты можно добавить позже. Подтверждённые профили мы
                показываем выше и отмечаем значком.
              </Typography>
            </Stack>

            <CabinetNotices welcome="Аккаунт исполнителя создан. Осталось заполнить профиль." />

            {error ? (
              <Alert severity="error" role="alert">
                {error}
              </Alert>
            ) : null}
            {tariffsEnabled && offerLoadError ? (
              <Alert severity="error" role="alert">
                {offerLoadError}
              </Alert>
            ) : null}
            {fieldErrors.type ? (
              <Alert severity="error" role="alert">
                {fieldErrors.type}
              </Alert>
            ) : null}

            <Box component="form" onSubmit={onSubmit}>
              <Stack spacing={2.5}>
                <Box
                  role="radiogroup"
                  aria-label="Тип профиля"
                  sx={{
                    display: "grid",
                    gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr" },
                    gap: 1.5,
                  }}
                >
                  {TYPE_OPTIONS.map((option) => {
                    const selected = type === option.value;
                    return (
                      <Button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        variant={selected ? "contained" : "outlined"}
                        disabled={loading}
                        onClick={() => {
                          setType(option.value);
                          setFieldErrors({});
                        }}
                      >
                        {option.label}
                      </Button>
                    );
                  })}
                </Box>

                {type ? (
                  <Stack spacing={2}>
                    {isCompany ? (
                      <Stack spacing={1}>
                        <TextField
                          required
                          size="small"
                          label="Полное наименование"
                          value={legalName}
                          onChange={(event) => {
                            setLegalName(event.target.value);
                            clearField("legalName");
                          }}
                          disabled={loading}
                          fullWidth
                          error={Boolean(fieldErrors.legalName)}
                          helperText={fieldErrors.legalName ?? " "}
                        />
                        <AvatarPickerField
                          label="Аватар исполнителя"
                          file={providerAvatar}
                          maxMegabytes={10}
                          disabled={loading || avatarProcessing}
                          onChange={setProviderAvatar}
                          onProcessingChange={setAvatarProcessing}
                        />
                      </Stack>
                    ) : (
                      <Stack spacing={1}>
                        <PersonNameFields
                          lastName={lastName}
                          firstName={firstName}
                          middleName={middleName}
                          lastNameError={fieldErrors.lastName}
                          firstNameError={fieldErrors.firstName}
                          disabled={loading}
                          onLastName={(value) => {
                            setLastName(value);
                            clearField("lastName");
                          }}
                          onFirstName={(value) => {
                            setFirstName(value);
                            clearField("firstName");
                          }}
                          onMiddleName={setMiddleName}
                        />
                        <AvatarPickerField
                          label="Аватар исполнителя"
                          file={providerAvatar}
                          maxMegabytes={10}
                          disabled={loading || avatarProcessing}
                          onChange={setProviderAvatar}
                          onProcessingChange={setAvatarProcessing}
                        />
                      </Stack>
                    )}

                    {isCompany ? (
                      <Stack spacing={2}>
                        <Typography sx={{ fontWeight: 700 }}>
                          Контактное лицо
                        </Typography>
                        <PersonNameFields
                          lastName={contactLastName}
                          firstName={contactFirstName}
                          middleName={contactMiddleName}
                          lastNameError={fieldErrors.contactLastName}
                          firstNameError={fieldErrors.contactFirstName}
                          disabled={loading}
                          onLastName={(value) => {
                            setContactLastName(value);
                            clearField("contactLastName");
                          }}
                          onFirstName={(value) => {
                            setContactFirstName(value);
                            clearField("contactFirstName");
                          }}
                          onMiddleName={setContactMiddleName}
                        />
                        <AvatarPickerField
                          label="Фото контактного лица"
                          file={contactAvatar}
                          maxMegabytes={5}
                          disabled={loading || avatarProcessing}
                          onChange={setContactAvatar}
                          onProcessingChange={setAvatarProcessing}
                        />
                      </Stack>
                    ) : null}

                    <JobTitleField
                      value={jobTitle}
                      onChange={(value) => {
                        setJobTitle(value);
                        clearField("jobTitle");
                      }}
                      error={fieldErrors.jobTitle}
                      disabled={loading}
                    />
                    <LocationField
                      label="Город"
                      emptyLabel="Выберите город"
                      value={city}
                      onChange={(next) => {
                        setCity(next);
                        clearField("cityId");
                      }}
                      disabled={loading}
                      error={Boolean(fieldErrors.cityId)}
                      helperText={fieldErrors.cityId}
                    />
                  </Stack>
                ) : null}

                {tariffsEnabled ? (
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={offerAcknowledged}
                        onChange={(event) =>
                          setOfferAcknowledged(event.target.checked)
                        }
                        disabled={loading || !offerVersion}
                      />
                    }
                    label={
                      <Typography
                        variant="body2"
                        sx={{ color: "text.secondary" }}
                      >
                        Ознакомлен(а) с{" "}
                        <Link
                          href="/offer"
                          target="_blank"
                          rel="noopener noreferrer"
                          sx={{
                            color: "inherit",
                            fontWeight: 700,
                            textDecoration: "underline",
                          }}
                        >
                          офертой
                        </Link>
                        {offerVersion ? ` (версия ${offerVersion})` : ""}. Галочка
                        подтверждает, что текст оферты прочитан. Подключение и
                        оплата услуг выполняются отдельно.
                      </Typography>
                    }
                    sx={{ alignItems: "flex-start", m: 0 }}
                  />
                ) : null}

                <Button
                  type="submit"
                  variant="contained"
                  loading={loading}
                  disabled={(tariffsEnabled && (!offerAcknowledged || !offerVersion)) || avatarProcessing}
                  sx={{ alignSelf: "flex-start" }}
                >
                  Создать профиль
                </Button>
              </Stack>
            </Box>
          </Stack>
        </Paper>
      </Container>
    </main>
  );
}

function PersonNameFields(props: {
  lastName: string;
  firstName: string;
  middleName: string;
  lastNameError?: string;
  firstNameError?: string;
  disabled: boolean;
  onLastName: (value: string) => void;
  onFirstName: (value: string) => void;
  onMiddleName: (value: string) => void;
}) {
  return (
    <Stack spacing={0}>
      <TextField
        required
        size="small"
        label="Фамилия"
        value={props.lastName}
        onChange={(event) => props.onLastName(event.target.value)}
        disabled={props.disabled}
        fullWidth
        error={Boolean(props.lastNameError)}
        helperText={props.lastNameError ?? " "}
      />
      <TextField
        required
        size="small"
        label="Имя"
        value={props.firstName}
        onChange={(event) => props.onFirstName(event.target.value)}
        disabled={props.disabled}
        fullWidth
        error={Boolean(props.firstNameError)}
        helperText={props.firstNameError ?? " "}
      />
      <TextField
        size="small"
        label="Отчество"
        value={props.middleName}
        onChange={(event) => props.onMiddleName(event.target.value)}
        disabled={props.disabled}
        fullWidth
        helperText="Необязательно"
      />
    </Stack>
  );
}
