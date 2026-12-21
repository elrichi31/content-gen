import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const CAROUSEL_RENDER_PATH = "/internal-carousel-render";
export const CAROUSEL_RENDER_HEADER = "x-carousel-render-ticket";
const lifetime = 60_000;
// ponytail: uso único en memoria por proceso; mover a Postgres al desplegar varios procesos.
const used = new Map<string, number>();

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(`carousel-render:${payload}`).digest();
}

export function issueCarouselRenderTicket() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Define BETTER_AUTH_SECRET para usar el render interno de carruseles.");
  const payload = `${Date.now() + lifetime}.${randomUUID()}`;
  return `${payload}.${signature(payload, secret).toString("hex")}`;
}

export function consumeCarouselRenderTicket(ticket: string | null) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32 || !ticket) return false;
  const parts = /^(\d{13})\.([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(ticket);
  if (!parts) return false;
  const [, until, nonce, digest] = parts;
  const expires = Number(until);
  const now = Date.now();
  if (expires <= now || expires > now + lifetime || !timingSafeEqual(signature(`${until}.${nonce}`, secret), Buffer.from(digest, "hex"))) return false;
  for (const [key, expiry] of used) if (expiry <= now) used.delete(key);
  if (used.has(nonce)) return false;
  used.set(nonce, expires);
  return true;
}
