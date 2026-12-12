import { invoke, isTauri } from "@tauri-apps/api/core";
import { z } from "zod";
import { API_BASE_URL } from "../../config/api";

const availabilityResult = z.object({
  available: z.boolean(),
  reason: z.string().nullish(),
});
export async function availability() {
  if (!isTauri()) return { available: false, reason: "unsupported" };
  // Passing the session lets the plugin preload the model and Business directory.
  return availabilityResult.parse(
    await invoke("plugin:ai-assistant|availability", {
      apiBase: API_BASE_URL,
      token: localStorage.getItem("token"),
    }),
  );
}

const id = z.number().int().positive().safe();
const reply = z.object({
  text: z.string(),
  businessIds: z.array(id),
  planId: id.optional(),
});
export interface HistoryTurn {
  prompt: string;
  text: string;
  businesses: { id: number; name: string }[];
  planId?: number;
}
export async function ask(prompt: string, history: HistoryTurn[]) {
  const token = localStorage.getItem("token");
  if (!token) throw { code: "unauthorized" };
  return reply.parse(
    await invoke("plugin:ai-assistant|ask", {
      prompt,
      history,
      apiBase: API_BASE_URL,
      token,
    }),
  );
}
