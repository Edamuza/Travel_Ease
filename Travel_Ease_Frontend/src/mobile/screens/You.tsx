import { useId } from "react";
import { isCurrencyCode, SUPPORTED_CURRENCIES, type CurrencyCode } from "../../lib/money";
import { NeedsConnection, needsConnection, isOfflineError } from "../components/Offline";
import { useMoney } from "../hooks/useMoney";
import { useIsOffline } from "../offline";
import {photoCredits} from "../photoCredits";
import { CircleUserRound, ExternalLink } from "lucide-react";
import type { AuthUser } from "../../services/api";
import { Screen } from "../components/Chrome";

const currencyNames: Record<CurrencyCode, string> = {
  PHP: "Philippine peso",
  USD: "US dollar",
  EUR: "Euro",
  GBP: "British pound",
  JPY: "Japanese yen",
  KRW: "South Korean won",
  CNY: "Chinese yuan",
  SGD: "Singapore dollar",
  AUD: "Australian dollar",
  CAD: "Canadian dollar",
};

export default function You({ user }: { user: AuthUser }) {
  const { currency, setCurrency, saving, error } = useMoney();
  const offline = useIsOffline();
  const picker = useId();
  const note = useId();
  return (
    <Screen title="You">
      <div className="te-group te-profile">
        <CircleUserRound size={52} aria-hidden="true" />
        <div>
          <strong>
            {user.first_name} {user.last_name}
          </strong>
          <p>{user.email}</p>
        </div>
      </div>
      <p>
        This demo account is shared. Other Travelers can see and edit these
        plans. Keep personal details out of them.
      </p>
      <h2>Settings</h2>
      <dl className="te-group">
        <div>
          <dt>Appearance</dt>
          <dd>System</dd>
        </div>
        <div>
          <dt><label htmlFor={picker}>Currency</label></dt>
          <dd className="te-currency">
            <select
              id={picker}
              value={currency}
              disabled={saving}
              onChange={(event) => {
                const next = event.target.value;
                if (!offline && !saving && isCurrencyCode(next)) setCurrency(next);
              }}
              onPointerDown={(event) => { if (offline) event.preventDefault(); }}
              onKeyDown={(event) => {
                if (offline && event.key !== "Tab") event.preventDefault();
              }}
              {...needsConnection(offline, note)}
            >
              {SUPPORTED_CURRENCIES.map((code) => (
                <option key={code} value={code}>{code} · {currencyNames[code]}</option>
              ))}
            </select>
          </dd>
        </div>
      </dl>
      {offline && <NeedsConnection id={note} />}
      {!offline && error && !isOfflineError(error) && (
        <p role="alert">Couldn’t save the currency. Try again.</p>
      )}
      <h2>About TravelEase</h2>
      <p>
        Explore Tagaytay City and build a travel plan with local businesses.
        Hours use Philippine time.
      </p>
      <h2>Photo credits</h2>
      <p>Tagaytay photos from Wikimedia Commons. Other images from Unsplash illustrate the type of place.</p>
      <ul className="te-group te-credits">{Object.values(photoCredits).map(credit=>credit && <li key={credit.source_page_url}><a className="te-credit" href={credit.source_page_url} target="_blank" rel="noopener noreferrer"><span className="te-info"><strong>{credit.name}</strong><small>Photo: {credit.author} · {credit.license}</small></span><ExternalLink size={18} aria-hidden="true"/></a></li>)}</ul>
    </Screen>
  );
}