/** What the page may hand over to be saved or copied: a PNG of a sensible size, and nothing else. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BYTES = 20 * 1024 * 1024;

export function pngBytes(value: unknown): Buffer {
  if (!(value instanceof Uint8Array) || value.byteLength > MAX_BYTES) throw new Error("Not an image");
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new Error("Not a PNG image");
  return bytes;
}

/** A file name without any folder in it, whatever the page sent. */
export function imageFileName(name: unknown): string {
  const safe = typeof name === "string" ? name.replace(/[^a-z0-9-]/gi, "").slice(0, 60) : "";
  return `${safe || "borduro"}.png`;
}
