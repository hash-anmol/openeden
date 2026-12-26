import { AsyncLocalStorage } from "node:async_hooks";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import { env } from "@/lib/env";

export type MailDeliveryMode = "resend" | "smtp" | "dev-log" | "unconfigured";

export type MailConfig =
  | { mode: "resend"; from: string; apiKey: string }
  | {
      mode: "smtp";
      from: string;
      host: string;
      port: number;
      secure: boolean;
      user?: string;
      pass?: string;
    }
  | { mode: "dev-log"; reason: "explicit" | "localhost-dev" }
  | { mode: "unconfigured" };

export interface AuthMailMessage {
  to: string;
  subject: string;
  text: string;
}

export class MailConfigurationError extends Error {
  readonly code = "EMAIL_NOT_CONFIGURED";
  readonly status = 503;

  constructor() {
    super(
      "Email delivery is not configured. Set RESEND_API_KEY and AUTH_EMAIL_FROM, or SMTP_HOST and AUTH_EMAIL_FROM.",
    );
    this.name = "MailConfigurationError";
  }
}

const magicLinkCapture = new AsyncLocalStorage<{ url?: string }>();

function rawEnv(runtimeEnv: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = runtimeEnv[key];
  return typeof value === "string" ? value : undefined;
}

function resolveValue(
  runtimeEnv: NodeJS.ProcessEnv,
  key: string,
  fallback: string | undefined,
): string {
  const value = rawEnv(runtimeEnv, key);
  if (value !== undefined) return value;
  if (runtimeEnv === process.env) {
    const known = (env as unknown as Record<string, string | undefined>)[key];
    if (known !== undefined) return known;
  }
  return fallback ?? "";
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

function boolEnv(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(clean(value));
}

function isLocalhostUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

export function resolveMailConfig(runtimeEnv: NodeJS.ProcessEnv = process.env): MailConfig {
  const from = clean(resolveValue(runtimeEnv, "AUTH_EMAIL_FROM", env.AUTH_EMAIL_FROM));
  const resendKey = clean(resolveValue(runtimeEnv, "RESEND_API_KEY", env.RESEND_API_KEY));
  if (resendKey && from) {
    return { mode: "resend", apiKey: resendKey, from };
  }

  const smtpHost = clean(resolveValue(runtimeEnv, "SMTP_HOST", env.SMTP_HOST));
  if (smtpHost && from) {
    const portRaw = clean(resolveValue(runtimeEnv, "SMTP_PORT", env.SMTP_PORT));
    const parsedPort = Number.parseInt(portRaw || "587", 10);
    const port = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 587;
    const smtpUser = clean(resolveValue(runtimeEnv, "SMTP_USER", env.SMTP_USER));
    const smtpPass = resolveValue(runtimeEnv, "SMTP_PASS", env.SMTP_PASS);
    return {
      mode: "smtp",
      from,
      host: smtpHost,
      port,
      secure: boolEnv(resolveValue(runtimeEnv, "SMTP_SECURE", "")) || port === 465,
      user: smtpUser || undefined,
      pass: smtpPass || undefined,
    };
  }

  if (boolEnv(resolveValue(runtimeEnv, "OPENEDEN_DEV_MAIL_LOG", env.OPENEDEN_DEV_MAIL_LOG))) {
    return { mode: "dev-log", reason: "explicit" };
  }

  const appUrl = clean(resolveValue(runtimeEnv, "APP_URL", env.APP_URL)) || "http://localhost:3000";
  const nodeEnv = clean(resolveValue(runtimeEnv, "NODE_ENV", process.env.NODE_ENV ?? "development"));
  if (isLocalhostUrl(appUrl) && nodeEnv !== "production") {
    return { mode: "dev-log", reason: "localhost-dev" };
  }

  return { mode: "unconfigured" };
}

export function getMailStatus(runtimeEnv: NodeJS.ProcessEnv = process.env): {
  mode: MailDeliveryMode;
  configured: boolean;
  devLog: boolean;
  provider: "resend" | "smtp" | "console" | "none";
} {
  const config = resolveMailConfig(runtimeEnv);
  return {
    mode: config.mode,
    configured: config.mode === "resend" || config.mode === "smtp",
    devLog: config.mode === "dev-log",
    provider:
      config.mode === "resend"
        ? "resend"
        : config.mode === "smtp"
          ? "smtp"
          : config.mode === "dev-log"
            ? "console"
            : "none",
  };
}

export async function sendAuthEmail(
  message: AuthMailMessage,
  runtimeEnv: NodeJS.ProcessEnv = process.env,
): Promise<{ mode: "resend" | "smtp" | "dev-log" }> {
  const config = resolveMailConfig(runtimeEnv);
  if (config.mode === "resend") {
    await sendViaResend(config, message);
    return { mode: "resend" };
  }
  if (config.mode === "smtp") {
    await sendViaSmtp(config, message);
    return { mode: "smtp" };
  }
  if (config.mode === "dev-log") {
    const label =
      config.reason === "explicit"
        ? "OPENEDEN_DEV_MAIL_LOG is enabled"
        : "localhost development mode";
    console.info(
      [
        `[openeden][auth-email] Development mail log (${label}; no real email sent)`,
        `To: ${message.to}`,
        `Subject: ${message.subject}`,
        "",
        message.text,
        "",
      ].join("\n"),
    );
    return { mode: "dev-log" };
  }
  throw new MailConfigurationError();
}

async function sendViaResend(
  config: Extract<MailConfig, { mode: "resend" }>,
  message: AuthMailMessage,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });
  } catch {
    throw new Error("Could not reach the email provider.");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const safeDetail = detail.replace(/\s+/g, " ").slice(0, 200);
    throw new Error(
      `Email provider rejected the message (${response.status})${safeDetail ? `: ${safeDetail}` : ""}`,
    );
  }
}

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function envelopeAddress(from: string): string {
  const match = from.match(/<([^>]+)>/);
  if (match?.[1]) return match[1].trim();
  const plain = from.match(/[^\s<>]+@[^\s<>]+/);
  return plain?.[0] ?? from.trim();
}

