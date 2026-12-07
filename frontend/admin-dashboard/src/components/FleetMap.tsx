import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface FleetDriverMarker {
  driverId: string;
  fullName: string;
  isOnline: boolean;
  isAvailable: boolean;
  lat: number;
  lng: number;
  speedKmh?: number;
  plateNumber?: string;
  vehicleClass?: string;
  isSimulatedLocation: boolean;
}

export interface HeatmapPoint {
  rideId: string;
  lat: number;
  lng: number;
  status: string;
  vehicleClass: string;
}

export function FleetMap({
  drivers,
  heatmapPoints = [],
  showHeatmap = false,
}: {
  drivers: FleetDriverMarker[];
  heatmapPoints?: HeatmapPoint[];
  showHeatmap?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const groupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [12.9716, 77.5946],
      zoom: 12,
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

    if (showHeatmap) {
      for (const pt of heatmapPoints) {
        L.circle([pt.lat, pt.lng], {
          radius: 350,
          color: '#a855f7',
          fillColor: '#a855f7',
          fillOpacity: 0.22,
          weight: 1,
        })
          .bindPopup(`Pickup Demand (${pt.vehicleClass} &bull; ${pt.status})`)
          .addTo(group);
      }
    }

    for (const d of drivers) {
      const color = !d.isOnline ? '#64748b' : d.isAvailable ? '#10b981' : '#f59e0b';
      L.circleMarker([d.lat, d.lng], {
        radius: 8,
        color: '#ffffff',
        fillColor: color,
        fillOpacity: 0.95,
        weight: 2,
      })
        .bindPopup(
          `<strong>${d.fullName}</strong><br/>${d.plateNumber ?? ''} (${d.vehicleClass ?? ''})<br/>Status: ${
            d.isOnline ? (d.isAvailable ? 'Online & Available' : 'On Trip') : 'Offline'
          }<br/>${d.isSimulatedLocation ? '<em>Simulated GPS</em>' : 'Live GPS'}`
        )
        .addTo(group);
    }
  }, [drivers, heatmapPoints, showHeatmap]);

  return (
    <div className="relative h-[360px] w-full overflow-hidden rounded-xl border border-slate-800">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap gap-2">
        <span className="rounded-md bg-slate-950/90 px-2.5 py-1 text-xs text-slate-200">
          Green: Available &bull; Amber: On Trip &bull; Slate: Offline
          {showHeatmap ? ' • Violet: Pickup Demand' : ''}
        </span>
        <span className="rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-300 backdrop-blur">
          Simulated GPS Fleet Feed
        </span>
      </div>
    </div>
  );
}
