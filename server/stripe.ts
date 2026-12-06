import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Integration Stripe minimale (sans SDK lourd) :
 * - verification HMAC-SHA256 des webhooks Stripe-Signature ;
 * - creation de session Checkout et portail client via fetch.
 */
export function verifyStripeSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string,
  options?: { toleranceS?: number; nowS?: number },
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim().split("="));
  const timestampStr = parts.find(([k]) => k === "t")?.[1];
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v).filter((v): v is string => !!v);

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || signatures.length === 0) return false;

  const nowS = options?.nowS ?? Math.floor(Date.now() / 1000);
  const toleranceS = options?.toleranceS ?? 300;
  if (Math.abs(nowS - timestamp) > toleranceS) return false;

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = createHmac("sha256", webhookSecret).update(signedPayload).digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");

  return signatures.some((sig) => {
    try {
      const candidate = Buffer.from(sig, "hex");
      return candidate.length === expectedBuf.length && timingSafeEqual(candidate, expectedBuf);
    } catch {
      return false;
    }
  });
}

export async function createStripeCheckout(input: {
  secretKey: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
}): Promise<{ url: string }> {
  const params = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": input.priceId,
    "line_items[0][quantity]": "1",
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  });
  if (input.customerEmail) params.set("customer_email", input.customerEmail);

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.secretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
    signal: AbortSignal.timeout(5000),
  });
  const data = (await res.json()) as { url?: string; error?: { message?: string } };
  if (!res.ok || !data.url) throw new Error(data.error?.message ?? `Erreur Stripe ${res.status}`);
  return { url: data.url };
}

export async function createStripePortal(input: {
  secretKey: string;
  customerId: string;
  returnUrl: string;
}): Promise<{ url: string }> {
  const params = new URLSearchParams({
    customer: input.customerId,
    return_url: input.returnUrl,
  });

  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.secretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
    signal: AbortSignal.timeout(5000),
  });
  const data = (await res.json()) as { url?: string; error?: { message?: string } };
  if (!res.ok || !data.url) throw new Error(data.error?.message ?? `Erreur Stripe ${res.status}`);
  return { url: data.url };
}
