import { Link, useLocation, useSearchParams } from "react-router-dom";
import { LayoutGrid, MessageCircle, MapPin, Search, Sparkles } from "lucide-react";
import { BusinessLink, CategoryIcon } from "../components/Business";
import { Screen, Failure, Loading } from "../components/Chrome";
import { useDirectory } from "../hooks/data";
import { categories, groupCategory, categoryGroups } from "../domain";

export default function Explore() {
  const {state}=useLocation();
  const directory = useDirectory();
  const [params, setParams] = useSearchParams();
  const plan = params.get("plan"),
    date = params.get("date");
  const category = params.get("category") || "",
    search = params.get("q") || "";
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, state:state?.pushed ? state : null });
  }
  const businesses = directory.data ?? [];
  const available=new Set(businesses.flatMap(categories).map(groupCategory));
  const options=categoryGroups.filter(group=>available.has(group));
  const visible = businesses.filter(
    (b) =>
      (!category || categories(b).some(name=>name===category || groupCategory(name)===category)) &&
      [b.name, b.description, b.location.address, ...categories(b)]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const filtered = !!(category || search || plan);
  return (
    <Screen
      title={plan ? "Add an activity" : "Explore"}
      back={plan ? `/trips/${plan}` : undefined}
      action={
        !plan && (
          <div className="te-tools"><Link
            aria-label="Generate trip"
            className="te-action te-glass"
            to="/generate"
            state={{ pushed: true }}
          >
            <Sparkles aria-hidden="true" />
            <span>Generate trip</span>
          </Link>
          <Link className="te-action te-glass" to="/ask" aria-label="Ask TravelEase" state={{pushed:true}}>
            <MessageCircle aria-hidden="true"/>Ask
          </Link></div>
        )
      }
    >
      <div className={plan ? "te-picker" : "te-scenery"}>
        <p>
          <MapPin aria-hidden="true" />
          Tagaytay City
        </p>
        <label className="te-search te-glass">
          <Search aria-hidden="true" />
          <input
            type="search"
            placeholder="Search businesses"
            aria-label="Search businesses"
            value={search}
            onChange={(e) => filter("q", e.target.value)}
          />
        </label>
      </div>
      {directory.isPending ? (
        <Loading />
      ) : directory.isError ? (
        <Failure retry={directory.refetch}>
          Couldn’t load Tagaytay businesses. Check your connection.
        </Failure>
      ) : (
        <>
          {options.length > 0 && (
            <div className="te-filters" aria-label="Categories" role="group">
              {["", ...options].map((item) => (
                <button
                  className="te-glass" key={item}
                  aria-pressed={item === category}
                  onClick={() => filter("category", item)}
                >
                  {item ? (
                    <CategoryIcon name={item} />
                  ) : (
                    <LayoutGrid aria-hidden="true" />
                  )}
                  {item || "All"}
                </button>
              ))}
            </div>
          )}
          <h2 aria-live="polite">
            {filtered
              ? `${visible.length} ${visible.length === 1 ? "business" : "businesses"}`
              : "Around Tagaytay"}
          </h2>
          {!visible.length && (
            <div className="te-message">
              <p>
                {filtered
                  ? "Try another name or category."
                  : "No businesses available yet."}
              </p>
              {filtered && (
                <button
                  className="te-action"
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete("category");
                    next.delete("q");
                    setParams(next, { replace: true, state:state?.pushed ? state : null });
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          )}
          {visible.map((business, index) => (
            <BusinessLink
              key={business.id}
              business={business}
              feature={!filtered && index === 0}
              to={
                plan
                  ? `/businesses/${business.id}/add?plan=${plan}&date=${date || ""}`
                  : undefined
              }
            />
          ))}
        </>
      )}
    </Screen>
  );
}