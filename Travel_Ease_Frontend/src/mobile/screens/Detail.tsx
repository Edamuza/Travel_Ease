import { useMoney } from "../hooks/useMoney";
import { useEffect, useId, useState } from "react";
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
import { NeedsConnection, needsConnection } from "../components/Offline";
import BusinessMap from "../components/BusinessMap";
import { useIsOffline } from "../offline";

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
  const { formatRange } = useMoney();
  const detail = useBusinessDetail(id);
  const offline = useIsOffline();
  const note = useId();
  const b = detail.data;
  if (!b)
    return (
      <Screen back="/" title="Business">
        {offline ? (
          // Offline a paused request never settles, so say what is missing.
          <Failure retry={detail.refetch} offline>
            This place isn’t saved on this phone. Open it online once to keep
            a copy.
          </Failure>
        ) : detail.isError ? (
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
        <>
          <Link
            className="te-primary"
            state={{ pushed: true }}
            to={`/businesses/${b.id}/add`}
            {...needsConnection(offline, note)}
          >
            <Plus aria-hidden="true" />
            Add to trip
          </Link>
          {offline && <NeedsConnection id={note} />}
        </>
      }
    >
      <div className="te-meta">
        <Rating value={b.rating} />
        {!b.rating && "Not yet rated"}
        <span>{categories(b).join(", ")}</span>
      </div>
      {b.priceRange ? <strong className="te-price">{price(b.priceRange, formatRange)}</strong> : <p>Prices not listed</p>}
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