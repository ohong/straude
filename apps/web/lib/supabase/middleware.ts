import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  formatSupabaseEnvHelp,
  getMissingSupabaseBrowserEnv,
} from "./env";

export async function updateSession(request: NextRequest) {
  const missing = getMissingSupabaseBrowserEnv();
  if (missing.length > 0) {
    if (process.env.NODE_ENV === "development") {
      if (
        request.nextUrl.pathname === "/dev/local-env" ||
        request.nextUrl.pathname === "/manifest.webmanifest"
      ) {
        return NextResponse.next({ request });
      }

      if (request.nextUrl.pathname.startsWith("/api/")) {
        return NextResponse.json(
          {
            error: "Local Supabase env is not configured.",
            missing,
            next: [
              "bun run local:up",
              "bun run local:env",
              "bun run local:seed",
              "bun run dev:local",
            ],
          },
          { status: 503 }
        );
      }

      const url = request.nextUrl.clone();
      url.pathname = "/dev/local-env";
      url.searchParams.set("from", request.nextUrl.pathname);
      return NextResponse.redirect(url);
    }

    throw new Error(formatSupabaseEnvHelp(missing));
  }

  const pathname = request.nextUrl.pathname;

  // API routes perform their own server-confirmed auth checks and cookie
  // refresh via createClient(); running getUser() in middleware doubles auth
  // latency on every API call (kudos, comments, follow, feed, sidebar, etc.).
  if (pathname.startsWith("/api/")) {
    return NextResponse.next({ request });
  }

  const protectedPaths = ["/settings", "/post/new", "/search", "/messages", "/notifications", "/admin", "/usage"];
  const isProtected = pathname === "/recap" || protectedPaths.some((p) =>
    pathname.startsWith(p)
  );

  // Fast-path unauthenticated requests with no Supabase auth cookies: avoids
  // instantiating the SSR client and eliminates unnecessary middleware work on
  // the landing page and public routes while preserving server-confirmed auth
  // whenever a session cookie is present.
  const hasSupabaseCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-"));

  if (!hasSupabaseCookie) {
    if (isProtected) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("next", pathname + request.nextUrl.search);
      const redirectResponse = NextResponse.redirect(url);
      redirectResponse.headers.set("Server-Timing", "mw-auth;dur=0");
      return redirectResponse;
    }
    const response = NextResponse.next({ request });
    response.headers.set("Server-Timing", "mw-auth;dur=0");
    return response;
  }

  let supabaseResponse = NextResponse.next({ request });
  type CookieOptions = Parameters<typeof supabaseResponse.cookies.set>[2];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const authStart = Date.now();
  const { data, error } = await supabase.auth.getUser();
  const userId = error ? null : data?.user?.id ?? null;
  // Surfaced to the perf harness and RUM via the Server-Timing response header
  supabaseResponse.headers.set(
    "Server-Timing",
    `mw-auth;dur=${Date.now() - authStart}`
  );

  // Redirect authenticated users from landing to feed
  const redirectWithSession = (targetPathname: string) => {
    const url = request.nextUrl.clone();
    url.pathname = targetPathname;
    if (targetPathname === "/login") {
      url.search = "";
      url.searchParams.set("next", pathname + request.nextUrl.search);
    }
    const redirectResponse = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) =>
      redirectResponse.cookies.set(cookie)
    );
    const serverTiming = supabaseResponse.headers.get("Server-Timing");
    if (serverTiming) {
      redirectResponse.headers.set("Server-Timing", serverTiming);
    }
    return redirectResponse;
  };

  if (userId && pathname === "/") {
    return redirectWithSession("/feed");
  }

  if (!userId && isProtected) {
    return redirectWithSession("/login");
  }

  return supabaseResponse;
}
