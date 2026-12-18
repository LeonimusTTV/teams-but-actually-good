import { clearAuthToken, getAuthToken, setAuthToken } from "./storage";
import type { SettingsData } from "./settings-snapshot";

// http://localhost:3001 for a local API
export const API_BASE_URL = "https://api.teamsbutactuallygood.dev";
const API_VERSION = "v1";

/**
 * Requests go straight from the Teams page: Teams' CSP currently allows
 * connect-src https:, and the API answers with CORS headers for the Teams
 * origins. Authentication uses a Bearer token, no cookie (they would be
 * third-party cookies here).
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Raised when the sync token is missing, expired or revoked */
export class NotConnectedError extends ApiError {
  constructor() {
    super("You are not connected to your sync account.", 401);
  }
}

function url(path: string) {
  return `${API_BASE_URL}/${API_VERSION}${path}`;
}

async function request<T>(
  path: string,
  init: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = true, headers, ...rest } = init;
  const finalHeaders = new Headers(headers);

  if (auth) {
    const token = getAuthToken();
    if (!token) throw new NotConnectedError();
    finalHeaders.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url(path), {
      ...rest,
      headers: finalHeaders,
      credentials: "omit",
    });
  } catch {
    // Network down, API unreachable, or blocked by CORS/CSP (no details are
    // given to scripts in that case)
    throw new ApiError(
      "Could not reach the sync server. Check your internet connection.",
      0,
    );
  }

  if (auth && response.status === 401) {
    clearAuthToken();
    throw new NotConnectedError();
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON
  }

  if (!response.ok && response.status !== 410) {
    const message =
      (body as { error?: string | { message?: string } } | null)?.error;
    const text =
      typeof message === "string" ? message : message?.message ?? "";
    if (response.status === 429) {
      throw new ApiError(
        "Too many requests to the sync server, try again in a few minutes.",
        429,
      );
    }
    throw new ApiError(
      `The sync server answered with an error (HTTP ${response.status})${text ? `: ${text}` : ""}.`,
      response.status,
    );
  }

  return body as T;
}

export interface PairingStart {
  pairingId: string;
  userCode: string;
  verificationPath: string;
  expiresIn: number;
  interval: number;
}

export function startPairing(): Promise<PairingStart> {
  return request<PairingStart>("/pair/start", { method: "POST", auth: false });
}

export function getVerificationUrl(pairing: PairingStart): string {
  return `${API_BASE_URL}${pairing.verificationPath}`;
}

/**
 * Polls until the user confirmed the login in the browser tab.
 * Resolves true when connected, false when expired or cancelled.
 */
export async function waitForPairing(
  pairing: PairingStart,
  signal: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + pairing.expiresIn * 1000;
  const interval = Math.max(pairing.interval, 2) * 1000;

  while (!signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    if (signal.aborted) return false;

    const result = await request<{ status: string; token?: string }>(
      "/pair/poll",
      {
        method: "POST",
        auth: false,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pairingId: pairing.pairingId }),
      },
    );

    if (result?.status === "approved" && result.token) {
      setAuthToken(result.token);
      return true;
    }
    if (result?.status !== "pending") return false;
  }
  return false;
}

export function isConnected(): boolean {
  return getAuthToken() !== null;
}

export function disconnect(): void {
  clearAuthToken();
}

/** Checks the token with the server, clears it when it is no longer valid */
export async function checkConnection(): Promise<boolean> {
  if (!isConnected()) return false;
  try {
    await request("/isLoggedIn");
    return true;
  } catch (error) {
    if (error instanceof NotConnectedError) return false;
    // Server unreachable: keep the token, it may still be valid
    return true;
  }
}

export async function uploadSettings(data: SettingsData): Promise<void> {
  await request("/sync/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data }),
  });
}

export async function downloadSettings(): Promise<unknown> {
  return request<unknown>("/sync/download");
}
