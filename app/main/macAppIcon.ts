import { execFile } from "node:child_process";

/**
 * Draws the icon the Finder shows for a file, 64 pixels wide, and prints it as a base64 PNG. Electron's own
 * `getFileIcon` goes by the extension on macOS: it gives every app the same blank icon.
 */
const SCRIPT = `
ObjC.import("AppKit");
function run(argv) {
  const size = 64;
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile($(argv[0]));
  const bitmap = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, size, size, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(bitmap));
  icon.drawInRect($.NSMakeRect(0, 0, size, size));
  $.NSGraphicsContext.restoreGraphicsState;
  return bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary).base64EncodedStringWithOptions(0).js;
}`;

/** The icon of an app on macOS, as a PNG; undefined when the system does not give it. */
export function macAppIcon(app: string): Promise<Buffer | undefined> {
  return new Promise((resolve) => {
    execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, app], { timeout: 10_000, maxBuffer: 4 << 20 }, (error, stdout) => {
      const png = Buffer.from(error ? "" : stdout.trim(), "base64");
      resolve(png.subarray(1, 4).toString("latin1") === "PNG" ? png : undefined);
    });
  });
}
