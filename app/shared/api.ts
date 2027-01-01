/**
 * What the main process (Node) exposes to the UI, through the preload script.
 * The UI has no direct access to Node: it is safer that way.
 */
import type { GameApp } from "../../src/game/running";
import type { AlertMonitorSnapshot } from "../../src/coach/alerts";
import type { CoachRequest } from "../../src/coach/request";
import type { RiderFacts } from "../../src/coach/rider";
import type { RiderProgress } from "../../src/history/progress";
import type { RideStats } from "../../src/history/rideStats";
import type { CriticalPowerModel } from "../../src/engine/criticalPower";
import type { PowerCurvePoint } from "../../src/engine/powerCurve";
import type { SessionSnapshot } from "../../src/live/session";
import type { RaceTrace } from "../../src/live/trace";
import type { RiddenRoad } from "../../src/race/ridden";
import type { CourseProfile, RouteKey } from "../../src/race/course";
import type { GameProgress } from "../../src/race/gameProgress";
import type { TimedPower } from "../../src/race/resume";
import type { FinishEstimate, FinishLineSnapshot } from "../../src/race/routeFinish";
import type { RoadModel } from "../../src/race/timeToFinish";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { SensorLogEvent } from "../../src/sensors/sensorLog";
import type { AthleteProfile, Sample } from "../../src/types";
import type { DebriefMessage, DebriefSummary } from "./debrief";
import type { Language } from "./i18n";
import type { NeuralSynthesisRequest, NeuralSynthesisResult, VoiceStatus } from "./neuralVoice";
import type { Settings, ThemeMode } from "./settings";
import type { ShortcutFailure, ShortcutProblem } from "./shortcuts";

/** A ride just imported, as read from its FIT file: the file stays the only source of truth. */
export interface ImportedRide {
  /** SHA-256 of the file, which also names it among the imported rides. */
  hash: string;
  startMs: number;
  /** From the first record to the last, pauses included. */
  elapsedS: number;
  /** Pauses left out, as the device counted it. Absent when the file does not say. */
  timerS?: number;
  hasPower: boolean;
  /** `crc`: the checksum of the file is wrong or missing, so a part of it may be damaged. */
  warnings: "crc"[];
  /** Undefined without power. */
  summary: RideStats | undefined;
}

export interface ImportRefusal {
  /** Name of the file chosen, without its folder. */
  file: string;
  /** `unreadable` also stands for a file that could not be opened or copied. */
  reason: "extension" | "too-heavy" | "unreadable" | "no-records";
}

/** One answer per file chosen, each list in the order chosen; all are empty when the rider cancels. */
export interface FitImportResult {
  imported: ImportedRide[];
  /** Name of each file whose content is already stored, without its folder. Nothing went wrong with these. */
  alreadyImported: string[];
  refused: ImportRefusal[];
}

export interface BleDeviceChoice {
  id: string;
  name: string;
}

/** The game running on this computer, absent when none is. */
export interface GameStatus {
  game?: GameApp;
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
      /** Which of the two powers behind the model were typed by the rider, above anything ridden: never in `curve`. */
      typed?: Partial<AthleteProfile> & { typedAtMs: number };
      safety: number;
      rides: number;
      importedRides: number;
      /** Rides read from Strava that are not already among the local FIT files. */
      stravaRides: number;
      skipped: number;
      windowDays: number;
      usedAllHistory: boolean;
      /** What the coach knows about the rider, computed from the whole history (weight is added at question time). */
      rider: RiderFacts;
      /** The last weeks of training, for the profile screen only: never sent to the coach. */
      progress: RiderProgress;
    }
  | { ok: false; error: string };

export interface PhraseMessage {
  text?: string;
  error?: string;
  ms: number;
}

export type WindowMode = "normal" | "race";

/**
 * True for a race played back from a FIT file rather than ridden live (the former replay mode,
 * now the hidden demo). Journals saved before the English UI used "rejeu <file>".
 * The history leaves them out: it only keeps races ridden with Borduro.
 */
export const isReplaySource = (source: string): boolean => /^(replay|rejeu)\b/.test(source);

