import { useLayoutEffect, useState, type MouseEvent, type PointerEvent } from "react";
import { project, rubberBand, velocity, type Sample } from "./physics";

export const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

interface Motion {
  layer: HTMLElement;
  axis: "x" | "y";
  origin: number;
  start?: () => void;
  follow?: (position: number) => void;
  finish: (target: number) => void;
}
interface Gesture extends Motion {
  min: number;
  max: number;
  accept?: (delta: number) => boolean;
  target: (projected: number, actual: number) => number;
}

// React supplies the gesture policy on down. From direction lock through the
// spring's last frame, positions belong to this controller, not component state.
export class Drag {
  private pointer?: {
    id: number; x: number; y: number; locked: boolean; spec: Gesture;
    samples: Sample[]; from: number; position: number;
  };
  private frame = 0;
  private motion?: Motion;
  private current = 0;
  private suppressClick = false;

  private draw(spec: Motion, p: number) {
    this.current = p;
    spec.layer.style.transform = spec.axis === "x"
      ? `translate3d(${p}px,0,0)` : `translate3d(0,${p}px,0)`;
    spec.follow?.(p);
  }

  private begin(spec: Motion) {
    const from = this.motion?.layer === spec.layer ? this.current : spec.origin;
    this.stop();
    this.motion = spec;
    spec.layer.dataset.moving = "";
    spec.start?.();
    this.current = from;
    return from;
  }

  private stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.motion) {
      delete this.motion.layer.dataset.moving;
      delete this.motion.layer.dataset.dragging;
      this.motion = undefined;
    }
  }

  reset = () => {
    this.pointer = undefined;
    this.stop();
  };

  // Exact critically damped solution, independent of refresh rate. Limit the
  // initial velocity to approach (and never shoot through) the destination.
  private spring(spec: Motion, target: number, speed: number) {
    cancelAnimationFrame(this.frame);
    const done = () => {
      this.draw(spec, target);
      this.stop();
      spec.finish(target);
    };
    const distance = this.current - target;
    if (reducedMotion() || Math.abs(distance) < 0.5) return done();
    const omega = 0.026;
    const v = -Math.sign(distance) * Math.min(Math.abs(distance) * omega,
      Math.max(0, -Math.sign(distance) * speed));
    const start = window.performance.now();
    const tick = (time: number) => {
      const t = Math.max(0, time - start);
      const residual = (distance + (v + omega * distance) * t) * Math.exp(-omega * t);
      if (Math.abs(residual) < 0.4 || t >= 420) return done();
      this.draw(spec, target + residual);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  animate(spec: Motion, target: number) {
    this.pointer = undefined;
    this.begin(spec);
    this.spring(spec, target, 0);
  }

  private move = (e: PointerEvent<HTMLElement>) => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    const { spec } = p;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    const delta = spec.axis === "x" ? dx : dy;
    if (!p.locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(delta) <= Math.abs(spec.axis === "x" ? dy : dx) || spec.accept?.(delta) === false) {
        this.pointer = undefined;
        return;
      }
      p.locked = true;
      this.suppressClick = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      p.from = this.begin(spec);
      spec.layer.dataset.dragging = "";
    }
    p.position = rubberBand(p.from + delta, spec.min, spec.max);
    p.samples.push({ t: e.timeStamp, p: delta });
    while (p.samples.length > 1 && e.timeStamp - p.samples[0].t > 80) p.samples.shift();
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw(spec, p.position);
    });
  };

  private end = (e: PointerEvent<HTMLElement>) => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = undefined;
    if (!p.locked) return;
    const { spec } = p;
    delete spec.layer.dataset.dragging;
    const cancel = e.type !== "pointerup";
    p.samples.push({ t: e.timeStamp, p: spec.axis === "x" ? e.clientX - p.x : e.clientY - p.y });
    const speed = cancel ? 0 : velocity(p.samples);
    const target = cancel ? spec.origin : spec.target(project(p.position, speed), p.position);
    this.spring(spec, target, speed);
  };

  bind(configure: (e: PointerEvent<HTMLElement>) => Gesture | undefined) {
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (!e.isPrimary || e.button !== 0) return;
        this.suppressClick = false;
        this.pointer = undefined;
        const spec = configure(e);
        if (!spec) return;
        this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, spec, locked: false,
          from: spec.origin, position: spec.origin, samples: [{ t: e.timeStamp, p: 0 }] };
      },
      onPointerMove: this.move,
      onPointerUp: this.end,
      onPointerCancel: this.end,
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => {
        if (e.target === e.currentTarget) this.end(e);
      },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (this.suppressClick && e.detail) {
          e.preventDefault();
          e.stopPropagation();
          this.suppressClick = false;
        }
      },
    };
  }
}

export function useDrag() {
  const [drag] = useState(() => new Drag());
  useLayoutEffect(() => drag.reset, [drag]);
  return drag;
}