function buildMimeMessage(config: Extract<MailConfig, { mode: "smtp" }>, message: AuthMailMessage): string {
  const headers = [
    `From: ${singleLine(config.from)}`,
    `To: ${singleLine(message.to)}`,
    `Subject: ${singleLine(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  const body = message.text.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

interface SmtpReply {
  code: number;
  lines: string[];
  text: string;
}

class SmtpClient {
  private socket: net.Socket | tls.TLSSocket;
  private buffer = "";
  private lines: string[] = [];
  private waiters: Array<{ resolve: (reply: SmtpReply) => void; reject: (error: Error) => void }> = [];
  private failure: Error | null = null;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attach(socket);
  }

  private onData = (chunk: Buffer | string) => {
    this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    this.process();
  };

  private onError = (error: Error) => {
    this.fail(error);
  };

  private onClose = () => {
    this.fail(new Error("SMTP connection closed unexpectedly."));
  };

  private onTimeout = () => {
    this.fail(new Error("SMTP connection timed out."));
  };

  private attach(socket: net.Socket | tls.TLSSocket) {
    socket.setTimeout(15000);
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
    socket.on("timeout", this.onTimeout);
  }

  private detach(socket: net.Socket | tls.TLSSocket) {
    socket.off("data", this.onData);
    socket.off("error", this.onError);
    socket.off("close", this.onClose);
    socket.off("timeout", this.onTimeout);
  }

  private fail(error: Error) {
    if (!this.failure) this.failure = error;
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }

  private process() {
    let index = this.buffer.indexOf("\r\n");
    while (index >= 0) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 2);
      this.lines.push(line);
      if (/^\d{3} /.test(line)) {
        const lines = this.lines.splice(0);
        const reply: SmtpReply = {
          code: Number.parseInt(line.slice(0, 3), 10),
          lines,
          text: lines.join("\n"),
        };
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(reply);
      }
      index = this.buffer.indexOf("\r\n");
    }
  }

  readReply(): Promise<SmtpReply> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.process();
    });
  }

  async command(command: string, expectedCodes: number[]): Promise<SmtpReply> {
    this.socket.write(`${command}\r\n`);
    const reply = await this.readReply();
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP server rejected ${command.split(" ")[0]} (${reply.code}).`);
    }
    return reply;
  }

  async upgradeToTls(host: string): Promise<void> {
    const plain = this.socket;
    this.detach(plain);
    await new Promise<void>((resolve, reject) => {
      const secureSocket = tls.connect({ socket: plain, servername: host }, () => {
        secureSocket.off("error", reject);
        resolve();
      });
      secureSocket.once("error", reject);
      this.socket = secureSocket;
    });
    this.buffer = "";
    this.lines = [];
    this.failure = null;
    this.attach(this.socket);
  }

  async writeData(data: string): Promise<SmtpReply> {
    const normalized = data.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
    const dotStuffed = normalized
      .split("\r\n")
      .map((line) => (line.startsWith(".") ? `.${line}` : line))
      .join("\r\n");
    this.socket.write(`${dotStuffed}\r\n.\r\n`);
    const reply = await this.readReply();
    if (reply.code !== 250) {
      throw new Error(`SMTP server rejected message data (${reply.code}).`);
    }
    return reply;
  }

  close() {
    try {
      this.socket.end();
      this.socket.destroy();
    } catch {
      // ignore close failures
    }
  }
}

