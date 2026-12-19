import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import { client } from "./lib/api.ts";
import { Toasts } from "./lib/ui.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={client}><BrowserRouter><App /></BrowserRouter><Toasts /></QueryClientProvider></StrictMode>);
