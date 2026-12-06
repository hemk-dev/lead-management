// Simple single-user login using ADMIN_USERNAME / ADMIN_PASSWORD from env.
// The session cookie is "<expiresAt>.<hmac>" signed with AUTH_SECRET (Web Crypto, works in proxy).

export const SESSION_COOKIE = "lm_session";
export const SESSION_DAYS = 14;

export function authEnabled() {
  return Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);
}

function secret() {
  return process.env.AUTH_SECRET || `${process.env.ADMIN_USERNAME}:${process.env.ADMIN_PASSWORD}`;
}

async function hmac(data: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createSessionToken() {
  const exp = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${exp}:${process.env.ADMIN_USERNAME}`;
  return `${exp}.${await hmac(payload)}`;
}

export async function verifySessionToken(token: string | undefined) {
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!exp || !sig || exp < Date.now()) return false;
  const expected = await hmac(`${exp}:${process.env.ADMIN_USERNAME}`);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

export function checkCredentials(username: string, password: string) {
  return username === process.env.ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD;
}
