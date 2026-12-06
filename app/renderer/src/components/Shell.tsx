import { Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { t } from "../../../shared/i18n";
import type { ThemeMode } from "../../../shared/settings";

const pages = [
  ["before", () => t("Start")],
  ["profile", () => t("Profile")],
  ["journal", () => t("History")],
  ["settings", () => t("Settings")],
] as const;

export type Page = (typeof pages)[number][0];

export function BrandMark({ size = 24, dark = false }: { size?: number; dark?: boolean }) {
  if (dark) {
    return (
      <svg width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" className="shrink-0">
        <path d="M 110 770 L 470 770 L 545 645 L 185 645 Z" fill="#4E7A4A" fillOpacity="0.72" />
        <path d="M 210 570 L 650 570 L 725 445 L 285 445 Z" fill="#659860" />
        <path d="M 325 370 L 800 370 L 890 230 L 415 230 Z" fill="#D9A652" />
        <circle cx="835" cy="300" r="28" fill="#EEF1D6" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" className="shrink-0">
      <rect x="32" y="32" width="960" height="960" rx="224" fill="#0B2D1B" />
      <path d="M 206 720 L 496 720 L 556 624 L 266 624 Z" fill="#4E7A4A" fillOpacity="0.6" />
      <path d="M 284 560 L 640 560 L 700 464 L 344 464 Z" fill="#4E7A4A" />
      <path d="M 374 400 L 750 400 L 822 288 L 446 288 Z" fill="#D9A652" />
      <circle cx="776" cy="344" r="24" fill="#EEF1D6" />
    </svg>
  );
}

/** Faithful Zwift logo (orange #FC6719 squircle, transparent background, thick Z with rounded ends). */
export function ZwiftMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="inline-block shrink-0 align-[-2px]">
      <rect x="2" y="2" width="96" height="96" rx="24" fill="#FC6719" />
      <path
        fill="#FFFFFF"
        d="M 29 22 H 83 L 57 59 H 68 A 10.5 10.5 0 0 1 68 80 H 29 A 10.5 10.5 0 0 1 20 64 L 36 43 H 29 A 10.5 10.5 0 0 1 29 22 Z"
      />
    </svg>
  );
}

export function StravaMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="inline-block shrink-0 align-[-2px]">
      <rect width="24" height="24" rx="5" fill="#FC4C02" />
      <path d="M10.7 5.2 6.4 13.7h2.6l1.7-3.4 1.7 3.4h2.6L10.7 5.2zm3.4 8.5-1.4 2.8-1.4-2.8H9.2l3.5 6.3 3.5-6.3h-2.1z" fill="#FFFFFF" />
    </svg>
  );
}

const nextTheme: Record<ThemeMode, ThemeMode> = { system: "light", light: "dark", dark: "system" };
const themeLabel = (theme: ThemeMode): string => ({
  system: t("Theme: system (click for light)"),
  light: t("Theme: light (click for dark)"),
  dark: t("Theme: dark (click to follow the system)"),
})[theme];

export function Shell({
  page,
  onNavigate,
  theme,
  resolvedDark = false,
  onThemeChange,
  children,
}: {
  page?: Page;
  onNavigate?: (page: Page) => void;
  theme?: ThemeMode;
  resolvedDark?: boolean;
  onThemeChange?: (next: ThemeMode) => void;
  children: ReactNode;
}) {
  return (
    <div className="min-h-full bg-background text-foreground">
      <header>
        <div className="app-bar-inner">
          <span className="wordmark flex items-center gap-2">
            <BrandMark dark={resolvedDark} />
            Borduro
          </span>
          <div className="flex items-stretch gap-1">
            {onNavigate && (
              <nav className="app-nav" aria-label={t("Main navigation")}>
                {pages.map(([id, label]) => (
                  <Button
                    key={id}
                    type="button"
                    variant="ghost"
                    aria-current={page === id ? "page" : undefined}
                    onClick={() => onNavigate(id)}
                    className="h-full min-h-11 min-w-0 rounded-none border-x-0 border-t-0 border-b-2 border-transparent aria-[current=page]:border-primary aria-[current=page]:font-semibold max-[520px]:px-1"
                  >
                    {label()}
                  </Button>
                ))}
              </nav>
            )}
            {theme && onThemeChange && (
              <div className="flex items-center pl-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onThemeChange(nextTheme[theme])}
                  aria-label={themeLabel(theme)}
                  title={themeLabel(theme)}
                >
                  {theme === "system" ? <Monitor className="size-4" aria-hidden />
                    : theme === "dark" ? <Moon className="size-4" aria-hidden />
                    : <Sun className="size-4" aria-hidden />}
                </Button>
              </div>
            )}
          </div>
        </div>
        <Separator />
      </header>
      <main className="workspace">{children}</main>
    </div>
  );
}

export function PageHeading({ title, children, actions }: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {children && <div className="mt-1 text-muted-foreground">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Metric({ label, value, unit, children }: {
  label: string;
  value: string;
  unit?: string;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="text-sm leading-tight text-muted-foreground">{label}</p>
      <p className="metric-value">
        {value}{unit && <span className="ml-1 align-baseline font-sans text-sm font-medium text-muted-foreground">{unit}</span>}
      </p>
      {children}
    </div>
  );
}
