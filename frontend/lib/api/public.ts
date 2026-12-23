// Owner auth bootstrap (public endpoints, no retry).
import { publicFetch, sessionChanged } from "./transport";

export async function login(email: string, password: string): Promise<void> {
  sessionChanged();
  await publicFetch<void>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  sessionChanged(); // other tabs must probe after the new cookie is committed
  // Session lives in HttpOnly cookies only; the body carries no tokens.
}

export async function register(
  email: string,
  password: string,
  inviteCode: string,
): Promise<{ message: string }> {
  return publicFetch<{ message: string }>("/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, invite_code: inviteCode }),
  });
}

export async function verifyEmail(token: string, password: string): Promise<{ message: string }> {
  return publicFetch<{ message: string }>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

export async function resendVerification(email: string): Promise<{ message: string }> {
  return publicFetch<{ message: string }>("/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function requestPasswordReset(email: string): Promise<{ message: string }> {
  return publicFetch<{ message: string }>("/auth/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function confirmPasswordReset(token: string, password: string): Promise<{ message: string }> {
  return publicFetch<{ message: string }>("/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}
