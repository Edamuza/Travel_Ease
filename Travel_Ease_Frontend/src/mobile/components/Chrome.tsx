import { useLayoutEffect, useRef, type ReactNode } from "react";
import type React from "react";
import {
  ChevronLeft,
  CloudOff,

  Compass,
  Map as MapIcon,
  Route,
  UserRound,
  WifiOff,
} from "lucide-react";
import {
  Link,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router-dom";

const tabs = [
  { to: "/", name: "Explore", Icon: Compass },
  { to: "/map", name: "Map", Icon: MapIcon },
  { to: "/trips", name: "Trips", Icon: Route },
  { to: "/you", name: "You", Icon: UserRound },
];
export function Tabs() {
  const {pathname,search,key,state}=useLocation();
  const saved=useRef(new Map<string,{url:string;key:string}>());
  useLayoutEffect(()=>{
    if(tabs.some(tab=>tab.to===pathname) && !state?.pushed)
      saved.current.set(pathname,{url:pathname+search,key});
  },[pathname,search,key,state]);
  const index=pathname==="/map" ? 1 : pathname==="/you" ? 3 :
    pathname.startsWith("/trips") || pathname==="/pick" || pathname==="/generate" || pathname.endsWith("/add") ? 2 : 0;
  const navigate=useNavigate();
  const nav=useRef<HTMLElement>(null);
  const lens=useRef<HTMLSpanElement>(null);
  // Scrub state lives in a ref: the lens follows the finger by direct transform writes, no re-render per move.
  const scrub=useRef<{id:number;x0:number;left:number;width:number;lensW:number;last:{t:number;x:number};v:number;on:boolean;frame:number;hover:number}|null>(null);
  const suppressClick=useRef(false);
  function hoverAt(x:number,s:{width:number}) {
    return Math.max(0,Math.min(tabs.length-1,Math.floor(x/(s.width/tabs.length))));
  }
  function onDown(e:React.PointerEvent<HTMLElement>) {
    if(e.button!==0 || !nav.current || !lens.current) return;
    const box=nav.current.getBoundingClientRect();
    scrub.current={id:e.pointerId,x0:e.clientX,left:box.left+6,width:box.width-12,lensW:lens.current.offsetWidth,
      last:{t:e.timeStamp,x:e.clientX},v:0,on:false,frame:0,hover:index};
  }
  function onMove(e:React.PointerEvent<HTMLElement>) {
    const s=scrub.current;
    if(!s || s.id!==e.pointerId) return;
    if(!s.on) {
      if(Math.abs(e.clientX-s.x0)<6) return;
      s.on=true;
      e.currentTarget.setPointerCapture(e.pointerId);
      nav.current?.classList.add("is-scrubbing");
    }
    const dt=Math.max(1,e.timeStamp-s.last.t);
    s.v=s.v*0.6+((e.clientX-s.last.x)/dt)*0.4;
    s.last={t:e.timeStamp,x:e.clientX};
    const raw=e.clientX-s.left-s.lensW/2;
    const max=s.width-s.lensW;
    const x=raw<0 ? raw*0.3 : raw>max ? max+(raw-max)*0.3 : raw;
    const stretch=1+Math.min(0.22,Math.abs(s.v)*0.12);
    const hover=hoverAt(e.clientX-s.left,s);
    cancelAnimationFrame(s.frame);
    s.frame=requestAnimationFrame(()=>{
      if(lens.current) lens.current.style.transform=`translate3d(${x}px,0,0) scale(${1.12*stretch},${1.12/Math.sqrt(stretch)})`;
      if(nav.current && s.hover!==hover) { s.hover=hover; nav.current.dataset.hover=String(hover); }
    });
  }
  function onEnd(e:React.PointerEvent<HTMLElement>) {
    const s=scrub.current;
    scrub.current=null;
    if(!s || !s.on) return;
    cancelAnimationFrame(s.frame);
    suppressClick.current=true;
    const target=hoverAt(e.clientX-s.left+s.v*60,s);
    nav.current?.classList.remove("is-scrubbing");
    if(nav.current) delete nav.current.dataset.hover;
    // Spring from the finger to the chosen tab via the CSS transition; React writes the same value after navigating.
    if(lens.current) lens.current.style.transform=`translateX(${100*target}%)`;
    if(e.type==="pointercancel" || target===index) return;
    const to=tabs[target].to;
    navigate(saved.current.get(to)?.url ?? to,{state:{restore:saved.current.get(to)?.key}});
  }
  return (
    <nav ref={nav} className="te-tabs te-glass" aria-label="App tabs"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}
      onClickCapture={e=>{ if(suppressClick.current){ suppressClick.current=false; e.preventDefault(); e.stopPropagation(); } }}>
      <span
        ref={lens}
        className="te-lens"
        style={{ transform: `translateX(${100 * index}%)` }}
      />
      {tabs.map(({ to, name, Icon }, i) => (
        <Link key={to} to={saved.current.get(to)?.url ?? to} state={{restore:saved.current.get(to)?.key}} aria-current={index === i ? "page" : undefined}>
          <Icon aria-hidden="true" />
          {name}
        </Link>
      ))}
    </nav>
  );
}
export function Loading() {
  return (
    <div role="status" aria-label="Loading" className="te-loading">
      <i />
      <i />
      <i />
    </div>
  );
}
export function Failure({
  children,
  retry,
  offline = false,
}: {
  children: ReactNode;
  retry: () => void;
  /** The phone has no connection, rather than the server not answering. */
  offline?: boolean;
}) {
  const Icon = offline ? WifiOff : CloudOff;
  return (
    <section className="te-message" role="alert">
      <Icon aria-hidden="true" />
      <p>{children}</p>
      <button className="te-action" onClick={retry}>
        Try again
      </button>
    </section>
  );
}

