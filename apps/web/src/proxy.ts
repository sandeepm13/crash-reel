import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "bb_session";

/**
 * Cheap route protection: no session cookie means /login. The cookie is only checked for
 * presence here; the api is the authority, and a stale cookie makes its first call answer 401,
 * which sends the user to /login too (see lib/api/http.ts).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const signedIn = request.cookies.has(SESSION_COOKIE);
  const isAuthPage = pathname === "/login" || pathname === "/signup";

  if (!signedIn && pathname.startsWith("/app")) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  if (signedIn && isAuthPage) return NextResponse.redirect(new URL("/app", request.url));
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*", "/login", "/signup"] };
