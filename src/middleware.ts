import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PROTECTED = ["/discover", "/creators", "/lists", "/scraping", "/settings", "/onboarding"];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!PROTECTED.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }
  const cookies = request.cookies;
  const session =
    cookies.get("better-auth.session_token") ??
    cookies.get("__Secure-better-auth.session_token");
  if (!session?.value) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/discover/:path*", "/creators/:path*", "/lists/:path*", "/scraping/:path*", "/settings/:path*", "/onboarding/:path*"],
};
