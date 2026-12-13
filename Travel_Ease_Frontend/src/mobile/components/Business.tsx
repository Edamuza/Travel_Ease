import { useMoney } from "../hooks/useMoney";
import { useEffect, useState } from "react";
import {
  BedDouble,
  Camera,
  ChevronRight,
  Flower2,
  MapPin,
  ShoppingBag,
  Star,
  Trees,
  Utensils,
} from "lucide-react";
import { Link } from "react-router-dom";
import { categories, groupCategory, price, type Business } from "../domain";
import { useIsOffline } from "../offline";

export function CategoryIcon({ name }: { name: string }) {
  const Icon = {"Eat & drink":Utensils, Stay:BedDouble, Nature:Trees, Culture:Camera, Shopping:ShoppingBag, Wellness:Flower2, Services:MapPin}[groupCategory(name)];
  return <Icon aria-hidden="true" />;
}
export function Photo({
  src,
  category,
  alt = "",
  eager = false,
  onFailed,
}: {
  src?: string | null;
  category: string;
  alt?: string;
  eager?: boolean;
  /** Told when the photo gives way to the category artwork, and when it is back. */
  onFailed?: (failed: boolean) => void;
}) {
  const [failed, setFailed] = useState<string>();
  // A photo that failed offline keeps its category artwork until the
  // connection is back, then gets one more try.
  const offline = useIsOffline();
  useEffect(() => {
    if (!offline) setFailed(undefined);
  }, [offline]);
  const image = !eager && src?.startsWith("https://images.unsplash.com/") ? src.replace(/([?&])w=\d+/,"$1w=300") : src;
  const hue = [...category].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  return (
    <span
      className="te-photo"
      style={{ backgroundColor: `hsl(${hue} 33% 34%)` }}
    >
      <CategoryIcon name={category} />
      {src && src !== failed && (
        <img
          key={src}
          style={{ opacity: 0 }}
          onLoad={(e) => {
            e.currentTarget.style.opacity = "1";
            onFailed?.(false);
          }}
          src={image ?? undefined}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => {
            setFailed(src);
            onFailed?.(true);
          }}
        />
      )}
    </span>
  );
}
export function Rating({ value }: { value: number | null }) {
  return value ? (
    <span className="te-rating">
      <Star fill="currentColor" aria-label="Rating" />
      {Number(value).toFixed(1)}
    </span>
  ) : null;
}
export function BusinessLink({
  business: b,
  feature = false,
  to = `/businesses/${b.id}`,
  distance,
}: {
  business: Business;
  feature?: boolean;
  to?: string;
  /** "350 m away", when the Traveler's position is known. */
  distance?: string;
}) {
  const { formatRange } = useMoney();
  const category = categories(b)[0] || "Tagaytay City";
  const cost = b.priceRange && price(b.priceRange, formatRange);
  return (
    <Link
      className={feature ? "te-feature" : "te-place"}
      to={to}
      state={{ pushed: true }}
    >
      <Photo
        src={b.media.cover || b.media.gallery[0]}
        category={category}
        eager={feature}
      />
      <span className="te-info">
        <strong>{b.name}</strong>
        <span className="te-category">{category}</span>
        <span className="te-facts">
          {distance && <span className="te-distance">{distance}</span>}
          {distance && (!!b.rating || cost) && <span aria-hidden="true">·</span>}
          <Rating value={b.rating} />
          {!!b.rating && cost && <span aria-hidden="true">·</span>}
          {cost && <small>{cost}</small>}
        </span>
      </span>
      <ChevronRight aria-hidden="true" />
    </Link>
  );
}