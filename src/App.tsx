import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import NavBar from "./components/NavBar";
import Toaster from "./components/Toaster";
import OfflineBar from "./components/OfflineBar";
import EmptyState from "./components/EmptyState";
import Discover from "./pages/Discover";
import PlaceDetail from "./pages/PlaceDetail";
import Saved from "./pages/Saved";
import ListDetail from "./pages/ListDetail";
import SharedList from "./pages/SharedList";
import CollectionPage from "./pages/CollectionPage";
import Me from "./pages/Me";
import PlanPage from "./pages/PlanPage";
import VotePage from "./pages/VotePage";

// Leaflet is the heaviest dependency; only load it when the map is opened.
const MapPage = lazy(() => import("./pages/MapPage"));
// Social pages pull in Firebase on demand.
const Parties = lazy(() => import("./pages/Parties"));
const PartyDetail = lazy(() => import("./pages/PartyDetail"));
const AddFriend = lazy(() => import("./pages/AddFriend"));
const FriendsPlaces = lazy(() => import("./pages/FriendsPlaces"));
const FriendChat = lazy(() => import("./pages/FriendChat"));
const Admin = lazy(() => import("./pages/Admin"));
const GroupPage = lazy(() => import("./pages/GroupPage"));
const SplitPage = lazy(() => import("./pages/SplitPage"));
const FriendProfile = lazy(() => import("./pages/FriendsPlaces").then((m) => ({ default: m.FriendProfile })));
const pageFallback = <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;

export default function App() {
  const location = useLocation();
  return (
    <div className="mx-auto min-h-screen max-w-lg">
      {/* Keyed by path so each screen eases in. The map is full-screen fixed,
          which a transformed parent would break, so it skips the animation. */}
      <div key={location.pathname} className={location.pathname === "/map" ? "" : "animate-page-in"}>
      <Routes location={location}>
        <Route path="/" element={<Discover />} />
        <Route
          path="/map"
          element={
            <Suspense fallback={<div className="skeleton fixed inset-0" />}>
              <MapPage />
            </Suspense>
          }
        />
        <Route path="/place/:id" element={<PlaceDetail />} />
        <Route path="/collection/:id" element={<CollectionPage />} />
        <Route path="/saved" element={<Saved />} />
        <Route path="/lists/:id" element={<ListDetail />} />
        <Route path="/shared" element={<SharedList />} />
        <Route path="/me" element={<Me />} />
        <Route path="/plans/:id" element={<PlanPage />} />
        <Route path="/vote" element={<VotePage />} />
        <Route path="/parties" element={<Suspense fallback={pageFallback}><Parties /></Suspense>} />
        <Route path="/party/:id" element={<Suspense fallback={pageFallback}><PartyDetail /></Suspense>} />
        <Route path="/friends/places" element={<Suspense fallback={pageFallback}><FriendsPlaces /></Suspense>} />
        <Route path="/friend/:uid" element={<Suspense fallback={pageFallback}><FriendProfile /></Suspense>} />
        <Route path="/chat/:uid" element={<Suspense fallback={pageFallback}><FriendChat /></Suspense>} />
        <Route path="/group/:id" element={<Suspense fallback={pageFallback}><GroupPage /></Suspense>} />
        <Route path="/split" element={<Navigate to="/split/me/new" replace />} />
        <Route path="/split/:groupId/:billId" element={<Suspense fallback={pageFallback}><SplitPage /></Suspense>} />
        <Route path="/admin" element={<Suspense fallback={pageFallback}><Admin /></Suspense>} />
        <Route path="/add/:handle" element={<Suspense fallback={pageFallback}><AddFriend /></Suspense>} />
        <Route path="*" element={<EmptyState icon="compass" title="Page not found" message="That link doesn't go anywhere." />} />
      </Routes>
      </div>
      <NavBar />
      <OfflineBar />
      <Toaster />
    </div>
  );
}
