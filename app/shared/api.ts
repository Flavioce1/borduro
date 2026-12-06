/**
 * What the main process (Node) exposes to the UI, through the preload script.
 * The UI has no direct access to Node: it is safer that way.
 */
import type { CoachRequest } from "../../src/coach/request";
import type { CriticalPowerModel } from "../../src/engine/criticalPower";
import type { PowerCurvePoint } from "../../src/engine/powerCurve";
import type { GameProgress } from "../../src/race/gameProgress";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { Sample } from "../../src/types";
import type { Settings, ThemeMode } from "./settings";

export interface BleDeviceChoice {
  id: string;
  name: string;
}

export interface GameProgressMessage {
  /** In-game distance covered, speeds, time of the latest reading. */
  progress: GameProgress | undefined;
  /** File modification time (ms). */
  fileMtimeMs: number;
  /** Seconds since the previous write of the file (undefined on the first read). */
  writeIntervalS: number | undefined;
  error?: string;
}

export type ProfileMessage =
  | {
      ok: true;
      curve: PowerCurvePoint[];
      model: CriticalPowerModel;
      safety: number;
      rides: number;
      importedRides: number;
      skipped: number;
      windowDays: number;
      usedAllHistory: boolean;
    }
  | { ok: false; error: string };

export interface PhraseMessage {
  text?: string;
  error?: string;
  ms: number;
}

export type WindowMode = "normal" | "race";

/** True for a FIT replay. Journals saved before the English UI used "rejeu <file>". */
export const isReplaySource = (source: string): boolean => /^(replay|rejeu)\b/.test(source);

/** Race journal: summary and questions, never a series of readings. */
export interface RaceJournal {
  date: string;
  /** "sensors" for a live race, "replay <file>" for a FIT replay. */
  source: string;
  raceDistanceM: number;
  summary: { durationS: number; avgPower: number | undefined; minBalancePercent: number; gapS: number };
  /** Phase 3 evaluation: did the coach make you blow up? */
  bonked?: boolean;
  /** Optional free-form note about the race. */
  note?: string;
  exchanges: {
    atS: number;
    question: string;
    quickText: string;
    text?: string;
    verdict?: string;
    refused?: boolean;
    ms?: number;
    transcribeMs?: number;
    useful?: boolean;
  }[];
}

export interface WhisperStatusMessage {
  ready: boolean;
  binaryPath?: string;
  modelPath?: string;
  message: string;
}

export interface TranscribeMessage {
  ok: boolean;
  text?: string;
  error?: string;
  ms: number;
}

export interface ZwiftRouteInfo {
  totalDistanceM: number;
  routeDistanceM: number;
  leadinM: number;
  ascentM: number;
  logMtimeMs: number;
}

export interface StravaStatusMessage {
  ok: boolean;
  athleteName?: string;
  rides: { date: string; name: string; distanceKm: number; avgPowerW?: number; avgHr?: number; durationMin: number }[];
  weekKm: number;
  weekHours: number;
  message: string;
}

export interface SetupStatus {
  activitiesDir: string;
  exists: boolean;
  /** Number of usable rides in the folder. */
  rides: number;
}

export interface CoachApi {
  /** Sensors found during a Bluetooth search. */
  onBleDevices(callback: (devices: BleDeviceChoice[]) => void): () => void;
  /** Picks a sensor from the list ("" cancels the search). */
  chooseBleDevice(id: string): void;
  /** Announces the sensor type being searched for (to reuse the sensor already chosen). */
  expectBle(kind: "power" | "hr"): void;
  /** Forgets the remembered sensor: the list is shown again on the next connection. */
  forgetBle(kind: "power" | "hr"): void;
  /** Question triggered by a global keyboard shortcut (during the race). */
  onShortcutAsk(callback: (question: string) => void): () => void;
  /** Microphone toggle (push-to-talk) triggered by a global keyboard shortcut. */
  onShortcutVoice(callback: () => void): () => void;
  /** Reports that one or more global shortcuts are already taken by another app. */
  onShortcutWarning(callback: (accelerators: string[]) => void): () => void;
  /** Progressive delivery (SSE streaming) of a coach reply. */
  onCoachDelta(callback: (delta: { requestId: string; text: string }) => void): () => void;
  /** Saves the race journal on this computer; returns the file path. */
  saveRace(journal: RaceJournal): Promise<string>;
  /** Reads back the races saved on this computer, newest first. */
  listRaces(): Promise<RaceJournal[]>;
  /** Deletes a saved race from the local journal. */
  deleteRace(date: string): Promise<boolean>;
  /** Exports the journal as Markdown to a file chosen by the user. */
  exportJournal(markdown: string): Promise<string | undefined>;
  /** Updates from the inProgressActivity.fit file written by Zwift. */
  onGameProgress(callback: (message: GameProgressMessage) => void): () => void;
  /** Nearby riders and live game telemetry (Phase 4, read-only, in memory). */
  onRivals(callback: (snapshot: RivalsSnapshot) => void): () => void;
  /** Last known state of the current Zwift ride (FIT file + route log + Sauce). */
  getLiveGame(): Promise<{ game?: GameProgressMessage; rivals?: RivalsSnapshot; route?: ZwiftRouteInfo }>;
  /** Zwift route detected automatically in Logs/Log.txt (total distance + elevation gain). */
  onZwiftRoute(callback: (route: ZwiftRouteInfo | undefined) => void): () => void;
  /** Reports that a new .fit ride was saved and the profile needs refreshing. */
  onProfileStale(callback: () => void): () => void;
  /** Keeps the window above the game. */
  setAlwaysOnTop(on: boolean): void;
  /** Small always-visible window during the race, large window otherwise. */
  setWindowMode(mode: WindowMode): void;
  /** Expands or collapses the Peloton & My data panel in the race window. */
  setRaceExpanded(expanded: boolean): void;
  /** Syncs the native theme of the Electron window (system, light, dark). */
  setNativeTheme(theme: ThemeMode): void;
  /** Profile computed from local FIT files. */
  getProfile(): Promise<ProfileMessage>;
  /** Rides available for replay. */
  listRides(): Promise<{ file: string; sizeKb: number }[]>;
  loadRide(file: string): Promise<Sample[]>;
  getSettings(): Promise<Settings>;
  /** Updates settings; returns the saved settings (validated values). */
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Opens the system folder picker; undefined if cancelled. */
  chooseFolder(): Promise<string | undefined>;
  /** Opens a multi-file .fit picker (Garmin, Strava export...) and imports the files into the local profile. */
  importFitFiles(): Promise<{ imported: number }>;
  setupStatus(): Promise<SetupStatus>;
  checkServer(): Promise<{ ok: boolean; message: string }>;
  checkSauce(): Promise<{ ok: boolean; count?: number; message: string }>;
  checkStrava(): Promise<StravaStatusMessage>;
  whisperStatus(): Promise<WhisperStatusMessage>;
  transcribeAudio(wav: Uint8Array): Promise<TranscribeMessage>;
  downloadWhisperModel(preset?: "tiny" | "base"): Promise<{ ok: boolean; modelPath?: string; error?: string }>;
  onWhisperDownloadProgress(callback: (percent: number) => void): () => void;
  /** Asks the server to phrase the facts (the server holds the model key). */
  phrase(request: CoachRequest, requestId?: string): Promise<PhraseMessage>;
  platform: string;
}

declare global {
  interface Window {
    coach: CoachApi;
  }
}
