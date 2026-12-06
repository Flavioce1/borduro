import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/interface.css";
import { App } from "./App";

// The platform shapes the title bar (hidden on macOS, where the app bar takes its place).
document.documentElement.dataset.platform = window.coach.platform;

const root = document.getElementById("root");
if (!root) throw new Error("Element #root not found.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