// Remember the scroll position when a Traveler opens a Business and comes back.
const scrollOffsets = new Map<string, {x:number;y:number}>();
export function Screen({
  title,
  back,
  children,
  hero,
  action,
  footer,
}: {
  title: string;
  back?: string;
  children: ReactNode;
  hero?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
}) {
  const navigate = useNavigate();
  const { key, state } = useLocation();
  const navigation = useNavigationType();
  const scroll = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    if (navigation !== "REPLACE") node.focus({ preventScroll: true });
    const restore=navigation==="POP" ? key : state?.restore;
    const offsets=scrollOffsets.get(restore);
    node.scrollTop = offsets?.y ?? 0;
    const filters=node.querySelector(".te-filters");
    if(filters && offsets) filters.scrollLeft=offsets.x;
    const header = bar.current, label = heading.current;
    const tabs = node.closest(".te-app")?.querySelector(".te-tabs");
    let frame = 0, anchor = node.scrollTop;
    tabs?.classList.remove("is-compact");
    const update = () => {
      frame = 0;
      if (!header || !label) return;
      const y = Math.max(0, Math.min(node.scrollTop, node.scrollHeight - node.clientHeight));
      const height = label.offsetHeight;
      const remaining = label.offsetParent instanceof HTMLElement
        ? label.offsetParent.offsetTop + label.offsetTop + height - y - header.offsetHeight : Infinity;
      const progress = y && height ? Math.min(1, Math.max(0, 1 - remaining / Math.min(height, 48))) : 0;
      header.classList.toggle("is-collapsed", progress > 0.6);
      const value = String(progress);
      if (label.style.getPropertyValue("--collapse") !== value) label.style.setProperty("--collapse", value);
      if (y < 32 || Math.abs(y - anchor) >= 12) {
        tabs?.classList.toggle("is-compact", y > 48 && y > anchor);
        anchor = y;
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    node.addEventListener("scroll", schedule, { passive: true });
    update();
    return () => {
      node.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
      tabs?.classList.remove("is-compact");
      if (scrollOffsets.size > 40) scrollOffsets.clear();
      scrollOffsets.set(key, {y:node.scrollTop,x:node.querySelector(".te-filters")?.scrollLeft ?? 0});
    };
  }, [key, navigation, state?.restore]);
  return (
    <>
      <header ref={bar} className="te-bar">
        {back && (
          <button
            aria-label="Back"
            className="te-back te-round te-glass"
            onClick={() =>
              state?.pushed ? navigate(-1) : navigate(back, { replace: true })
            }
          >
            <ChevronLeft />
          </button>
        )}
        <strong className="te-glass" aria-hidden="true">{title}</strong>
        {action}
      </header>
      <main
        ref={scroll}
        tabIndex={-1}
        className={`te-scroll ${back ? "te-deep" : ""} ${footer ? "te-docked" : ""}`}
      >
        {hero}
        <div className="te-content">
          <h1 ref={heading}>{title}</h1>
          {children}
        </div>
      </main>
      {footer && <div className="te-dock">{footer}</div>}
    </>
  );
}