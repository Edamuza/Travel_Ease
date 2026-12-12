import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { businessApi } from "../../services/api";
import type { Business } from "../domain";
import { ask, availability, type HistoryTurn } from "./client";

interface Exchange extends HistoryTurn {
  businesses: Business[];
  missing: boolean;
}
const threadKey = ["mobile", "ask", "thread"];
const errors: Record<string, string> = {
  guardrail: "I can’t answer that. Try a question about your Tagaytay trip.",
  contextExceeded:
    "That’s too much for one reply. Try a shorter question or start a new chat.",
  network:
    "Connection lost. Check Trips before trying again in case your changes were saved.",
  unauthorized: "Your session has expired. Reopen TravelEase to sign in again.",
  cancelled: "Cancelled. No changes were made.",
  tool: "I couldn’t verify that result. Check Trips before trying again.",
  tripUnavailable: "I couldn’t find that draft in your trips.",
  notEnoughPlaces:
    "There aren’t enough matching businesses. Try a different budget or dates.",
  invalidRequest:
    "Check your dates and group size. Trips can last up to seven days.",
};
function errorCode(error: unknown) {
  return error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : "unknown";
}

// A tool ID is only a lookup key. Never promote message text or a stale directory entry to a card.
async function verify(ids: number[]) {
  const places: Business[] = [];
  for (let i = 0; i < ids.length; i += 6) {
    const batch = ids.slice(i, i + 6);
    const results = await Promise.allSettled(
      batch.map((id) => businessApi.getBusiness(id)),
    );
    results.forEach((result, index) => {
      if (result.status !== "fulfilled") return;
      const b = result.value;
      if (
        b?.id === batch[index] &&
        b.name &&
        Array.isArray(b.categories) &&
        Array.isArray(b.media?.gallery) &&
        (!("status" in b) ||
          b.status === "APPROVED" ||
          b.status === "LGU_REGISTERED")
      )
        places.push(b);
    });
  }
  return places;
}

export function useAssistant() {
  const cache = useQueryClient();
  const status = useQuery({
    queryKey: ["mobile", "assistant"],
    queryFn: availability,
    retry: false,
    staleTime: 0,
    networkMode: "always",
  });
  // In-memory only, so opening a Business and going back doesn't discard the conversation.
  const { data: thread = [] } = useQuery<Exchange[]>({
    queryKey: threadKey,
    queryFn: skipToken,
  });
  const turn = useMutation({
    mutationKey: ["mobile", "ask"],
    retry: false,
    networkMode: "always",
    mutationFn: async (prompt: string) => {
      const history = thread
        .slice(-3)
        .map(({ prompt, text, planId, businesses }) => ({
          prompt,
          text,
          planId,
          businesses: businesses
            .slice(0, 8)
            .map(({ id, name }) => ({ id, name })),
        }));
      const { text, businessIds, planId } = await ask(prompt, history);
      if (planId) {
        for (const key of [["plans"], ["plan", planId], ["activities", planId]])
          void cache.invalidateQueries({ queryKey: ["mobile", ...key] });
      }
      const ids = [
        ...new Set(
          businessIds.filter((id) => Number.isSafeInteger(id) && id > 0),
        ),
      ];
      const businesses = await verify(ids);
      return {
        prompt,
        text,
        businesses,
        planId,
        missing: businesses.length !== ids.length,
      };
    },
    onSuccess: (exchange) =>
      cache.setQueryData<Exchange[]>(threadKey, (old) => [
        ...(old ?? []),
        exchange,
      ]),
    onError: () => {
      void status.refetch();
    },
  });
  const reason = status.isError
    ? errorCode(status.error)
    : (status.data?.reason ?? "unavailable");
  const error = turn.isError
    ? `${errors[errorCode(turn.error)] ?? "I couldn’t finish that reply. Try asking another way."} (${errorCode(turn.error) === "unknown" ? String(turn.error).slice(0, 160) : errorCode(turn.error)})`
    : null;
  function clear() {
    cache.setQueryData(threadKey, []);
    turn.reset();
  }
  return { status, reason, thread, turn, error, clear };
}
