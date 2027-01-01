/**
 * Addresses typed by the rider (coach server, model provider, local model, Sauce). They decide where a key or a token
 * is sent, so an address is completed or refused, never replaced by another host.
 */

/** This computer or the home network: names without a dot, names a home router gives, loopback and private addresses. */
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "[::1]" ||
    (!host.includes(".") && !host.includes(":")) ||
    /\.(?:local|lan|home|internal|localdomain|home\.arpa)$/.test(host) ||
    /^(?:127|10)\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
    // Shared address space (100.64.0.0/10): private networks such as Tailscale, never the internet.
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host) ||
    /^\[f[cd][0-9a-f]{2}:/.test(host)
  );
}

/** Whether an address leads to this computer or the home network, rather than to the internet. */
export function isLocalAddress(url: string): boolean {
  return URL.canParse(url) && isLocalHost(new URL(url).hostname);
}

export type Address = { url: string } | { problem: "missing" | "invalid" | "insecure" };

/**
 * The address as it will be used. A missing scheme is added: http on this computer or the home network, https
 * elsewhere. Plain http to the internet is refused: the key would travel in clear.
 */
export function readAddress(typed: string): Address {
  const text = typed.trim().replace(/\/+$/, "");
  if (!text) return { problem: "missing" };
  // A path is added after the address: a query or a fragment, as copied from a browser, would swallow it.
  if (/[\s?#]/.test(text)) return { problem: "invalid" };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let parsed: URL;
  try {
    parsed = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    return { problem: "invalid" };
  }
  const local = isLocalHost(parsed.hostname);
  if (!hasScheme) {
    // A lone word ("mistral") is more likely an unfinished address than a machine of the home network.
    if (local && !parsed.port && parsed.hostname !== "localhost" && !/[\d.:]/.test(parsed.hostname)) return { problem: "invalid" };
    return { url: `${local ? "http" : "https"}://${text}` };
  }
  if (parsed.protocol === "https:") return { url: text };
  if (parsed.protocol !== "http:") return { problem: "invalid" };
  return local ? { url: text } : { problem: "insecure" };
}

/** Whether two addresses lead to the same place (scheme, host and port); false when either cannot be used. */
export function sameOrigin(a: string, b: string): boolean {
  const [from, to] = [readAddress(a), readAddress(b)];
  return "url" in from && "url" in to && new URL(from.url).origin === new URL(to.url).origin;
}
