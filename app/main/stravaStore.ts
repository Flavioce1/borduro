import fs from "node:fs";
import path from "node:path";
import type { StravaRide } from "../../src/strava/activities";
import type { StravaAccount } from "./stravaAuth";
import { openSecrets, sealSecrets, type SecretCodec } from "./settingsStore";

/** What is kept between launches: the API application, the tokens and the rides already read. */
export interface StravaState {
  /** Client ID of the rider's Strava API application, kept after a disconnect to reconnect in one click. */
  clientId: string;
  clientSecret: string;
  account?: StravaAccount;
  lastSyncMs?: number;
  /** Newest first. */
  rides: StravaRide[];
}

const SECRETS = ["clientSecret"] as const;
const ACCOUNT_SECRETS = ["clientSecret", "accessToken", "refreshToken"] as const;

/**
 * Strava data in its own file (mode 600), secrets encrypted with the system keychain like the coach token.
 * Only summaries and power curves are stored, never the raw streams.
 */
export class StravaStore {
  private state: StravaState;

  constructor(
    private readonly file: string,
    private readonly secret?: SecretCodec,
  ) {
    this.state = this.read();
  }

  get(): StravaState {
    return this.state;
  }

  update(patch: Partial<StravaState>): StravaState {
    this.state = { ...this.state, ...patch };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const sealed = {
      ...sealSecrets(this.state, SECRETS, this.secret),
      ...(this.state.account && { account: sealSecrets(this.state.account, ACCOUNT_SECRETS, this.secret) }),
    };
    fs.writeFileSync(this.file, JSON.stringify(sealed), { mode: 0o600 });
    return this.state;
  }

  private read(): StravaState {
    let raw: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as unknown;
      if (typeof parsed === "object" && parsed !== null) raw = openSecrets(parsed, SECRETS, this.secret) as Record<string, unknown>;
    } catch {
      // First launch or damaged file: nothing connected.
    }
    const account = openSecrets(raw.account, ACCOUNT_SECRETS, this.secret) as Partial<StravaAccount> | undefined;
    const validAccount =
      account &&
      typeof account.clientId === "string" &&
      typeof account.clientSecret === "string" && account.clientSecret &&
      typeof account.accessToken === "string" && account.accessToken &&
      typeof account.refreshToken === "string" && account.refreshToken &&
      typeof account.expiresAt === "number"
        ? (account as StravaAccount)
        : undefined;
    return {
      clientId: typeof raw.clientId === "string" ? raw.clientId : "",
      clientSecret: typeof raw.clientSecret === "string" ? raw.clientSecret : "",
      ...(validAccount && { account: validAccount }),
      ...(typeof raw.lastSyncMs === "number" && { lastSyncMs: raw.lastSyncMs }),
      rides: Array.isArray(raw.rides) ? (raw.rides as StravaRide[]).filter((r) => typeof r?.id === "string" && Array.isArray(r.curve)) : [],
    };
  }
}
