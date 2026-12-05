import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface NearbyDriverPin {
  driverId: string;
  lat: number;
  lng: number;
  isSimulatedLocation?: boolean;
}

interface RideMapProps {
  pickup: LatLngPoint;
  dropoff: LatLngPoint;
  nearbyDrivers: NearbyDriverPin[];
  activeDriverPos: LatLngPoint | null;
  selectionMode: 'pickup' | 'dropoff';
  onMapSelect: (point: LatLngPoint) => void;
}

export function RideMap({
  pickup,
  dropoff,
  nearbyDrivers,
  activeDriverPos,
  selectionMode,
  onMapSelect,
}: RideMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const modeRef = useRef(selectionMode);
  const callbackRef = useRef(onMapSelect);

  modeRef.current = selectionMode;
  callbackRef.current = onMapSelect;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [pickup.lat, pickup.lng],
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('click', (ev: L.LeafletMouseEvent) => {
      callbackRef.current({
        lat: Number(ev.latlng.lat.toFixed(6)),
        lng: Number(ev.latlng.lng.toFixed(6)),
      });
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // Pickup marker (emerald)
    L.circleMarker([pickup.lat, pickup.lng], {
      radius: 9,
      color: '#10b981',
      fillColor: '#10b981',
      fillOpacity: 0.9,
      weight: 3,
    })
      .bindPopup('Pickup Location')
      .addTo(group);

    // Dropoff marker (rose)
    L.circleMarker([dropoff.lat, dropoff.lng], {
      radius: 9,
      color: '#f43f5e',
      fillColor: '#f43f5e',
      fillOpacity: 0.9,
      weight: 3,
    })
      .bindPopup('Dropoff Location')
      .addTo(group);

    // Straight-line Haversine route visual guide (dashed)
    L.polyline(
      [
        [pickup.lat, pickup.lng],
        [dropoff.lat, dropoff.lng],
      ],
      {
        color: '#38bdf8',
        weight: 3,
        dashArray: '8, 8',
        opacity: 0.85,
      }
    ).addTo(group);

    // Nearby drivers
    for (const d of nearbyDrivers) {
      L.circleMarker([d.lat, d.lng], {
        radius: 6,
        color: '#f59e0b',
        fillColor: '#fbbf24',
        fillOpacity: 0.85,
        weight: 2,
      })
        .bindPopup(
          `Driver ${d.driverId.slice(0, 8)} ${d.isSimulatedLocation !== false ? '(Simulated GPS)' : ''}`
        )
        .addTo(group);
    }

    // Active assigned driver (pulsing sky blue)
    if (activeDriverPos) {
      L.circleMarker([activeDriverPos.lat, activeDriverPos.lng], {
        radius: 10,
        color: '#ffffff',
        fillColor: '#0ea5e9',
        fillOpacity: 1,
        weight: 3,
      })
        .bindPopup('Your Assigned Driver (Live GPS)')
        .addTo(group);
    }
  }, [pickup, dropoff, nearbyDrivers, activeDriverPos]);

  return (
    <div className="relative h-[420px] w-full overflow-hidden rounded-xl border border-slate-800">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap gap-2">
        <span className="rounded-md bg-slate-950/90 px-2.5 py-1 text-xs text-slate-200 shadow">
          Click map to set: <strong className="text-emerald-400">{selectionMode.toUpperCase()}</strong>
        </span>
        <span className="rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-300 backdrop-blur">
          Simulated GPS &amp; Haversine Path
        </span>
      </div>
    </div>
  );
}
