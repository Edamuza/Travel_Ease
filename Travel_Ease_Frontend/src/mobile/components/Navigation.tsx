import { Component, type ReactNode, createRef } from "react";
import { Drag, reducedMotion as reduced } from "../gestures/drag";
import { snap } from "../gestures/physics";

interface Props {
  path: string;
  pushed: boolean;
  action: string;
  children: ReactNode;
}
const slide = (x: number) => `translate3d(${x}px,0,0)`;
const ease = "cubic-bezier(.18,.78,.2,1)";

// A frozen, inert underlay keeps the previous scroll position without mounting
// a second router, running its queries, or letting it take accessibility focus.
function snapshot(page: HTMLElement) {
  const copy = page.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return;
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.querySelectorAll("[id]").forEach(el=>el.removeAttribute("id"));
  const scrollers = ".te-scroll,.te-filters,.te-pager,.te-sheet-body,.te-planner-body,.te-planner-days";
  const targets = copy.querySelectorAll(scrollers);
  const positions = Array.from(page.querySelectorAll(scrollers), el => [el.scrollLeft,el.scrollTop]);
  return (host: HTMLElement) => {
    host.replaceChildren(copy);
    positions.forEach(([x,y],i)=>targets[i].scrollTo(x,y));
  };
}

type Frame = ReturnType<typeof snapshot>;

export default class Navigation extends Component<Props> {
  private page = createRef<HTMLDivElement>();
  private preview = createRef<HTMLDivElement>();
  private stack: Frame[] = [];
  private edge = new Drag();
  private completed = false;
  private animation?: Animation;

  getSnapshotBeforeUpdate(prev: Props) {
    const page = this.page.current;
    if (!page?.animate || prev.path === this.props.path) return null;
    this.clear();
    if (this.completed) {
      this.completed = false;
      return null;
    }
    if (reduced()) return null;
    return snapshot(page) ?? null;
  }

  componentDidUpdate(prev: Props, _: unknown, frame: Frame | null) {
    if (prev.path === this.props.path) return;
    const { action, pushed } = this.props;
    const pop = action === "POP" && prev.pushed;
    const push = action === "PUSH" && pushed;
    if (push) this.stack = [...this.stack.slice(-2),frame ?? undefined];
    else if (pop) this.stack.pop();
    else if (!pushed) this.stack = [];
    const page = this.page.current, preview = this.preview.current;
    if (!page || !preview || !frame) return;
    if (!(push || pop)) {
      frame(preview);
      this.animation = page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      this.animation.onfinish = this.clear;
      return;
    }
    frame(preview);
    if (pop) preview.style.zIndex = "1";
    const front = pop ? preview : page, back = pop ? page : preview;
    const width = front.clientWidth, from = pop ? 0 : width;
    const to = pop ? width : 0;
    this.animate(front,[from, to],pop ? 235 : 305,back);
  }

  // The page underneath trails at 30% speed and dims, like UINavigationController.
  private static under(offset:number, width:number) {
    const left = 1 - offset / Math.max(1,width);
    return {transform:slide(-.3*width*left),opacity:String(1-.16*left)};
  }
  private animate(layer:HTMLElement, frames:number[], duration:number, under:HTMLElement) {
    layer.style.boxShadow = "-6px 0 28px #00152630";
    const width = layer.clientWidth;
    const options = {duration,easing:ease};
    under.animate(frames.map(x=>Navigation.under(x,width)),options);
    this.animation = layer.animate(frames.map(x=>({ transform: slide(x) })),options);
    this.animation.onfinish = this.clear;
  }
  private clear = () => {
    this.animation?.cancel();
    this.preview.current?.getAnimations?.().forEach(a=>a.cancel());
    this.page.current?.getAnimations?.().forEach(a=>a.cancel());
    this.animation = undefined;
    this.edge.reset();
    this.preview.current?.replaceChildren();
    this.preview.current?.removeAttribute("style");
    this.page.current?.removeAttribute("style");
  };
  componentWillUnmount() {this.clear()}

  private edgeHandlers = this.edge.bind(() => {
    const page = this.page.current, preview = this.preview.current;
    const back = page?.querySelector<HTMLButtonElement>(".te-back");
    if (!page || !preview || !back) return;
    const width = page.clientWidth;
    const reduce = reduced();
    return {
      layer: page, axis: "x", origin: 0, min: 0, max: width,
      accept: dx => dx > 0,
      start: () => {
        this.animation?.cancel();
        preview.getAnimations().forEach(a => a.cancel());
        if (!reduce) this.stack[this.stack.length - 1]?.(preview);
        page.style.boxShadow = "-6px 0 28px #00152630";
      },
      follow: x => {
        if (reduce) page.style.transform = "";
        else Object.assign(preview.style, Navigation.under(x, width));
      },
      target: (projected, actual) => actual > 32 ? snap(projected, [0, width]) : 0,
      finish: x => {
        if (!x) return this.clear();
        this.completed = true;
        back.click();
      },
    };
  });
  render(){
    return <>
      <div className="te-frame" ref={this.preview} aria-hidden="true" inert />
      <div className="te-page" ref={this.page}>{this.props.children}</div>
      <div className="te-edge" aria-hidden="true" {...this.edgeHandlers} />
    </>;
  }
}