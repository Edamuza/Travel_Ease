import {photoCredits} from "../photoCredits";
import { CircleUserRound, ExternalLink } from "lucide-react";
import type { AuthUser } from "../../services/api";
import { Screen } from "../components/Chrome";
export default function You({ user }: { user: AuthUser }) {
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
          <dt>Currency</dt>
          <dd>Philippine peso</dd>
        </div>
      </dl>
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