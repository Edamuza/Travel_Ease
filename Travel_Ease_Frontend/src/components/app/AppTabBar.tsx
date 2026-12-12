import { NavLink } from "react-router-dom";
import { Compass, Store, Map as MapIcon } from "lucide-react";

const tabs = [
  { to: "/", label: "Explore", Icon: Compass, end: true },
  { to: "/businesses", label: "Businesses", Icon: Store, end: false },
  { to: "/map", label: "Map", Icon: MapIcon, end: false },
] as const;

/** Bottom tab bar for the mobile app build. */
export default function AppTabBar(): React.ReactElement {
  return (
    <nav
      aria-label="App tabs"
      className="fixed inset-x-0 bottom-0 z-[1000] border-t border-gray-200 bg-white"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="flex">
        {tabs.map(({ to, label, Icon, end }) => (
          <li key={to} className="flex-1">
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 py-2 text-xs font-medium ${
                  isActive ? "text-primary-red" : "text-gray-500"
                }`
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
