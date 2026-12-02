import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../convex/_generated/api';
import { Id } from '../convex/_generated/dataModel';
import { UsernameInput } from './components/UsernameInput';
import { MapView } from './components/MapView';
import { Chat } from './components/Chat';
import { WikivoyageChat } from './components/WikivoyageChat';
import { VideoChat } from './components/VideoChat';
import { LandmarkSearch, type LandmarkTarget } from './components/LandmarkSearch';
import { useGeolocation } from './hooks/useGeolocation';
import { PlaceActionsContext, type Place, type PlaceActionsValue } from './lib/placeActions';

// Do not persist username/userId to localStorage; keep in-memory only

// Build the HTTP Actions origin from the Convex deployment URL.
// Convex serves regular API calls on `*.convex.cloud` and HTTP actions on
// `*.convex.site` (same deployment, different host). Locally (`127.0.0.1`)
// HTTP actions are exposed on the same origin.
function getConvexHttpUrl(path: string): string {
  const base = (import.meta.env.VITE_CONVEX_URL ?? '') as string;
  if (!base) return path;
  const url = base.replace('.convex.cloud', '.convex.site');
  return url.replace(/\/$/, '') + path;
}

// Best-effort: tell the server to delete this user. Used by the explicit
// Logout button (where we can await) AND by `pagehide` (where we must use
// sendBeacon because the page is being torn down).
function beaconDeleteUser(userId: string): void {
  try {
    const url = getConvexHttpUrl('/deleteUser');
    const body = JSON.stringify({ userId });
    // text/plain avoids a CORS preflight for sendBeacon.
    const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
    const ok = navigator.sendBeacon(url, blob);
    if (!ok) {
      // Fallback: fire-and-forget fetch with keepalive.
      void fetch(url, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'text/plain' },
        keepalive: true,
      }).catch(() => {});
    }
  } catch (e) {
    console.error('[beaconDeleteUser] failed', e);
  }
}

// Owns the locations subscription and the browser geolocation state, so
// neither another user's position update nor our own GPS fix re-renders App
// (header, Chat, Wikivoyage, VideoChat) — only the map subtree.
//
// Design note: Convex re-sends the whole group array whenever any member
// moves (it has no delta protocol). Per-user delivery is possible — a
// group-membership query plus one by_user location query per marker, so only
// the mover's query re-runs — but we deliberately don't do it at the current
// scale: each location is ~100–200 bytes, so even a few dozen members is only
// a few KB per update, and the browser cost is already limited because the
// memoized PersonMarker re-renders only the markers whose values changed.
// Revisit if groups grow to hundreds of members and bandwidth becomes a
// concern. (Caveats when doing so: build the membership list from data that
// updateLocation doesn't write — users.lastSeen changes on every update — and
// MeetingPinsLayer still needs all members' locations for distances.)
function LiveMap({
  userId,
  group,
  geoStatusSlot,
  ...rest
}: {
  userId: Id<'users'>;
  group: string | null;
  // Header element the status text is portaled into (null until mounted).
  geoStatusSlot: HTMLElement | null;
} & Omit<ComponentProps<typeof MapView>, 'locations' | 'currentUserId' | 'liveLatitude' | 'liveLongitude'>) {
  const locations =
    useQuery(api.myFunctions.getLocationsForGroup, {
      currentUserId: userId,
      currentUserGroup: group ?? undefined,
    }) ?? EMPTY_LOCATIONS;
  // Sends our position every 5 seconds (throttled) and exposes live coords.
  const { latitude, longitude, error: geoError, waitingForFix } = useGeolocation(userId, 5);

  return (
    <>
      {geoStatusSlot &&
        createPortal(
          latitude && longitude ? (
            <span className="text-green-600 dark:text-green-400">
              Location tracking active ({latitude.toFixed(4)}, {longitude.toFixed(4)})
            </span>
          ) : geoError ? (
            <span className="text-red-600 dark:text-red-400">Location error: {geoError}</span>
          ) : waitingForFix ? (
            <span className="text-amber-600 dark:text-amber-400">
              Waiting for location… (this can take a while without GPS or Wi-Fi)
            </span>
          ) : (
            <span>Requesting location access...</span>
          ),
          geoStatusSlot,
        )}
      <MapView
        locations={locations}
        currentUserId={userId}
        liveLatitude={latitude}
        liveLongitude={longitude}
        {...rest}
      />
    </>
  );
}

const EMPTY_LOCATIONS: ComponentProps<typeof MapView>['locations'] = [];

