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

  let supabaseResponse = NextResponse.next({ request });
  type CookieOptions = Parameters<typeof supabaseResponse.cookies.set>[2];

  let userId: string | null = null;
  let authMs = 0;
  if (request.cookies.getAll().some(({ name }) => name.startsWith("sb-"))) {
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
    userId = error ? null : data?.user?.id ?? null;
    authMs = Date.now() - authStart;
  }

  // Surfaced to the perf harness and RUM via the Server-Timing response header
  supabaseResponse.headers.set(
    "Server-Timing",
    `mw-auth;dur=${authMs}`
  );

  // Redirect authenticated users from landing to feed
  const redirectWithSession = (pathname: string) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    if (pathname === "/login") {
      url.search = "";
      url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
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

  if (userId && request.nextUrl.pathname === "/") {
    return redirectWithSession("/feed");
  }

  // Protect app routes
  const protectedPaths = ["/settings", "/post/new", "/search", "/messages", "/notifications", "/admin", "/usage"];
  const isProtected = request.nextUrl.pathname === "/recap" || protectedPaths.some((p) =>
    request.nextUrl.pathname.startsWith(p)
  );

  if (!userId && isProtected) {
    return redirectWithSession("/login");
  }

  return supabaseResponse;
}
