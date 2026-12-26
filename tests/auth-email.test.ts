import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MailConfigurationError,
  getMailStatus,
  resolveMailConfig,
  sendAuthEmail,
  sendMagicLinkEmail,
  sendOtpEmail,
  sendSignInEmail,
} from "@/server/auth/email";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mail adapter priority and configuration", () => {
  it("prefers Resend when RESEND_API_KEY and AUTH_EMAIL_FROM are both set", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const runtimeEnv = {
      APP_URL: "https://openeden.example.com",
      NODE_ENV: "production",
      RESEND_API_KEY: "re_secret_key",
      AUTH_EMAIL_FROM: "OpenEden <login@example.com>",
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "587",
      SMTP_USER: "smtp-user",
      SMTP_PASS: "smtp-pass",
    } as NodeJS.ProcessEnv;

    expect(resolveMailConfig(runtimeEnv)).toEqual({
      mode: "resend",
      apiKey: "re_secret_key",
      from: "OpenEden <login@example.com>",
    });
    expect(getMailStatus(runtimeEnv)).toMatchObject({
      mode: "resend",
      configured: true,
      devLog: false,
      provider: "resend",
    });

    const result = await sendAuthEmail(
      { to: "user@example.com", subject: "Sign in", text: "Click this link" },
      runtimeEnv,
    );
    expect(result).toEqual({ mode: "resend" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_secret_key");
    expect(JSON.parse(String(init.body))).toEqual({
      from: "OpenEden <login@example.com>",
      to: ["user@example.com"],
      subject: "Sign in",
      text: "Click this link",
    });
  });

  it("uses SMTP when Resend is not configured", async () => {
    const runtimeEnv = {
      APP_URL: "https://openeden.example.com",
      NODE_ENV: "production",
      AUTH_EMAIL_FROM: "OpenEden <login@example.com>",
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "2525",
      SMTP_USER: "smtp-user",
      SMTP_PASS: "smtp-pass",
    } as NodeJS.ProcessEnv;
    expect(resolveMailConfig(runtimeEnv)).toEqual({
      mode: "smtp",
      from: "OpenEden <login@example.com>",
      host: "smtp.example.com",
      port: 2525,
      secure: false,
      user: "smtp-user",
      pass: "smtp-pass",
    });
  });

  it("does not treat incomplete Resend or SMTP config as configured", () => {
    expect(
      resolveMailConfig({
        APP_URL: "https://openeden.example.com",
        NODE_ENV: "production",
        RESEND_API_KEY: "re_only_key",
      } as NodeJS.ProcessEnv),
    ).toEqual({ mode: "unconfigured" });
    expect(
      resolveMailConfig({
        APP_URL: "https://openeden.example.com",
        NODE_ENV: "production",
        SMTP_HOST: "smtp.example.com",
      } as NodeJS.ProcessEnv),
    ).toEqual({ mode: "unconfigured" });
  });

  it("uses SMTP with secure=true on port 465 and default port 587", () => {
    expect(
      resolveMailConfig({
        APP_URL: "https://openeden.example.com",
        NODE_ENV: "production",
        SMTP_HOST: "smtp.example.com",
        SMTP_PORT: "465",
        AUTH_EMAIL_FROM: "login@example.com",
      } as NodeJS.ProcessEnv),
    ).toMatchObject({ mode: "smtp", port: 465, secure: true, user: undefined, pass: undefined });

    expect(
      resolveMailConfig({
        APP_URL: "https://openeden.example.com",
        NODE_ENV: "production",
        SMTP_HOST: "smtp.example.com",
        AUTH_EMAIL_FROM: "login@example.com",
      } as NodeJS.ProcessEnv),
    ).toMatchObject({ mode: "smtp", port: 587, secure: false });
  });

  it("logs to console in localhost non-production dev mode without touching fetch or leaking in return value", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const runtimeEnv = {
      APP_URL: "http://localhost:3000",
      NODE_ENV: "development",
    } as NodeJS.ProcessEnv;
    expect(resolveMailConfig(runtimeEnv)).toEqual({ mode: "dev-log", reason: "localhost-dev" });

    const result = await sendAuthEmail(
      { to: "dev@example.com", subject: "Code", text: "One-time code: 123456" },
      runtimeEnv,
    );
    expect(result).toEqual({ mode: "dev-log" });
    expect(fetchMock).not.toHaveBeenCalled();
    const logged = String(logSpy.mock.calls[0]?.[0] ?? "");
    expect(logged).toContain("To: dev@example.com");
    expect(logged).toContain("Subject: Code");
    expect(logged).toContain("One-time code: 123456");
    expect(logged).not.toContain("re_");
  });

  it("allows explicit OPENEDEN_DEV_MAIL_LOG=1 even in production on a public URL", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const runtimeEnv = {
      APP_URL: "https://openeden.example.com",
      NODE_ENV: "production",
      OPENEDEN_DEV_MAIL_LOG: "1",
    } as NodeJS.ProcessEnv;
    expect(resolveMailConfig(runtimeEnv)).toEqual({ mode: "dev-log", reason: "explicit" });
    const result = await sendAuthEmail(
      { to: "dev@example.com", subject: "Sign in", text: "link" },
      runtimeEnv,
    );
    expect(result).toEqual({ mode: "dev-log" });
    expect(String(logSpy.mock.calls[0]?.[0] ?? "")).toContain("OPENEDEN_DEV_MAIL_LOG is enabled");
  });

  it("refuses to send in production when no provider is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const publicRuntimeEnv = {
      APP_URL: "https://openeden.example.com",
      NODE_ENV: "production",
      OPENEDEN_DEV_MAIL_LOG: "0",
    } as NodeJS.ProcessEnv;
    expect(resolveMailConfig(publicRuntimeEnv)).toEqual({ mode: "unconfigured" });
    expect(getMailStatus(publicRuntimeEnv)).toMatchObject({
      mode: "unconfigured",
      configured: false,
      devLog: false,
      provider: "none",
    });
    await expect(
      sendAuthEmail(
        { to: "user@example.com", subject: "Sign in", text: "secret code 123456" },
        publicRuntimeEnv,
      ),
    ).rejects.toMatchObject({ code: "EMAIL_NOT_CONFIGURED", status: 503 });
    await expect(
      sendAuthEmail(
        { to: "user@example.com", subject: "Sign in", text: "secret code 123456" },
        publicRuntimeEnv,
      ),
    ).rejects.toBeInstanceOf(MailConfigurationError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();

    const prodLocalhost = {
      APP_URL: "http://localhost:3000",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv;
    expect(resolveMailConfig(prodLocalhost)).toEqual({ mode: "unconfigured" });
  });
});