export interface DemoRide {
  file: string;
  samples: Sample[];
  /** Playback speed (COACH_DEMO_SPEED, 10 by default). */
  speed: number;
}

/** A race has a finish line; a ride (training, group ride) has none. */
export type RideMode = "race" | "ride";

/** Race journal: summary, questions, and the curves of the race in coarse steps. Kept on this computer, never sent. */
export interface RaceJournal {
  date: string;
  /** "sensors" for a live race; "replay <file>" in journals saved by the former replay mode. */
  source: string;
  /** No game was seen during the race. Absent from older journals: they read as Zwift. */
  sensorsOnly?: boolean;
  /** Absent from journals saved before rides were coached: those are races. */
  mode?: RideMode;
  /** Target distance of a race; 0 for a ride. */
  raceDistanceM: number;
  summary: { durationS: number; avgPower: number | undefined; minBalancePercent: number; gapS: number };
  /** Phase 3 evaluation: did the coach make you blow up? */
  bonked?: boolean;
  /** Optional free-form note about the race. */
  note?: string;
  /**
   * The app closed during the race and it was not resumed: saved from the last state written while it went on.
   * Its summary stops there, and it is left out of the race history the coach reads.
   */
  interrupted?: boolean;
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
  /** What the coach said without being asked (absent from journals saved before alerts, and when none was said). */
  alerts?: JournalAlert[];
  /** Power, heart rate and reserve over the race (absent from journals saved before the review drew them). */
  trace?: RaceTrace;
  /** Distance, route and relief ridden (absent when unknown, and from journals saved before the image to share). */
  road?: RiddenRoad;
}

/** How a race in progress was started, as saved: the demo also keeps the recorded ride it plays back. */
export type SavedRaceSource = { kind: "sensors"; fromRideStart?: boolean } | { kind: "demo"; file: string; speed: number };

/** What the race engine needs to carry on a race after a restart (see app/renderer/src/race/engine.ts). */
export interface RaceResumeState {
  startedAtMs: number;
  mode: RideMode;
  raceDistanceM: number;
  source: SavedRaceSource;
  /** The profile the race was coached with: the reserve is in its joules. */
  model: CriticalPowerModel;
  session: SessionSnapshot;
  /** Live race: wall-clock time of the session's last power sample, where the gap to fill begins. */
  balanceAtMs?: number;
  /** Demo: file time of the last sample played, and the file distance at the start. */
  demoT?: number;
  demoFirstDistanceM?: number;
  /** The game ride the race is on (first record of its file), when known. */
  rideStartMs?: number;
  /** Game distance at the start of the race, in the ride file's metres. */
  startDistanceM?: number;
  /** Remaining distance typed by the rider while the game's distance was unknown. */
  manualRemainingM?: number;
  /** Where the game puts the finish, as learned from its log. */
  finishLine?: FinishLineSnapshot;
  /** Metres added to the race distance by the learned finish when saved. */
  correctionM: number;
  /** The rider corrected the distance to go: Sauce's figure no longer replaces it. */
  corrected?: boolean;
  /** Shown when the race was saved: distance to go (race), distance ridden (ride). */
  remainingM?: number;
  doneM?: number;
  alerts?: AlertMonitorSnapshot;
  notes: string[];
}

/** The race in progress, saved while it goes on and removed at the finish. */
export interface RaceInProgress {
  /** An autosave of another format is never resumed, only saved as interrupted when its journal reads. */
  version: 1;
  savedAtMs: number;
  /** The journal as it stands: summary, questions and alerts with their ratings. */
  journal: RaceJournal;
  resume: RaceResumeState;
}

/** Found at launch: a race that can be resumed, or one too old that was saved to the journal, as interrupted unless its finish was crossed. */
export type PendingRace =
  | {
      kind: "resumable";
      journal: RaceJournal;
      mode: RideMode;
      reason: "recent" | "game-file-growing";
      savedAtMs: number;
      /** Race: distance to go now (from the game's file when it kept recording the ride). */
      remainingM?: number;
      /** Ride: distance ridden. */
      doneM?: number;
    }
  | { kind: "interrupted"; journal: RaceJournal };

/** Why the power recorded while the app was closed is not available. */
export type GapUnavailable = "no-game-file" | "unreadable" | "demo";

