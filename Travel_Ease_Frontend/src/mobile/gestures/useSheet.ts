import { useLayoutEffect, useRef } from "react";
import { useDrag } from "./drag";
import { snap } from "./physics";

type Stops = readonly [number, ...number[]];

// The panel is always full size. Only its translation moves; the scrollport
// reserves the covered portion once, at rest, so focus and scrollIntoView work.
export function useSheet({ index, measure, commit, ready = true, minimum = 0 }: {
  index: number;
  measure: (panel: HTMLElement) => Stops;
  commit: (index: number) => void;
  ready?: boolean;
  minimum?: number;
}) {
  const ref = useRef<HTMLElement>(null);
  const drag = useDrag();
  const stops = useRef<Stops>([0]);

  function place(panel: HTMLElement, offset: number) {
    panel.style.transform = `translate3d(0,${offset}px,0)`;
    panel.style.setProperty("--covered", `${offset}px`);
    panel.dispatchEvent(new Event("sheetsettled", { bubbles: true }));
  }

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !ready) return;
    const update = () => {
      const next = measure(panel);
      const changed = next.some((v, i) => v !== stops.current[i]);
      if (changed) drag.reset();
      else if (panel.hasAttribute("data-moving")) return;
      stops.current = next;
      if (changed || !panel.style.transform || panel.style.getPropertyValue("--covered") !== `${next[index]}px`) {
        place(panel, next[index]);
      }
    };
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(panel);
    const header = panel.querySelector("[data-sheet-head]");
    if (header) observer?.observe(header);
    if (panel.parentElement) observer?.observe(panel.parentElement);
    return () => observer?.disconnect();
  }, [drag, index, measure, minimum, ready]);

  // Let native inertial scrolling own a full or already-scrolled list. Decide
  // on the first touchmove, before WebKit can cancel the pointer stream. A
  // passive React touch handler or changing touch-action mid-gesture is too late.
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !ready) return;
    let start: Touch | undefined;
    let claimed = false;
    const begin = (e: TouchEvent) => {
      claimed = false;
      start = undefined;
      if (!(e.target instanceof Element) || e.target.closest("input, [data-no-swipe]")) return;
      const list = e.target.closest("[data-sheet-scroll]");
      if (list && list.scrollTop <= 0) start = e.touches[0];
    };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !e.cancelable) return;
      if (start) {
        const dx = e.touches[0].clientX - start.clientX;
        const dy = e.touches[0].clientY - start.clientY;
        claimed = Math.abs(dy) > Math.abs(dx) && (dy > 0 || stops.current[index] > 0);
        start = undefined;
      }
      if (claimed) e.preventDefault();
    };
    panel.addEventListener("touchstart", begin, { passive: true });
    panel.addEventListener("touchmove", move, { passive: false });
    return () => {
      panel.removeEventListener("touchstart", begin);
      panel.removeEventListener("touchmove", move);
    };
  }, [index, ready]);

  function motion(panel: HTMLElement) {
    const offsets = stops.current;
    return {
      layer: panel, axis: "y" as const, origin: offsets[index],
      finish: (offset: number) => {
        if (offset === offsets[index]) return;
        place(panel, offset);
        commit(offsets.lastIndexOf(offset));
      },
    };
  }

  const handlers = drag.bind(e => {
    if (!(e.target instanceof Element) || e.target.closest("input, [data-no-swipe]")) return;
    const list = e.target.closest("[data-sheet-scroll]");
    if (list && list.scrollTop > 0) return;
    const offsets = stops.current;
    const allowed: Stops = [offsets[minimum], ...offsets.slice(minimum + 1)];
    return {
      ...motion(e.currentTarget),
      min: Math.min(...allowed), max: Math.max(...allowed),
      accept: delta => !list || delta > 0 || offsets[index] > 0,
      target: projected => snap(projected, allowed),
    };
  });
  function resize(next: number) {
    if (ref.current) drag.animate(motion(ref.current), stops.current[next]);
  }
  return { ref, handlers, resize };
}