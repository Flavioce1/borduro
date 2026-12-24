import { execFile } from "node:child_process";

/** Names or paths of the running programs, from the system's own command; empty when it fails. */
export function listPrograms(platform: NodeJS.Platform = process.platform): Promise<string[]> {
  const [command, args] = platform === "win32" ? ["tasklist", ["/fo", "csv", "/nh"]] as const : ["ps", ["-axo", "comm="]] as const;
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000, windowsHide: true, maxBuffer: 4 << 20 }, (error, stdout) => {
      if (error) return resolve([]);
      resolve(parsePrograms(stdout, platform));
    });
  });
}

/** One program a line; on Windows, the first column of a CSV line ("ZwiftApp.exe","1234",…). */
export function parsePrograms(output: string, platform: NodeJS.Platform): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => (platform === "win32" ? (/^"([^"]*)"/.exec(line)?.[1] ?? "") : line.trim()))
    .filter(Boolean);
}