export interface ResumeMessage {
  state: RaceInProgress;
  /** Power the game recorded after the reserve was saved, or why there is none. */
  gap: { samples: TimedPower[] } | { unavailable: GapUnavailable };
}

/** An alert in the race journal: when, which rule, what was said, and the rider's rating. */
export interface JournalAlert {
  atS: number;
  rule: string;
  text: string;
  useful?: boolean;
}

/** Voice questions: what is happening, and the one button that fixes it (see app/main/whisper.ts). */
export interface WhisperStatusMessage {
  ready: boolean;
  state: "ready" | "downloading" | "needs-model" | "download-failed" | "engine-missing" | "engine-failed" | "unsupported";
  message: string;
  /** Download progress, 0 to 100, while the speech model downloads. */
  percent?: number;
  action?: "download" | "retry" | "upgrade";
  /** Size of the speech model in megabytes, while `action` is "download": shown before the rider accepts it. */
  downloadMB?: number;
  binaryPath?: string;
  modelPath?: string;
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
  name?: string;
  /** A ride is open in the game, even before the first pedal stroke. */
  riding: boolean;
  /** That ride has not moved yet. */
  atStart: boolean;
  logMtimeMs: number;
}

/** The route ridden (or about to be) and what is known of its profile. */
export interface CourseMessage {
  /** Start of the ride the profile was built with (first record of its file); absent before the ride. */
  rideStartMs?: number;
  route: RouteKey;
  /** Absent when no earlier ride on this route is known. */
  profile?: CourseProfile;
  /** Where the game ends the first lap (ride metres) and how that is known; absent in messages from older builds. */
  finish?: FinishEstimate;
  /** Road model for times on the course, once the ride has a few minutes and the weight is set. */
  road?: RoadModel;
  /** Seconds of the ride the speed ratio was fitted on. */
  calibratedS?: number;
}

/** Recent ride shown on the profile screen. */
export interface RecentRide {
  date: string;
  name: string;
  distanceKm: number;
  avgPowerW?: number;
  avgHr?: number;
  durationMin: number;
}

export interface StravaStatusMessage {
  /** Signed in to Strava with tokens that can be refreshed. */
  connected: boolean;
  /** Client ID of the rider's own Strava API application (kept after a disconnect). */
  clientId: string;
  /** A client secret is saved (the secret itself never leaves the main process). */
  hasClientSecret: boolean;
  /** A connection is saved but cannot be decrypted on this computer: the rider has to connect again. */
  unreadable?: true;
  athleteName?: string;
  /** Weight from the Strava profile, offered for W/kg. */
  weightKg?: number;
  /** Last completed update. */
  lastSyncMs?: number;
  /** Rides read from Strava, those with a power curve, and those still waiting for it. */
  rides: number;
  ridesWithPower: number;
  pending: number;
  recent: RecentRide[];
  weekKm: number;
  weekHours: number;
}

export interface StravaSyncMessage {
  ok: boolean;
  rides: number;
  added: number;
  pending: number;
  rateLimited: boolean;
  message: string;
}

export interface SetupStatus {
  activitiesDir: string;
  exists: boolean;
  /** The folder is there, but the system does not let Borduro read it. */
  refused: boolean;
  /** Number of usable rides, in the folder and among the imported files. */
  rides: number;
}

/** A backup saved, or why it was not. */
export type BackupMessage = { ok: true; file: string; races: number; rides: number } | { ok: false; message: string };

/** A backup restored: what it added, and the races and rides that were already there. */
export type RestoreMessage =
  | { ok: true; settings: Settings; races: number; rides: number; known: number }
  | { ok: false; message: string };

