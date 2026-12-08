import { proxyProviderJson } from "@/shared/api/backend/server/proxy-provider-json";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return proxyProviderJson(
    request,
    `/pro/requests/${encodeURIComponent(id)}/provider-work/client-email`,
  );
}
