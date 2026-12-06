import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type SubscriptionStatus = "active" | "past_due" | "canceled";

export interface SubscriberRecord {
  token: string;
  status: SubscriptionStatus;
  plan: "dev" | "pro";
  perHour: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  updatedAt: string;
}

/**
 * Registre des abonnes cote serveur.
 * Accepte a la fois des jetons statiques (COACH_TOKENS) et un fichier JSON persistant
 * alimente automatiquement par les webhooks Stripe.
 */
export class SubscriptionStore {
  private readonly staticTokens: ReadonlySet<string>;
  private readonly records = new Map<string, SubscriberRecord>();
  private readonly defaultPerHour: number;

  constructor(options: {
    staticTokens?: Iterable<string>;
    file?: string;
    defaultPerHour?: number;
  }) {
    this.staticTokens = new Set(options.staticTokens ?? []);
    this.defaultPerHour = options.defaultPerHour ?? 120;
    this.file = options.file;
    if (this.file) this.load();
  }

  private readonly file?: string;

  private load(): void {
    if (!this.file || !fs.existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (typeof item === "object" && item !== null && typeof (item as SubscriberRecord).token === "string") {
          const rec = item as SubscriberRecord;
          this.records.set(rec.token, rec);
        }
      }
    } catch {
      // Fichier absent ou corrompu : demarre avec les jetons statiques.
    }
  }

  private save(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...this.records.values()], null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  lookup(token: string): SubscriberRecord | undefined {
    if (!token) return undefined;
    const stored = this.records.get(token);
    if (stored) return stored;
    if (this.staticTokens.has(token)) {
      return {
        token,
        status: "active",
        plan: "dev",
        perHour: this.defaultPerHour,
        updatedAt: new Date().toISOString(),
      };
    }
    return undefined;
  }

  findByCustomer(stripeCustomerId: string): SubscriberRecord | undefined {
    for (const rec of this.records.values()) {
      if (rec.stripeCustomerId === stripeCustomerId) return rec;
    }
    return undefined;
  }

  upsertFromStripe(input: {
    stripeCustomerId: string;
    stripeSubscriptionId?: string;
    status: SubscriptionStatus;
    token?: string;
    perHour?: number;
  }): SubscriberRecord {
    const existing = this.findByCustomer(input.stripeCustomerId);
    const token = existing?.token ?? input.token ?? `cc_${randomBytes(18).toString("base64url")}`;
    const next: SubscriberRecord = {
      token,
      status: input.status,
      plan: "pro",
      perHour: input.perHour ?? existing?.perHour ?? this.defaultPerHour,
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId ?? existing?.stripeSubscriptionId,
      updatedAt: new Date().toISOString(),
    };
    this.records.set(token, next);
    this.save();
    return next;
  }

  updateCustomerStatus(stripeCustomerId: string, status: SubscriptionStatus): SubscriberRecord | undefined {
    const existing = this.findByCustomer(stripeCustomerId);
    if (!existing) return undefined;
    const updated: SubscriberRecord = { ...existing, status, updatedAt: new Date().toISOString() };
    this.records.set(updated.token, updated);
    this.save();
    return updated;
  }
}
