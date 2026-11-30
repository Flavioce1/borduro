import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { watchGameFile } from "./gameFile";

let pendingBleChoice: ((deviceId: string) => void) | undefined;

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 380,
    height: 720,
    minWidth: 320,
    minHeight: 420,
    backgroundColor: "#121211",
    title: "coach-course",
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });

  // Web Bluetooth : Chrome affiche normalement sa propre liste de capteurs. Electron n'en a pas,
  // donc on recoit la liste ici et on l'envoie a l'interface, qui l'affiche avec notre style.
  win.webContents.on("select-bluetooth-device", (event, devices, callback) => {
    event.preventDefault();
    pendingBleChoice = callback;
    win.webContents.send(
      "ble:devices",
      devices.map((d) => ({ id: d.deviceId, name: d.deviceName || "Capteur sans nom" })),
    );
  });

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(import.meta.dirname, "../renderer/index.html"));

  // Outil de developpement : COACH_SCREENSHOT=/chemin/image.png enregistre une capture puis quitte.
  const shot = process.env.COACH_SCREENSHOT;
  if (shot) {
    win.webContents.once("did-finish-load", () => {
      setTimeout(async () => {
        const image = await win.webContents.capturePage();
        await import("node:fs").then((fs) => fs.promises.writeFile(shot, image.toPNG()));
        app.quit();
      }, Number(process.env.COACH_SCREENSHOT_DELAY ?? 1500));
    });
  }

  // On attend que l'interface soit chargee pour qu'elle recoive la premiere lecture du fichier.
  win.webContents.once("did-finish-load", () => {
    const stopWatching = watchGameFile(app.getPath("documents"), (m) => {
      if (!win.isDestroyed()) win.webContents.send("game:progress", m);
    });
    win.on("closed", stopWatching);
  });
  return win;
}

ipcMain.on("ble:choose", (_event, id: string) => {
  pendingBleChoice?.(id);
  pendingBleChoice = undefined;
});

ipcMain.on("window:always-on-top", (event, on: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  // Niveau "floating" : au-dessus des fenetres normales, y compris le jeu en mode fenetre.
  win.setAlwaysOnTop(on, "floating");
  win.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: true });
});

void app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
