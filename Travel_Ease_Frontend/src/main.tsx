import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { queryClient } from "./lib/queryClient";
import { AuthProvider } from "./context/AuthContext";
import "./index.css";
import { APP_AUTH_DISABLED, IS_APP_BUILD } from "./config/build";
import { OfflineQueryProvider } from "./mobile/offline/provider";
import App from "./App";

const appTree = (
  <BrowserRouter>
    {/* Supabase must not overwrite the demo Traveler's local JWT. */}
    {APP_AUTH_DISABLED ? (
      <App />
    ) : (
      <AuthProvider>
        <App />
      </AuthProvider>
    )}
  </BrowserRouter>
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {IS_APP_BUILD ? (
      <OfflineQueryProvider client={queryClient}>
        {appTree}
      </OfflineQueryProvider>
    ) : (
      <QueryClientProvider client={queryClient}>
        {appTree}
        {/* React Query Devtools - only visible in development */}
        {import.meta.env.DEV && !APP_AUTH_DISABLED && (
          <ReactQueryDevtools initialIsOpen={false} />
        )}
      </QueryClientProvider>
    )}
  </StrictMode>
);