async function connectSmtp(
  config: Extract<MailConfig, { mode: "smtp" }>,
): Promise<SmtpClient> {
  const socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    if (config.secure) {
      const secureSocket = tls.connect(
        { host: config.host, port: config.port, servername: config.host },
        () => {
          secureSocket.off("error", onError);
          resolve(secureSocket);
        },
      );
      secureSocket.once("error", onError);
      return;
    }
    const plainSocket = net.createConnection({ host: config.host, port: config.port }, () => {
      plainSocket.off("error", onError);
      resolve(plainSocket);
    });
    plainSocket.once("error", onError);
  });
  const client = new SmtpClient(socket);
  const greeting = await client.readReply();
  if (greeting.code !== 220) {
    client.close();
    throw new Error(`SMTP server rejected connection (${greeting.code}).`);
  }
  return client;
}

async function sendViaSmtp(
  config: Extract<MailConfig, { mode: "smtp" }>,
  message: AuthMailMessage,
): Promise<void> {
  const hostname =
    os
      .hostname()
      .replace(/[^A-Za-z0-9.-]/g, "")
      .slice(0, 60) || "localhost";
  const client = await connectSmtp(config);
  try {
    let ehlo = await client.command(`EHLO ${hostname}`, [250]);
    if (!config.secure && /\bSTARTTLS\b/i.test(ehlo.text)) {
      await client.command("STARTTLS", [220]);
      await client.upgradeToTls(config.host);
      ehlo = await client.command(`EHLO ${hostname}`, [250]);
    }

    if (config.user && config.pass) {
      const supportsPlain = /\bAUTH\b[^\n]*\bPLAIN\b/i.test(ehlo.text) || /\bPLAIN\b[^\n]*\bAUTH\b/i.test(ehlo.text);
      const supportsLogin = /\bAUTH\b[^\n]*\bLOGIN\b/i.test(ehlo.text) || /\bLOGIN\b[^\n]*\bAUTH\b/i.test(ehlo.text);
      if (supportsPlain || !supportsLogin) {
        const token = Buffer.from(`\0${config.user}\0${config.pass}`, "utf8").toString("base64");
        await client.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await client.command("AUTH LOGIN", [334]);
        await client.command(Buffer.from(config.user, "utf8").toString("base64"), [334]);
        await client.command(Buffer.from(config.pass, "utf8").toString("base64"), [235]);
      }
    }

    const from = envelopeAddress(config.from);
    await client.command(`MAIL FROM:<${singleLine(from)}>`, [250]);
    await client.command(`RCPT TO:<${singleLine(message.to)}>`, [250, 251]);
    await client.command("DATA", [354]);
    await client.writeData(buildMimeMessage(config, message));
    try {
      await client.command("QUIT", [221]);
    } catch {
      // message was accepted; ignore QUIT failures
    }
  } finally {
    client.close();
  }
}

function magicLinkText(url: string, expiresInMinutes: number): string {
  return [
    "Sign in to OpenEden",
    "",
    "Click the link below to sign in. It expires in " + expiresInMinutes + " minutes and can only be used once:",
    "",
    url,
    "",
    "If you didn't request this, you can safely ignore this email.",
  ].join("\n");
}

