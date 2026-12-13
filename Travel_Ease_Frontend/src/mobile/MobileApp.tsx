import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import { Failure, Loading, Tabs } from "./components/Chrome";
import { MoneyContext, useTravelerMoney } from "./hooks/useMoney";
import { useDemoTraveler } from "./hooks/data";
import Navigation from "./components/Navigation";
import { OfflineBanner, isOfflineError } from "./components/Offline";
import { useIsOffline, useIsServerUnreachable } from "./offline";
import { TripToast } from "./components/TripSheets";
import Explore from "./screens/Explore";
import You from "./screens/You";
import "./styles/mobile.css";
import "./ai/ask.css";

const Ask = lazy(() => import("./ai/Ask"));
const MapScreen = lazy(() => import("./screens/MapScreen"));
const Detail = lazy(() => import("./screens/Detail"));
const Trips = lazy(() => import("./screens/Trips"));
const PlanDetail = lazy(() => import("./screens/PlanDetail"));
const NewPlan = lazy(() => import("./screens/NewPlan"));
const AddActivity = lazy(() => import("./screens/AddActivity"));
const Generate = lazy(() => import("./screens/Generate"));
const TripPlanner = lazy(() => import("./planner/TripPlanner"));
const NewTripFlow = lazy(() => import("./planner/NewTripFlow"));

export const FIRST_LAUNCH_OFFLINE =
  "Connect to the internet to set up TravelEase the first time. After that, saved trips work offline.";

export default function MobileApp() {
  // A Traveler restored from the phone keeps the app open even when the
  // refresh of their session fails: saved trips do not wait on the server.
  const session = useDemoTraveler();
  const money = useTravelerMoney(session.data);
  const offline = useIsOffline();
  const unreachable = useIsServerUnreachable();
  const location = useLocation();
  const action = useNavigationType();
  useEffect(()=>{
    const title = document.title;
    document.title="TravelEase";
    return ()=>{document.title=title};
  },[]);
  return (
    <div className="te-app">
      {/* Until a Traveler is known nothing is saved to speak of, so the
          capsule leaves the explaining to the screen below. */}
      <OfflineBanner quiet={!session.data} />
      {!session.data ? (
        session.isError ? (
          // The first launch needs the server once; nothing is on the phone yet.
          offline || isOfflineError(session.error) ? (
            <Failure retry={session.refetch} offline>
              {FIRST_LAUNCH_OFFLINE}
            </Failure>
          ) : (
            <Failure retry={session.refetch}>
              {unreachable
                ? "Can’t reach TravelEase right now. Try again in a moment."
                : "Can’t start TravelEase. Check your connection or try again when the demo is available."}
            </Failure>
          )
        ) : (
          <Loading />
        )
      ) : (
        <MoneyContext.Provider value={money}>
          <Navigation path={location.pathname} pushed={!!location.state?.pushed} action={action}>
          <Suspense fallback={<Loading />}>
            <Routes key={location.pathname}>
              <Route path="/" element={<Explore />} />
              <Route path="/businesses" element={<Navigate to="/" replace />} />
              <Route
                path="/businesses/my"
                element={<Navigate to="/" replace />}
              />
              <Route
                path="/businesses/onboarding"
                element={<Navigate to="/" replace />}
              />
              <Route path="/businesses/:id" element={<Detail />} />
              <Route path="/business/:id" element={<Detail />} />
              <Route path="/businesses/:id/add" element={<AddActivity />} />
              <Route path="/map" element={<MapScreen />} />
              <Route path="/trips" element={<Trips />} />
              <Route path="/trips/new" element={<NewTripFlow />} />
              <Route path="/trips/new/simple" element={<NewPlan />} />
              <Route path="/trips/:id" element={<TripPlanner />} />
              <Route path="/trips/:id/plan" element={<TripPlanner />} />
              <Route path="/trips/:id/list" element={<PlanDetail />} />
              <Route path="/pick" element={<Explore />} />
              <Route path="/ask" element={<Ask />} />
              <Route path="/generate" element={<Generate />} />
              <Route path="/you" element={<You user={session.data} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
          </Navigation>
          <Tabs />
          <TripToast />
        </MoneyContext.Provider>
      )}
    </div>
  );
}