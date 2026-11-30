import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import { Bench } from "./screens/Bench";

const root = document.getElementById("root");
if (!root) throw new Error("Element #root introuvable.");
createRoot(root).render(
  <StrictMode>
    <Bench />
  </StrictMode>,
);