export default function App() {
  const [userId, setUserId] = useState<Id<'users'> | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [landmark, setLandmark] = useState<LandmarkTarget | null>(null);

  const createUser = useMutation(api.myFunctions.createUser);
  const deleteUser = useMutation(api.myFunctions.deleteUser);
  const users = useQuery(api.myFunctions.getUsers, {}) ?? [];
  const pins =
    useQuery(api.myFunctions.getPinsForGroup, {
      currentUserGroup: group ?? undefined,
    }) ?? [];
  const addPin = useMutation(api.myFunctions.addPin);
  const removePin = useMutation(api.myFunctions.removePin);
  const sendMessage = useMutation(api.myFunctions.sendMessage);

  const placeActions = useMemo<PlaceActionsValue | null>(() => {
    if (!userId) return null;
    return {
      setMeetingPoint: async (place) => {
        await addPin({ userId, place });
      },
      // Broadcast to the user's group (sendMessage falls back to user.group).
      sharePlace: async (place) => {
        await sendMessage({ userId, text: `📍 ${place.name}`, place });
      },
      removePin: async (pinId) => {
        await removePin({ userId, pinId });
      },
    };
  }, [userId, addPin, removePin, sendMessage]);

  const showPlace = (place: Place) => {
    setLandmark({
      latitude: place.latitude,
      longitude: place.longitude,
      displayName: place.name,
      key: Date.now(),
    });
  };

  // Header element that LiveMap portals the geolocation status into.
  const [geoStatusSlot, setGeoStatusSlot] = useState<HTMLDivElement | null>(null);

  // When the tab/browser is closed (or the user navigates away), fire a
  // beacon to delete the user. `pagehide` is more reliable than
  // `beforeunload` on mobile Safari / when the page is bfcached.
  useEffect(() => {
    if (!userId) return;
    const handler = () => {
      beaconDeleteUser(userId);
    };
    window.addEventListener('pagehide', handler);
    return () => {
      window.removeEventListener('pagehide', handler);
    };
  }, [userId]);

  const handleUsernameSubmit = async (newUsername: string, newGroup?: string) => {
    try {
      const newUserId = await createUser({ username: newUsername, group: newGroup });
      setUsername(newUsername);
      setGroup(newGroup ?? null);
      setUserId(newUserId);
    } catch (error) {
      console.error('Failed to create user:', error);
      throw error;
    }
  };

  const handleLogout = () => {
    const idToDelete = userId;
    // Optimistically clear local state so the UI returns to the login screen
    // immediately; the server delete continues in the background.
    setUsername(null);
    setUserId(null);
    setGroup(null);
    if (idToDelete) {
      void deleteUser({ userId: idToDelete }).catch((err) => {
        console.error('[handleLogout] deleteUser failed', err);
      });
    }
  };

  // Show username input if not logged in
  if (!username || !userId || !placeActions) {
    return <UsernameInput onSubmit={handleUsernameSubmit} />;
  }

  return (
    <PlaceActionsContext.Provider value={placeActions}>
      <div className="h-screen flex flex-col">
        {/* Header */}
        <header className="bg-white dark:bg-slate-800 border-b-2 border-gray-200 dark:border-gray-700 px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <h1 className="text-xl font-bold text-gray-900 dark:text-white">MapChat</h1>
              <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                <span>
                  {users.length} user{users.length !== 1 ? 's' : ''} online
                </span>
              </div>

              {/* Geolocation status (rendered by LiveMap via a portal) */}
              <div ref={setGeoStatusSlot} className="text-xs text-gray-500 dark:text-gray-400" />
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-gray-700 dark:text-gray-300">
                Logged in as <strong>{username}</strong>
              </span>
              <button
                onClick={handleLogout}
                className="bg-red-600 hover:bg-red-700 text-white text-sm px-3 py-1.5 rounded-lg transition-colors"
              >
                Logout
              </button>
            </div>
          </div>
        </header>

        {/* Landmark search: flies the map to the entered place */}
        <LandmarkSearch onLocate={setLandmark} />

        {/* Map */}
        <main className="flex-1 relative">
          <LiveMap userId={userId} group={group} geoStatusSlot={geoStatusSlot} landmark={landmark} pins={pins} />
        </main>

        {/* Chat */}
        <Chat userId={userId} userGroup={group} onShowPlace={showPlace} />

        {/* Wikivoyage search (chat-style) */}
        <WikivoyageChat />

        {/* Video chat (LiveKit) */}
        <VideoChat username={username} group={group} />
      </div>
    </PlaceActionsContext.Provider>
  );
}