function otpText(otp: string, expiresInMinutes: number, purpose: string): string {
  return [
    purpose,
    "",
    `Your one-time code is: ${otp}`,
    "",
    `This code expires in ${expiresInMinutes} minutes. If you didn't request it, you can safely ignore this email.`,
  ].join("\n");
}

export async function sendMagicLinkEmail(input: {
  to: string;
  url: string;
  expiresInMinutes?: number;
}): Promise<{ mode: "resend" | "smtp" | "dev-log" | "captured" }> {
  const capture = magicLinkCapture.getStore();
  if (capture) {
    capture.url = input.url;
    return { mode: "captured" };
  }
  const result = await sendAuthEmail({
    to: input.to,
    subject: "Your OpenEden sign-in link",
    text: magicLinkText(input.url, input.expiresInMinutes ?? 10),
  });
  return result;
}

export async function sendOtpEmail(input: {
  to: string;
  otp: string;
  type: "sign-in" | "email-verification" | "forget-password" | "change-email";
  expiresInMinutes?: number;
}): Promise<{ mode: "resend" | "smtp" | "dev-log" }> {
  const expiresInMinutes = input.expiresInMinutes ?? 10;
  const purposes: Record<typeof input.type, { subject: string; purpose: string }> = {
    "sign-in": {
      subject: "Your OpenEden sign-in code",
      purpose: "Sign in to OpenEden",
    },
    "email-verification": {
      subject: "Verify your OpenEden email",
      purpose: "Verify your email address for OpenEden",
    },
    "forget-password": {
      subject: "Your OpenEden password reset code",
      purpose: "Reset your OpenEden password",
    },
    "change-email": {
      subject: "Confirm your new OpenEden email",
      purpose: "Confirm your new email address for OpenEden",
    },
  };
  const copy = purposes[input.type];
  return sendAuthEmail({
    to: input.to,
    subject: copy.subject,
    text: otpText(input.otp, expiresInMinutes, copy.purpose),
  });
}

export async function sendSignInEmail(input: {
  to: string;
  url: string;
  otp: string;
  expiresInMinutes?: number;
}): Promise<{ mode: "resend" | "smtp" | "dev-log" }> {
  const expiresInMinutes = input.expiresInMinutes ?? 10;
  const text = [
    "Sign in to OpenEden",
    "",
    "Use either the secure link or the 6-digit code below. Both expire in " + expiresInMinutes + " minutes and can only be used once.",
    "",
    `Sign-in link: ${input.url}`,
    "",
    `One-time code: ${input.otp}`,
    "",
    "If you didn't request this, you can safely ignore this email.",
  ].join("\n");
  return sendAuthEmail({
    to: input.to,
    subject: "Your OpenEden sign-in link and code",
    text,
  });
}

export async function sendPasswordResetEmail(input: {
  to: string;
  url: string;
  name?: string;
}): Promise<{ mode: "resend" | "smtp" | "dev-log" }> {
  const greeting = input.name?.trim() ? `Hi ${singleLine(input.name)},` : "Hi,";
  const text = [
    greeting,
    "",
    "We received a request to reset your OpenEden password.",
    "Open this link to choose a new password. It expires in 1 hour and can only be used once:",
    "",
    input.url,
    "",
    "If you didn't request a password reset, you can safely ignore this email.",
  ].join("\n");
  return sendAuthEmail({
    to: input.to,
    subject: "Reset your OpenEden password",
    text,
  });
}

export async function sendOtpPasswordResetEmail(input: {
  to: string;
  otp: string;
  expiresInMinutes?: number;
}): Promise<{ mode: "resend" | "smtp" | "dev-log" }> {
  const expiresInMinutes = input.expiresInMinutes ?? 10;
  return sendAuthEmail({
    to: input.to,
    subject: "Reset your OpenEden password",
    text: [
      "Reset your OpenEden password",
      "",
      `Your password reset code is: ${input.otp}`,
      "",
      `This code expires in ${expiresInMinutes} minutes. If you didn't request a password reset, you can safely ignore this email.`,
    ].join("\n"),
  });
}

export async function withCapturedMagicLink<T>(
  operation: () => Promise<T>,
): Promise<{ result: T; url: string | null }> {
  const store: { url?: string } = {};
  const result = await magicLinkCapture.run(store, operation);
  return { result, url: store.url ?? null };
}
