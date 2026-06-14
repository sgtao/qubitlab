import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";
import QuantumEmulator from "./QuantumEmulator.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <QuantumEmulator />
  </StrictMode>
);
