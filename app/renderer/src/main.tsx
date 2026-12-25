import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/interface.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

// The platform shapes the title bar (hidden on macOS, where the app bar takes its place).
document.documentElement.dataset.platform = window.coach.platform;
document.documentElement.lang = window.coach.language;

const root = document.getElementById("root");
if (!root) throw new Error("Element #root not found.");
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
