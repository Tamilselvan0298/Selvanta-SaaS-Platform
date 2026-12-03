import { NextResponse, type NextRequest } from "next/server";
import {
  STORE_HOST_HEADER,
  STORE_SLUG_COOKIE,
  buildSlugHostname,
  isSharedPreviewHostname,
  isValidStoreSlug,
} from "@/lib/store-routing";
import { normalizeHostname } from "@/lib/tenant";

const API_BASE_URL = (process.env.API_BASE_URL ?? "http://localhost:8080").replace(/\/+$/, "");

function resolveProxyHostname(request: NextRequest): string {
  const routedHost = request.headers.get(STORE_HOST_HEADER);
  if (routedHost) {
    return normalizeHostname(routedHost);
  }
  const rawHost =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "localhost";
  const hostname = normalizeHostname(rawHost);
  if (isSharedPreviewHostname(hostname)) {
    const cookieSlug = request.cookies.get(STORE_SLUG_COOKIE)?.value;
    if (isValidStoreSlug(cookieSlug)) {
      return buildSlugHostname(cookieSlug);
    }
  }
  return hostname;
}

async function proxyToApi(request: NextRequest, pathSegments: string[]) {
  const hostname = resolveProxyHostname(request);
  const targetPath = pathSegments.map(encodeURIComponent).join("/");
  const targetUrl = `${API_BASE_URL}/api/v1/storefront/${targetPath}`;

  const body =
    request.method === "GET" || request.method === "HEAD" ? undefined : await request.text();

  const idempotencyKey = request.headers.get("idempotency-key");
  const upstream = await fetch(targetUrl, {
    method: request.method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      "x-forwarded-host": hostname,
    },
    body,
    cache: "no-store",
  });

  const text = await upstream.text();
  const replayed = upstream.headers.get("idempotency-replayed");
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
      ...(replayed ? { "Idempotency-Replayed": replayed } : {}),
    },
  });
}

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxyToApi(request, path);
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxyToApi(request, path);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return proxyToApi(request, path);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return proxyToApi(request, path);
}
