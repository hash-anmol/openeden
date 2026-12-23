import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const res = await fetch(new URL("/api/auth/sign-out", request.url), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: request.headers.get("cookie") ?? "",
    },
  });
  const response = NextResponse.json({ ok: res.ok });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookie) response.headers.append("Set-Cookie", c);
  return response;
}
