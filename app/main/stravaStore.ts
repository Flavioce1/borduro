import fs from "node:fs";
import type { StravaRide } from "../../src/strava/activities";
import type { StravaAccount } from "./stravaAuth";
import { BackgroundWriter, openSecrets, sealSecrets, type SecretCodec } from "./settingsStore";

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
  private readonly writer: BackgroundWriter;

  private constructor(
    file: string,
    private state: StravaState,
    private readonly secret: SecretCodec | undefined,
    /** Sealed values that could not be opened on load; written back until the user replaces them. */
    private readonly sealed: Record<string, string>,
    private sealedAccount: unknown,
  ) {
    this.writer = new BackgroundWriter(file, async () =>
      JSON.stringify({
        ...(await sealSecrets(this.state, SECRETS, this.secret, this.sealed)),
        ...(this.state.account
          ? { account: await sealSecrets(this.state.account, ACCOUNT_SECRETS, this.secret) }
          : this.sealedAccount !== undefined && { account: this.sealedAccount }),
      }),
    );
  }

  /** Reads the file once; the keychain is only reachable asynchronously. */
  static async load(file: string, secret?: SecretCodec): Promise<StravaStore> {
    const { state, reseal, sealed, sealedAccount } = await readState(file, secret);
    const store = new StravaStore(file, state, secret, sealed, sealedAccount);
    if (reseal) store.writer.schedule();
    return store;
  }

  get(): StravaState {
    return this.state;
  }

  /** True while a saved connection cannot be decrypted on this computer. */
  get unreadable(): boolean {
    return this.sealedAccount !== undefined;
  }

  /** Applies the change at once; the file is written in the background (see `flush`). */
  update(patch: Partial<StravaState>): StravaState {
    this.state = { ...this.state, ...patch };
    if (this.state.clientSecret) delete this.sealed.clientSecret;
    if ("account" in patch) this.sealedAccount = undefined;
    this.writer.schedule();
    return this.state;
  }

  get saving(): boolean {
    return this.writer.busy;
  }

  flush(): Promise<void> {
    return this.writer.flush();
  }
}

async function readState(
  file: string,
  secret?: SecretCodec,
): Promise<{ state: StravaState; reseal: boolean; sealed: Record<string, string>; sealedAccount: unknown }> {
  let raw: Record<string, unknown> = {};
  let reseal = false;
  let sealed: Record<string, string> = {};
  try {
    const parsed = JSON.parse(await fs.promises.readFile(file, "utf8")) as unknown;
    if (typeof parsed === "object" && parsed !== null) {
      const opened = await openSecrets(parsed, SECRETS, secret);
      raw = opened.value as Record<string, unknown>;
      reseal = opened.reseal;
      sealed = opened.sealed;
    }
  } catch {
    // First launch or damaged file: nothing connected.
  }
  const openedAccount = await openSecrets(raw.account, ACCOUNT_SECRETS, secret);
  const account = openedAccount.value as Partial<StravaAccount> | undefined;
  const validAccount =
    account &&
    typeof account.clientId === "string" &&
    typeof account.clientSecret === "string" && account.clientSecret &&
    typeof account.accessToken === "string" && account.accessToken &&
    typeof account.refreshToken === "string" && account.refreshToken &&
    typeof account.expiresAt === "number"
      ? (account as StravaAccount)
      : undefined;
  const sealedAccount =
    validAccount === undefined && Object.keys(openedAccount.sealed).length > 0 ? raw.account : undefined;
  return {
    reseal: reseal || (validAccount !== undefined && openedAccount.reseal),
    sealed,
    sealedAccount,
    state: {
      clientId: typeof raw.clientId === "string" ? raw.clientId : "",
      clientSecret: typeof raw.clientSecret === "string" ? raw.clientSecret : "",
      ...(validAccount && { account: validAccount }),
      ...(typeof raw.lastSyncMs === "number" && { lastSyncMs: raw.lastSyncMs }),
      rides: Array.isArray(raw.rides) ? (raw.rides as StravaRide[]).filter((r) => typeof r?.id === "string" && Array.isArray(r.curve)) : [],
    },
  };
}
