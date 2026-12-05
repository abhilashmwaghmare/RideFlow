import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface LatLng {
  lat: number;
  lng: number;
}

interface DriverMapProps {
  driverPos: LatLng;
  pickup: LatLng | null;
  dropoff: LatLng | null;
}

export function DriverMap({ driverPos, pickup, dropoff }: DriverMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const groupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [driverPos.lat, driverPos.lng],
      zoom: 13,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      groupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();

    L.circleMarker([driverPos.lat, driverPos.lng], {
      radius: 10,
      color: '#ffffff',
      fillColor: '#0ea5e9',
      fillOpacity: 1,
      weight: 3,
    })
      .bindPopup('Your Current Position (Simulated GPS)')
      .addTo(group);

    if (pickup) {
      L.circleMarker([pickup.lat, pickup.lng], {
        radius: 9,
        color: '#10b981',
        fillColor: '#10b981',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup('Customer Pickup')
        .addTo(group);
    }

    if (dropoff) {
      L.circleMarker([dropoff.lat, dropoff.lng], {
        radius: 9,
        color: '#f43f5e',
        fillColor: '#f43f5e',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup('Customer Dropoff')
        .addTo(group);
    }

    if (pickup && dropoff) {
      L.polyline(
        [
          [driverPos.lat, driverPos.lng],
          [pickup.lat, pickup.lng],
          [dropoff.lat, dropoff.lng],
        ],
        { color: '#38bdf8', weight: 3, dashArray: '8, 8' }
      ).addTo(group);
    }
  }, [driverPos, pickup, dropoff]);

  return (
    <div className="relative h-[380px] w-full overflow-hidden rounded-xl border border-slate-800">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[400]">
        <span className="rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-300 backdrop-blur">
          Simulated GPS Telemetry &amp; Haversine ETA
        </span>
      </div>
    </div>
  );
}