describe("auth email templates", () => {
  it("prints magic link, OTP and combined sign-in messages in dev log mode", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const linkResult = await sendMagicLinkEmail({
      to: "user@example.com",
      url: "http://localhost:3000/api/auth/magic-link/verify?token=abc",
    });
    expect(linkResult).toEqual({ mode: "dev-log" });
    expect(String(logSpy.mock.calls[0]?.[0] ?? "")).toContain(
      "http://localhost:3000/api/auth/magic-link/verify?token=abc",
    );

    await sendOtpEmail({ to: "user@example.com", otp: "654321", type: "sign-in" });
    const otpLog = String(logSpy.mock.calls[1]?.[0] ?? "");
    expect(otpLog).toContain("654321");
    expect(otpLog).toContain("Your OpenEden sign-in code");

    await sendSignInEmail({
      to: "user@example.com",
      url: "http://localhost:3000/api/auth/magic-link/verify?token=xyz",
      otp: "111222",
    });
    const combined = String(logSpy.mock.calls[2]?.[0] ?? "");
    expect(combined).toContain("Sign-in link: http://localhost:3000/api/auth/magic-link/verify?token=xyz");
    expect(combined).toContain("One-time code: 111222");
  });
});

describe("generic SMTP transport", () => {
  it("authenticates and delivers a message to a local SMTP server", async () => {
    const commands: string[] = [];
    let data = "";
    let inData = false;
    const server = net.createServer((socket) => {
      socket.write("220 localhost ESMTP\r\n");
      let buffer = "";
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        let index = buffer.indexOf("\r\n");
        while (index >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (inData) {
            if (line === ".") {
              inData = false;
              socket.write("250 2.0.0 OK queued\r\n");
            } else {
              data += `${line}\r\n`;
            }
          } else {
            commands.push(line);
            if (/^EHLO/i.test(line)) {
              socket.write("250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
            } else if (/^AUTH PLAIN /i.test(line)) {
              socket.write("235 2.7.0 Authentication successful\r\n");
            } else if (/^DATA/i.test(line)) {
              inData = true;
              socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
            } else if (/^QUIT/i.test(line)) {
              socket.write("221 2.0.0 Bye\r\n");
              socket.end();
            } else {
              socket.write("250 2.0.0 OK\r\n");
            }
          }
          index = buffer.indexOf("\r\n");
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("SMTP test server address unavailable");
      const result = await sendAuthEmail(
        { to: "dest@example.com", subject: "SMTP test", text: "Hello\n.dotline" },
        {
          APP_URL: "https://openeden.example.com",
          NODE_ENV: "production",
          AUTH_EMAIL_FROM: "OpenEden <login@example.com>",
          SMTP_HOST: "127.0.0.1",
          SMTP_PORT: String(address.port),
          SMTP_USER: "smtp-user@example.com",
          SMTP_PASS: "smtp-secret",
        } as NodeJS.ProcessEnv,
      );
      expect(result).toEqual({ mode: "smtp" });
      const authLine = commands.find((line) => /^AUTH PLAIN /i.test(line));
      expect(authLine).toBeTruthy();
      const decoded = Buffer.from(authLine!.split(" ")[2] ?? "", "base64").toString("utf8");
      expect(decoded).toBe("\0smtp-user@example.com\0smtp-secret");
      expect(commands.some((line) => /^MAIL FROM:<login@example\.com>$/i.test(line))).toBe(true);
      expect(commands.some((line) => /^RCPT TO:<dest@example\.com>$/i.test(line))).toBe(true);
      expect(data).toContain("From: OpenEden <login@example.com>");
      expect(data).toContain("To: dest@example.com");
      expect(data).toContain("Subject: SMTP test");
      expect(data).toContain("Hello\r\n..dotline");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
