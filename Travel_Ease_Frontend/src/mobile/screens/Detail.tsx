import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronRight, Clock3, MapPin, Plus, Navigation } from "lucide-react";
import { useBusinessDetail } from "../../features/businesses/queries";
import {
  categories,
  coordinates,
  hoursNow,
  price,
  weekdays,
  type Business,
} from "../domain";
import { Loading, Failure, Screen } from "../components/Chrome";
import { Rating } from "../components/Business";
import { Gallery } from "../components/Gallery";
import BusinessMap from "../components/BusinessMap";

function Hours({ hours }: { hours: Business["hours"] }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);
  const { day, label } = hoursNow(hours, now);
  if (!Object.keys(hours).length) return <p>Hours unavailable</p>;
  return (
    <details className="te-group">
      <summary>
        <Clock3 aria-hidden="true" />
        {label}
        <span>Weekly hours</span>
        <ChevronRight aria-hidden="true" />
      </summary>
      <dl>
        {weekdays.map((key) => {
          const row = hours[key];
          return (
            <div key={key} className={day === key ? "te-today" : ""}>
              <dt>{key}</dt>
              <dd>
                {row?.open && row.close
                  ? row.open === row.close
                    ? "24 hours"
                    : `${row.open} – ${row.close}`
                  : row
                    ? "Closed"
                    : "Not listed"}
              </dd>
            </div>
          );
        })}
      </dl>
      <small>Philippine time</small>
    </details>
  );
}
export default function Detail() {
  const { id } = useParams();
  const detail = useBusinessDetail(id);
  const b = detail.data;
  if (!b)
    return (
      <Screen back="/" title="Business">
        {detail.isError ? (
          <Failure retry={detail.refetch}>Couldn’t load this business.</Failure>
        ) : (
          <Loading />
        )}
      </Screen>
    );
  const point=coordinates(b);
  return (
    <Screen
      title={b.name}
      back="/"
      hero={<Gallery business={b} />}
      footer={
        <Link
          className="te-primary"
          state={{ pushed: true }}
          to={`/businesses/${b.id}/add`}
        >
          <Plus aria-hidden="true" />
          Add to trip
        </Link>
      }
    >
      <div className="te-meta">
        <Rating value={b.rating} />
        {!b.rating && "Not yet rated"}
        <span>{categories(b).join(", ")}</span>
      </div>
      {b.priceRange ? <strong className="te-price">{price(b.priceRange)}</strong> : <p>Prices not listed</p>}
      {b.description && <p>{b.description}</p>}
      <Hours hours={b.hours} />
      <h2>Location</h2>
      <p>{b.location.address || "Address unavailable"}</p>
      {point && (<>
        <Link state={{pushed:true}}
          className="te-mini"
          to={`/map?business=${b.id}`}
          aria-label={`View ${b.name} on map`}
        >
          <BusinessMap businesses={[b]} selected={b} />
          <span className="te-glass">
            <MapPin aria-hidden="true" />
            Open map
          </span>
        </Link>
        <a className="te-action" href={`https://maps.apple.com/?daddr=${point.join(",")}`} target="_blank" rel="noopener noreferrer"><Navigation aria-hidden="true"/> Directions</a>
        </>)}
    </Screen>
  );
}