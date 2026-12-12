import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUp,
  ChevronRight,
  MessageCircle,
  Sparkles,
  Route,
} from "lucide-react";
import { Loading, Screen } from "../components/Chrome";
import { useAssistant } from "./useAssistant";
import { BusinessLink } from "../components/Business";

const explanations: Record<string, string> = {
  appleIntelligenceNotEnabled:
    "Turn on Apple Intelligence in Settings → Apple Intelligence & Siri, then check again.",
  modelNotReady:
    "Apple Intelligence is still downloading. Connect to Wi-Fi and power, then check again.",
  deviceNotEligible:
    "This device doesn’t support Apple Intelligence. You can still generate a trip.",
  unsupported:
    "Ask TravelEase needs iOS 26 or later and an iPhone that supports Apple Intelligence.",
  unavailable:
    "Apple Intelligence isn’t available right now. Check Settings → Apple Intelligence & Siri.",
};
const suggestions = [
  "Weekend for 2, food and views, ₱3,000/day",
  "Find coffee under ₱300",
  "Where can I go for a nature walk?",
];

export default function Ask() {
  const { status, reason, thread, turn, error, clear } = useAssistant();
  const [input, setInput] = useState("");
  const latest = useRef<HTMLDivElement>(null);
  const ready = status.data?.available && !status.isError;
  useEffect(() => {
    if (turn.status !== "idle")
      latest.current?.scrollIntoView?.({ block: "start" });
  }, [turn.status, thread.length]);
  function send(prompt: string) {
    if (turn.isPending || !prompt.trim()) return;
    setInput("");
    turn.mutate(prompt.trim());
  }
  const composer = ready && (
    <form
      className="te-ask-compose te-glass"
      onSubmit={(e) => {
        e.preventDefault();
        send(input);
      }}
    >
      <input
        aria-label="Message"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        maxLength={1000}
        placeholder="Ask about Tagaytay"
        enterKeyHint="send"
      />
      <button
        className="te-round"
        aria-label="Send"
        disabled={turn.isPending || !input.trim()}
      >
        <ArrowUp />
      </button>
    </form>
  );
  return (
    <div className="te-ask">
      <Screen title="Ask TravelEase" back="/" footer={composer}>
        <small role="status">
          Apple Intelligence:{" "}
          {status.isPending ? "checking" : ready ? "available" : reason}
        </small>
        {status.isPending ? (
          <Loading />
        ) : !ready ? (
          <section className="te-message">
            <MessageCircle aria-hidden="true" />
            <p>{explanations[reason] ?? explanations.unavailable}</p>
            <Link
              className="te-primary"
              to="/generate"
              state={{ pushed: true }}
            >
              <Sparkles aria-hidden="true" />
              Generate trip
            </Link>
            <button
              className="te-action"
              disabled={status.isFetching}
              onClick={() => status.refetch()}
            >
              Check again
            </button>
          </section>
        ) : (
          <>
            {!thread.length && turn.isIdle && (
              <section>
                <h2>What sounds good in Tagaytay?</h2>
                <div className="te-ask-suggestions">
                  {suggestions.map((prompt) => (
                    <button key={prompt} onClick={() => send(prompt)}>
                      {prompt}
                      <ChevronRight aria-hidden="true" />
                    </button>
                  ))}
                </div>
                <p>
                  <small>
                    Apple Intelligence runs on this iPhone. TravelEase looks up
                    businesses and asks before saving a trip or activity.
                  </small>
                </p>
              </section>
            )}
            <section aria-label="Conversation" role="log">
              {thread.map(
                ({ prompt, text, businesses, planId, missing }, index) => (
                  <div
                    key={index}
                    ref={
                      index === thread.length - 1 && turn.isSuccess
                        ? latest
                        : undefined
                    }
                  >
                    <p className="te-ask-question">{prompt}</p>
                    <p className="te-ask-reply">{text}</p>
                    {planId && (
                      <Link
                        className="te-primary"
                        to={`/trips/${planId}`}
                        state={{ pushed: true }}
                      >
                        <Route aria-hidden="true" /> Open trip
                      </Link>
                    )}
                    {businesses.map((b) => (
                      <div key={b.id}>
                        <BusinessLink business={b} />
                        <Link className="te-action" state={{pushed:true}}
                          to={planId ? `/trips/${planId}/plan?search=1&business=${b.id}` : `/businesses/${b.id}/add`}>
                          {planId ? "Add to Day 1" : "Add to trip"}
                        </Link>
                      </div>
                    ))}
                    {missing && (
                      <small>
                        Some businesses couldn’t be verified and aren’t shown.
                      </small>
                    )}
                  </div>
                ),
              )}
              {(turn.isPending || error) && (
                <div ref={latest}>
                  <p className="te-ask-question">{turn.variables}</p>
                  {turn.isPending ? (
                    <div className="te-ask-typing" role="status">
                      <i />
                      <i />
                      <i /> Thinking…
                    </div>
                  ) : (
                    <p role="alert">{error}</p>
                  )}
                </div>
              )}
            </section>
            {!turn.isPending && (thread.length > 0 || error) && (
              <button className="te-action" onClick={clear}>
                New chat
              </button>
            )}
          </>
        )}
      </Screen>
    </div>
  );
}