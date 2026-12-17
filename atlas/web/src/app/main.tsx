// Client entry. Mounts the app shell (map when geometry is present, list at T2). Styling: styles/app.css (layers, Tailwind, xyflow, theme) then v0.css (list placeholder).

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "../styles/app.css";
import "./v0.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
