import { NextResponse, type NextRequest } from "next/server";
import {
  STORE_HOST_HEADER,
  STORE_SLUG_COOKIE,
  buildSlugHostname,
  isSharedPreviewHostname,
  isValidStoreSlug,
  parseStoreSlugPath,
} from "./lib/store-routing";

function normalizeHost(rawHost: string): string {
  const first = rawHost.split(",")[0] ?? rawHost;
  const hostWithoutPort = first.split(":")[0] ?? first;
  return hostWithoutPort.trim().toLowerCase();
}

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  // Always strip any client-supplied internal header so external callers cannot spoof tenant host.
  requestHeaders.delete(STORE_HOST_HEADER);

  const incomingHost = normalizeHost(
    request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "localhost",
  );

  // 1. Explicit path-based storefront URL: /s/<store-slug>[/...]
  const slugRoute = parseStoreSlugPath(request.nextUrl.pathname);
  if (slugRoute) {
    requestHeaders.set(STORE_HOST_HEADER, buildSlugHostname(slugRoute.slug));

    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = slugRoute.rewrittenPathname;

    const response = NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    });
    response.cookies.set(STORE_SLUG_COOKIE, slugRoute.slug, {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
    });
    return response;
  }

  // 2. Subsequent navigations & API calls on shared preview hosts (e.g. *.run.app)
  if (isSharedPreviewHostname(incomingHost)) {
    const cookieSlug = request.cookies.get(STORE_SLUG_COOKIE)?.value;
    if (isValidStoreSlug(cookieSlug)) {
      requestHeaders.set(STORE_HOST_HEADER, buildSlugHostname(cookieSlug));
    }
  }

  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico).*)"],
};
