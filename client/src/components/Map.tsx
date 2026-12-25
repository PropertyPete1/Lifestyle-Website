/**
 * GOOGLE MAPS FRONTEND INTEGRATION - ESSENTIAL GUIDE
 *
 * USAGE FROM PARENT COMPONENT:
 * ======
 *
 * const mapRef = useRef<google.maps.Map | null>(null);
 *
 * <MapView
 *   initialCenter={{ lat: 40.7128, lng: -74.0060 }}
 *   initialZoom={15}
 *   onMapReady={(map) => {
 *     mapRef.current = map; // Store to control map from parent anytime, google map itself is in charge of the re-rendering, not react state.
 * </MapView>
 *
 * ======
 * Available Libraries and Core Features:
 * -------------------------------
 * 📍 MARKER (from `marker` library)
 * - Attaches to map using { map, position }
 * new google.maps.marker.AdvancedMarkerElement({
 *   map,
 *   position: { lat: 37.7749, lng: -122.4194 },
 *   title: "San Francisco",
 * });
 *
 * -------------------------------
 * 🏢 PLACES (from `places` library)
 * - Does not attach directly to map; use data with your map manually.
 * const place = new google.maps.places.Place({ id: PLACE_ID });
 * await place.fetchFields({ fields: ["displayName", "location"] });
 * map.setCenter(place.location);
 * new google.maps.marker.AdvancedMarkerElement({ map, position: place.location });
 *
 * -------------------------------
 * 🧭 GEOCODER (from `geocoding` library)
 * - Standalone service; manually apply results to map.
 * const geocoder = new google.maps.Geocoder();
 * geocoder.geocode({ address: "New York" }, (results, status) => {
 *   if (status === "OK" && results[0]) {
 *     map.setCenter(results[0].geometry.location);
 *     new google.maps.marker.AdvancedMarkerElement({
 *       map,
 *       position: results[0].geometry.location,
 *     });
 *   }
 * });
 *
 * -------------------------------
 * 📐 GEOMETRY (from `geometry` library)
 * - Pure utility functions; not attached to map.
 * const dist = google.maps.geometry.spherical.computeDistanceBetween(p1, p2);
 *
 * -------------------------------
 * 🛣️ ROUTES (from `routes` library)
 * - Combines DirectionsService (standalone) + DirectionsRenderer (map-attached)
 * const directionsService = new google.maps.DirectionsService();
 * const directionsRenderer = new google.maps.DirectionsRenderer({ map });
 * directionsService.route(
 *   { origin, destination, travelMode: "DRIVING" },
 *   (res, status) => status === "OK" && directionsRenderer.setDirections(res)
 * );
 *
 * -------------------------------
 * 🌦️ MAP LAYERS (attach directly to map)
 * - new google.maps.TrafficLayer().setMap(map);
 * - new google.maps.TransitLayer().setMap(map);
 * - new google.maps.BicyclingLayer().setMap(map);
 *
 * -------------------------------
 * ✅ SUMMARY
 * - “map-attached” → AdvancedMarkerElement, DirectionsRenderer, Layers.
 * - “standalone” → Geocoder, DirectionsService, DistanceMatrixService, ElevationService.
 * - “data-only” → Place, Geometry utilities.
 */

/// <reference types="@types/google.maps" />

import { useEffect, useRef } from "react";
import { usePersistFn } from "@/hooks/usePersistFn";
import { cn } from "@/lib/utils";

declare global {
  interface Window {
    google?: typeof google;
  }
}

const API_KEY = import.meta.env.VITE_FRONTEND_FORGE_API_KEY;
const FORGE_BASE_URL =
  import.meta.env.VITE_FRONTEND_FORGE_API_URL ||
  "https://forge.butterfly-effect.dev";
const MAPS_PROXY_URL = `${FORGE_BASE_URL}/v1/maps/proxy`;

// Load the Google Maps JS API exactly once. Resolves when ready; rejects (so
// callers can render a fallback) if the key is missing or the script fails.
let mapScriptPromise: Promise<void> | null = null;

