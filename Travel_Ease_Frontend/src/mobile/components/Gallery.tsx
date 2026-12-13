import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { categories, type Business } from "../domain";
import { Photo } from "./Business";
import { photoCredits } from "../photoCredits";

export function Gallery({ business: b }: { business: Business }) {
  const images = [
    ...new Set([b.media.cover, ...b.media.gallery].filter(Boolean)),
  ];
  const [index, setIndex] = useState(0);
  const pager = useRef<HTMLDivElement>(null);
  // A photo that did not load, offline for one, is not there to be credited.
  const [missing, setMissing] = useState<readonly string[]>([]);
  const shown = images[index] && !missing.includes(images[index]) ? images[index] : "";
  const credit = photoCredits[shown];
  // Keep momentum and paging native. Update the caption only at rest, with a
  // debounced fallback for webviews that don't dispatch scrollend.
  useEffect(() => {
    const node = pager.current;
    if (!node || images.length < 2) return;
    let timer = 0;
    const settle = () => {
      window.clearTimeout(timer);
      const width = node.clientWidth;
      if (width) setIndex(Math.max(0, Math.min(images.length - 1, Math.round(node.scrollLeft / width))));
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 120);
    };
    node.addEventListener("scroll", schedule, { passive: true });
    node.addEventListener("scrollend", settle);
    return () => {
      window.clearTimeout(timer);
      node.removeEventListener("scroll", schedule);
      node.removeEventListener("scrollend", settle);
    };
  }, [images.length]);
  function page(delta: number) {
    const node = pager.current;
    if (node)
      node.scrollTo({
        left:
          ((index + delta + images.length) % images.length) * node.clientWidth,
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
          .matches
          ? "instant"
          : "smooth",
      });
  }
  return (
    <figure className="te-hero">
      <div className="te-gallery">
        <div className="te-pager" ref={pager}>
          {(images.length ? images : [null]).map((src, i) => (
            <Photo
              key={src}
              category={categories(b)[0] || "Tagaytay"}
              src={src}
              alt={b.name}
              eager={i === 0}
              onFailed={(failed) =>
                src &&
                setMissing((list) =>
                  failed === list.includes(src)
                    ? list
                    : failed
                      ? [...list, src]
                      : list.filter((item) => item !== src),
                )
              }
            />
          ))}
        </div>
        {images.length > 1 && (
          <div className="te-glass">
            <button
              className="te-round"
              aria-label="Previous photo"
              onClick={() => page(-1)}
            >
              <ChevronLeft />
            </button>
            <span aria-live="polite">
              {index + 1} / {images.length}
            </span>
            <button
              className="te-round"
              aria-label="Next photo"
              onClick={() => page(1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      {credit ? (
        <figcaption>
          <a
            className="te-credit"
            href={credit.source_page_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Photo: {credit.author} · {credit.license}
          </a>
        </figcaption>
      ) : (
        shown.startsWith("https://images.unsplash.com/") && (
          <figcaption>Illustrative photo: Unsplash</figcaption>
        )
      )}
    </figure>
  );
}