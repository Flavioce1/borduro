import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { removeScreenReaderFolder } from "../app/main/screenReaderFolder";

let userData: string;
beforeEach(async () => {
  userData = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-screen-reader-"));
  await fs.writeFile(path.join(userData, "settings.json"), "{}");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(userData, { recursive: true, force: true });
});

it("removes the folder and nothing else, and can run again", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await fs.mkdir(path.join(userData, "screen-reader"));
  await fs.writeFile(path.join(userData, "screen-reader", "model.onnx"), "model");
  await removeScreenReaderFolder(userData);
  expect(await fs.readdir(userData)).toEqual(["settings.json"]);
  await removeScreenReaderFolder(userData);
  expect(await fs.readdir(userData)).toEqual(["settings.json"]);
  expect(logged).not.toHaveBeenCalled();
});

it("does nothing when the folder is missing", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(removeScreenReaderFolder(userData)).resolves.toBeUndefined();
  expect(logged).not.toHaveBeenCalled();
});

it("logs a folder that cannot be removed, without failing", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("EBUSY");
  vi.spyOn(fs, "rm").mockRejectedValueOnce(error);
  await expect(removeScreenReaderFolder(userData)).resolves.toBeUndefined();
  expect(logged).toHaveBeenCalledWith(expect.any(String), error);
});
