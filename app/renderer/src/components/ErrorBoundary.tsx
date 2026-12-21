import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t } from "../../../shared/i18n";

/**
 * Keeps a way out when a screen cannot be drawn: without it, React removes the whole interface and the window stays
 * empty. A race in progress is saved as it goes (see src/race/resume.ts), so reloading offers to resume it.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("The interface could not be drawn:", error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="grid min-h-full content-center justify-items-center gap-3 bg-background p-6 text-center text-foreground" role="alert">
        <h1 className="text-lg font-[660]">{t("Something went wrong on this screen.")}</h1>
        <p className="max-w-[46ch] text-sm text-muted-foreground">{t("Reload Borduro: a race in progress is saved and can be resumed.")}</p>
        <Button type="button" onClick={() => location.reload()}>{t("Reload")}</Button>
      </main>
    );
  }
}
