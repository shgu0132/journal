import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { installArgon2Worker } from "./crypto/argon2-worker.ts";
import "./styles.css";

installArgon2Worker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