function loadMapScript(): Promise<void> {
  if (typeof window !== "undefined" && window.google?.maps) return Promise.resolve();
  if (mapScriptPromise) return mapScriptPromise;

  mapScriptPromise = new Promise<void>((resolve, reject) => {
    if (!API_KEY) {
      reject(new Error("Google Maps API key (VITE_FRONTEND_FORGE_API_KEY) is not configured"));
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>("script[data-google-maps]");
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Maps script")));
      return;
    }
    const script = document.createElement("script");
    script.src = `${MAPS_PROXY_URL}/maps/api/js?key=${API_KEY}&v=weekly&libraries=marker,places,geocoding,geometry&loading=async`;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.dataset.googleMaps = "true";
    script.onload = () => resolve();
    script.onerror = () => {
      mapScriptPromise = null; // allow a later retry
      reject(new Error("Failed to load Google Maps script"));
    };
    document.head.appendChild(script);
  });
  return mapScriptPromise;
}

/**
 * The script is requested with `loading=async`, so its load event fires a moment
 * before the map classes exist (measured on the live site: `google.maps.Map` and
 * `importLibrary` are both undefined at load and appear about 50 ms later).
 * Without this wait `new google.maps.Map` throws on every cold load and the
 * page shows its fallback. Waits for the map and marker classes, up to a limit.
 */
const LIBRARIES_TIMEOUT_MS = 7000;

async function ensureMapLibraries(): Promise<void> {
  const started = Date.now();
  let asked = false;
  for (;;) {
    const maps = window.google?.maps;
    if (maps && !asked && typeof maps.importLibrary === "function") {
      asked = true;
      await Promise.all([maps.importLibrary("maps"), maps.importLibrary("marker")]);
      continue;
    }
    if (typeof maps?.Map === "function" && maps.marker?.AdvancedMarkerElement) return;
    if (Date.now() - started > LIBRARIES_TIMEOUT_MS) throw new Error("Google Maps library unavailable");
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }
}

interface MapViewProps {
  className?: string;
  initialCenter?: google.maps.LatLngLiteral;
  initialZoom?: number;
  onMapReady?: (map: google.maps.Map) => void;
  /** Called if the map can't load or tiles never render, so the caller can show a fallback. */
  onUnavailable?: (reason: string) => void;
}

/** How long to wait for tiles before treating the map as unavailable. */
const TILES_TIMEOUT_MS = 8000;

export function MapView({
  className,
  initialCenter = { lat: 37.7749, lng: -122.4194 },
  initialZoom = 12,
  onMapReady,
  onUnavailable,
}: MapViewProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);

  const init = usePersistFn(async () => {
    // Arm the fallback FIRST, independent of everything below. It fires unless
    // real tiles actually render — no matter the failure mode (script never
    // loads, map constructor throws, container missing, or tiles never paint).
    // The caller then shows its own fallback UI.
    let settled = false;
    const showFallback = (reason: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      onUnavailable?.(reason);
    };
    const timer = window.setTimeout(
      () => showFallback("Map tiles did not render"),
      TILES_TIMEOUT_MS
    );

    try {
      await loadMapScript();
      await ensureMapLibraries();
      if (settled) return; // timed out while the script was loading
      if (!mapContainer.current) {
        showFallback("Map container unavailable");
        return;
      }
      map.current = new window.google.maps.Map(mapContainer.current, {
        zoom: initialZoom,
        center: initialCenter,
        mapTypeControl: true,
        fullscreenControl: true,
        zoomControl: true,
        streetViewControl: true,
        mapId: "DEMO_MAP_ID",
      });
      // Success is confirmed only when tiles actually paint.
      window.google.maps.event.addListenerOnce(map.current, "tilesloaded", () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        onMapReady?.(map.current!);
      });
    } catch (err) {
      showFallback(err instanceof Error ? err.message : "Map failed to initialize");
    }
  });

  useEffect(() => {
    init();
  }, [init]);

  return (
    <div ref={mapContainer} className={cn("w-full h-[500px]", className)} />
  );
}