export interface CoachApi {
  /** Sensors found during a Bluetooth search. */
  onBleDevices(callback: (devices: BleDeviceChoice[]) => void): () => void;
  /** Picks a sensor from the list ("" cancels the search). */
  chooseBleDevice(id: string): void;
  /** Announces the sensor type being searched for (to reuse the sensor already chosen). */
  expectBle(kind: "power" | "hr"): void;
  /** Forgets the remembered sensor: the list is shown again on the next connection. */
  forgetBle(kind: "power" | "hr"): void;
  /** Appends an event to the sensor log file (userData/logs); fire and forget. */
  logSensorEvent(event: SensorLogEvent): void;
  /** Reveals the newest sensor log file (or its folder) in the system file manager. */
  showSensorLog(): Promise<void>;
  /** Question triggered by a global keyboard shortcut (during the race). */
  onShortcutAsk(callback: (question: string) => void): () => void;
  /** Microphone toggle (push-to-talk) triggered by a global keyboard shortcut. */
  onShortcutVoice(callback: () => void): () => void;
  /** Reports the global shortcuts that could not be held when the race window opened, and why. */
  onShortcutWarning(callback: (failures: ShortcutFailure[]) => void): () => void;
  /** Checks that a key chosen for the handlebar remote can be held as a global shortcut. */
  checkShortcut(accelerator: string): Promise<{ ok: boolean; problem?: ShortcutProblem }>;
  /** macOS: asks the system to trust Borduro for Accessibility, which media keys need; true once trusted. */
  allowMediaKeys(): Promise<boolean>;
  /** Progressive delivery (SSE streaming) of a coach reply. */
  onCoachDelta(callback: (delta: { requestId: string; text: string }) => void): () => void;
  /** Saves the race journal on this computer; returns the file path. */
  saveRace(journal: RaceJournal): Promise<string>;
  /** Reads back the races saved on this computer, newest first. */
  listRaces(): Promise<RaceJournal[]>;
  /** Deletes a saved race from the local journal. */
  deleteRace(date: string): Promise<boolean>;
  /** Saves the race in progress (atomic, the latest state wins); a race already finished is ignored. */
  autosaveRace(state: RaceInProgress): Promise<void>;
  /** Removes the race in progress once its journal is saved (Finish). */
  clearRaceInProgress(date: string): Promise<void>;
  /**
   * The race in progress left by the last session: resumable, or saved as interrupted when too old
   * (see src/race/resume.ts); undefined when there is none.
   */
  pendingRace(): Promise<PendingRace | undefined>;
  /** Reads the race in progress to resume it, with the power the game recorded since its last save. */
  resumeRace(): Promise<ResumeMessage | undefined>;
  /** Ends the race in progress without resuming it: saved to the journal as finished, or discarded. */
  endPendingRace(action: "save" | "discard"): Promise<RaceJournal | undefined>;
  /** Exports the journal as Markdown to a file chosen by the user. */
  exportJournal(markdown: string): Promise<string | undefined>;
  /** Saves the image of a race (PNG) where the rider chooses; undefined when they cancel. */
  saveImage(png: Uint8Array, name: string): Promise<string | undefined>;
  /** Puts the image of a race (PNG) on the clipboard. */
  copyImage(png: Uint8Array): Promise<void>;
  /** Saves the races, the imported rides and the settings to a file the rider chooses; undefined if cancelled. */
  backupData(): Promise<BackupMessage | undefined>;
  /** Adds what a backup chosen by the rider holds and this computer lacks, and takes its settings. */
  restoreData(): Promise<RestoreMessage | undefined>;
  /** Erases everything Borduro keeps about the rider, disconnects Strava, then restarts the app. */
  eraseData(): Promise<void>;
  /** Updates from the inProgressActivity.fit file written by Zwift. */
  onGameProgress(callback: (message: GameProgressMessage) => void): () => void;
  /** The running game, among the programs of this computer. */
  gameStatus(): Promise<GameStatus>;
  onGameStatus(callback: (status: GameStatus) => void): () => void;
  /** Opens the folder of the license texts. */
  showLicenses(): Promise<void>;
  /** Nearby riders and live game telemetry (Phase 4, read-only, in memory). */
  onRivals(callback: (snapshot: RivalsSnapshot) => void): () => void;
  /** Last known state of the current Zwift ride (FIT file + route log + Sauce). */
  getLiveGame(): Promise<{ game?: GameProgressMessage; rivals?: RivalsSnapshot; route?: ZwiftRouteInfo; course?: CourseMessage }>;
  /** Profile of the route ridden, from the rider's earlier rides on it (undefined when the route is unknown). */
  onCourse(callback: (course: CourseMessage | undefined) => void): () => void;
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
  /**
   * Recorded ride used by the automated UI test and the README screenshots (COACH_DEMO_RIDE);
   * null in normal use, where the interface offers no playback.
   */
  demoRide(): Promise<DemoRide | null>;
  getSettings(): Promise<Settings>;
  /** Updates settings; returns the saved settings (validated values). */
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Opens the system folder picker; undefined if cancelled. */
  chooseFolder(): Promise<string | undefined>;
  /** Opens a multi-file .fit picker (Garmin, Strava export...) and imports the files into the local profile. */
  importFitFiles(): Promise<FitImportResult>;
  setupStatus(): Promise<SetupStatus>;
  /**
   * Checks whoever phrases the answers (see Settings.aiMode): the Borduro server, or the rider's own model,
   * which answers a sample question; `models` lists the models the provider offers, when it says.
   */
  checkCoach(): Promise<{ ok: boolean; message: string; models?: string[] }>;
  /** Models offered by the rider's own provider or local server (empty with the Borduro server, or without an AI). */
  listAiModels(): Promise<string[]>;
  checkSauce(): Promise<{ ok: boolean; count?: number; message: string }>;
  stravaStatus(): Promise<StravaStatusMessage>;
  /** Opens Strava in the browser to grant access; an empty secret reuses the saved one. */
  connectStrava(clientId: string, clientSecret: string): Promise<StravaStatusMessage>;
  /** Reads new rides and their power from Strava, then the profile is recomputed. */
  syncStrava(): Promise<StravaSyncMessage>;
  onStravaSyncProgress(callback: (progress: { done: number; total: number }) => void): () => void;
  /** Revokes access on Strava and deletes the Strava data kept on this computer. */
  /** `revoked` is false when Strava could not be told: the access stays listed there until the rider removes it. */
  disconnectStrava(): Promise<StravaStatusMessage & { revoked: boolean }>;
  /** `recheck` starts the speech engine again to check it, after a failure. */
  whisperStatus(options?: { recheck?: boolean }): Promise<WhisperStatusMessage>;
  transcribeAudio(wav: Uint8Array): Promise<TranscribeMessage>;
  /** Downloads the speech model (or joins the download running); resolves with the status once it ends. */
  downloadWhisperModel(): Promise<WhisperStatusMessage>;
  /** Every change of the voice status, in every window (download progress included). */
  onWhisperStatus(callback: (status: WhisperStatusMessage) => void): () => void;
  /** Download and engine state of the neural voice (see app/shared/neuralVoice.ts). */
  neuralVoiceStatus(): Promise<VoiceStatus>;
  /** Every change of the neural voice status, download progress included. */
  onNeuralVoiceStatus(callback: (status: VoiceStatus) => void): () => void;
  /** Downloads the neural voice model (resumed, retried and checked); resolves with the final status. */
  downloadNeuralVoice(voice?: string): Promise<VoiceStatus>;
  /** Lets the neural voice start again after it failed. */
  resetNeuralVoice(voice?: string): Promise<VoiceStatus>;
  /** Starts the neural voice ahead of the first sentence. */
  prepareNeuralVoice(voice?: string): void;
  /** Synthesizes one sentence with the neural voice, on this computer. */
  streamNeural(request: NeuralSynthesisRequest, chunk: (samples: Float32Array) => void, end: (error?: string) => void): () => void;
  synthesizeNeural(request: NeuralSynthesisRequest, registerCancel?: (cancel: () => void) => void): Promise<NeuralSynthesisResult>;
  /** Has the facts phrased: by the Borduro server (which holds its model key) or by the rider's own model. */
  phrase(request: CoachRequest, requestId?: string): Promise<PhraseMessage>;
  /** Has the rider's own model comment on a finished race, from its summary only (see app/shared/debrief.ts). */
  debrief(summary: DebriefSummary): Promise<DebriefMessage>;
  platform: string;
  /** The language when the page opened: its first words come before the settings (they follow `getSettings` afterwards). */
  language: Language;
}

declare global {
  interface Window {
    coach: CoachApi;
  }
}
