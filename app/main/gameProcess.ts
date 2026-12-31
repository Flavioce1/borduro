import { execFile } from "node:child_process";
import path from "node:path";

/**
 * Full path of a program that comes with Windows. By its name alone, Windows would first look in the folder the app was
 * started from (often Downloads for the portable version) and run whatever has that name there.
 */
export const windowsProgram = (...parts: string[]) => path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", ...parts);

/** Names or paths of the running programs, from the system's own command; undefined when it fails, which says nothing of what runs. */
export function listPrograms(platform: NodeJS.Platform = process.platform): Promise<string[] | undefined> {
  const [command, args] = platform === "win32" ? [windowsProgram("tasklist.exe"), ["/fo", "csv", "/nh"]] as const : ["/bin/ps", ["-axo", "comm="]] as const;
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000, windowsHide: true, maxBuffer: 4 << 20 }, (error, stdout) => {
      const programs = error ? [] : parsePrograms(stdout, platform);
      resolve(programs.length > 0 ? programs : undefined);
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
