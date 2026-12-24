import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import { client, prefetch } from "./lib/api.ts";
import { Toasts } from "./lib/ui.tsx";
import "./styles.css";

// Ask for the first page's data straight away, all at once, instead of waiting for the page to draw.
prefetch("/me"); if (location.pathname !== "/checkin") prefetch("/notifications"); if (location.pathname === "/") prefetch("/dashboard");

createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={client}><BrowserRouter><App /></BrowserRouter><Toasts /></QueryClientProvider></StrictMode>);
