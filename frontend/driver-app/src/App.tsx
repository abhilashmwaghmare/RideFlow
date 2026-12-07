import React, { useEffect, useMemo, useState } from 'react';
import {
  Car,
  CheckCircle2,
  DollarSign,
  LogOut,
  Navigation,
  Power,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiRequest, connectLocationSocket, connectNotificationSocket } from './lib/api';
import { Badge, Button, Card, Input } from './components/ui';
import { DriverMap, type LatLng } from './components/DriverMap';

interface DriverProfile {
  driverId: string;
  fullName: string;
  email: string;
  licenseNumber: string;
  verificationStatus: 'pending' | 'verified' | 'rejected' | 'suspended';
  isOnline: boolean;
  isAvailable: boolean;
  averageRating: number;
  totalCompletedRides: number;
  currentLocation: { lat: number; lng: number; isSimulatedLocation: boolean } | null;
  vehicles: Array<{
    id: string;
    make: string;
    model: string;
    plateNumber: string;
    vehicleClass: string;
    isActive: boolean;
  }>;
}

interface RideOffer {
  offerId: string;
  rideId: string;
  distanceToPickupKm: number;
  estimatedEtaMin: number;
  isSimulatedEta: boolean;
  expiresAt: string;
  pickupAddress: string;
  pickupLocation: LatLng;
  dropoffAddress: string;
  dropoffLocation: LatLng;
  estimatedFare: number;
  vehicleClass: string;
}

interface AssignedRide {
  id: string;
  status: string;
  customerName?: string;
  pickupAddress: string;
  pickupLocation: LatLng;
  dropoffAddress: string;
  dropoffLocation: LatLng;
  estimatedFare: number;
  finalFare: number | null;
  estimatedDistanceKm: number;
}

interface PaymentEntry {
  id: string;
  receiptNumber: string;
  amount: number;
  currency: string;
  status: string;
  paidAt: string;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('rf_drv_token'));
  const [email, setEmail] = useState('driver1@rideflow.dev');
  const [password, setPassword] = useState('RideFlow123!');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [driver, setDriver] = useState<DriverProfile | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [offers, setOffers] = useState<RideOffer[]>([]);
  const [rides, setRides] = useState<AssignedRide[]>([]);
  const [earnings, setEarnings] = useState<PaymentEntry[]>([]);
  const [banner, setBanner] = useState<string | null>(null);

  // Onboarding form
  const [licenseNumber, setLicenseNumber] = useState('RF-DL-2026-8801');
  const [licenseExpiry, setLicenseExpiry] = useState('2030-12-31');
  const [make, setMake] = useState('Toyota');
  const [model, setModel] = useState('Prius');
  const [plateNumber, setPlateNumber] = useState('RF-KA01-9001');
  const [vehicleClass, setVehicleClass] = useState<'ECONOMY' | 'COMFORT' | 'XL'>('ECONOMY');

  const activeRide = useMemo(
    () =>
      rides.find((r) => ['ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(r.status)) ?? null,
    [rides]
  );

  const driverPos: LatLng = driver?.currentLocation
    ? { lat: driver.currentLocation.lat, lng: driver.currentLocation.lng }
    : { lat: 12.9716, lng: 77.5946 };

  const totalEarnings = useMemo(
    () => earnings.reduce((acc, p) => (p.status === 'CAPTURED' ? acc + p.amount : acc), 0),
    [earnings]
  );

  const refreshAll = async (authToken: string) => {
    try {
      const me = await apiRequest<{ driver: DriverProfile }>('/drivers/me', {}, authToken);
      setDriver(me.driver);
      setNeedsOnboarding(false);
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('not onboarded')) {
        setNeedsOnboarding(true);
      }
    }

    try {
      const [offersRes, ridesRes, payRes] = await Promise.all([
        apiRequest<{ offers: RideOffer[] }>('/matching/offers/pending', {}, authToken),
        apiRequest<{ rides: AssignedRide[] }>('/rides', {}, authToken),
        apiRequest<{ payments: PaymentEntry[] }>('/payments/history', {}, authToken),
      ]);
      setOffers(offersRes.offers);
      setRides(ridesRes.rides);
      setEarnings(payRes.payments);
    } catch {
      // Ignore transient refresh errors
    }
  };

  useEffect(() => {
    if (!token) return;
    void refreshAll(token);
    const poll = setInterval(() => void refreshAll(token), 6000);
    return () => clearInterval(poll);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const notifSocket = connectNotificationSocket(token);
    const locSocket = connectLocationSocket(token);

    notifSocket.on('ride:offer', () => {
      setBanner('New incoming ride offer received!');
      void refreshAll(token);
    });
    notifSocket.on('ride:update', () => void refreshAll(token));
    notifSocket.on('payment:receipt', () => void refreshAll(token));
    locSocket.on('driver:location', (loc: { lat: number; lng: number }) => {
      setDriver((prev) =>
        prev
          ? {
              ...prev,
              currentLocation: { lat: loc.lat, lng: loc.lng, isSimulatedLocation: true },
            }
          : prev
      );
    });

    return () => {
      notifSocket.disconnect();
      locSocket.disconnect();
    };
  }, [token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        accessToken: string;
        refreshToken?: string;
        user: { role: string };
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.user.role !== 'driver') {
        throw new Error('This portal is for driver accounts only.');
      }
      localStorage.setItem('rf_drv_token', res.accessToken);
      if (res.refreshToken) localStorage.setItem('rf_drv_refresh', res.refreshToken);
      setToken(res.accessToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('rf_drv_token');
    localStorage.removeItem('rf_drv_refresh');
    setToken(null);
    setDriver(null);
  };

  const handleOnboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    try {
      await apiRequest(
        '/drivers/onboard',
        {
          method: 'POST',
          body: JSON.stringify({
            licenseNumber,
            licenseExpiry,
            vehicle: {
              make,
              model,
              year: 2024,
              color: 'Silver',
              plateNumber,
              vehicleClass,
              capacity: 4,
            },
          }),
        },
        token
      );
      setBanner('Driver profile submitted! Waiting for Admin verification.');
      await refreshAll(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Onboarding failed');
    }
  };

  const handleToggleOnline = async () => {
    if (!token || !driver) return;
    try {
      const res = await apiRequest<{ driver: DriverProfile }>(
        '/drivers/me/status',
        {
          method: 'PATCH',
          body: JSON.stringify({
            isOnline: !driver.isOnline,
            isAvailable: !driver.isOnline,
            lat: driverPos.lat,
            lng: driverPos.lng,
            isSimulatedLocation: true,
          }),
        },
        token
      );
      setDriver(res.driver);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Could not change status');
    }
  };

  const handleOfferDecision = async (offerId: string, decision: 'ACCEPT' | 'DECLINE') => {
    if (!token) return;
    try {
      await apiRequest(
        `/matching/offers/${offerId}/respond`,
        { method: 'POST', body: JSON.stringify({ decision }) },
        token
      );
      setBanner(decision === 'ACCEPT' ? 'Ride accepted! Proceed to pickup.' : 'Offer declined.');
      await refreshAll(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Offer response failed');
    }
  };

  const handleAdvanceStatus = async (
    rideId: string,
    status: 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED'
  ) => {
    if (!token) return;
    try {
      await apiRequest(
        `/rides/${rideId}/status`,
        { method: 'PATCH', body: JSON.stringify({ status }) },
        token
      );
      setBanner(`Trip updated to ${status}`);
      await refreshAll(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const handlePushSimulatedGps = async () => {
    if (!token) return;
    const target =
      activeRide?.status === 'ACCEPTED'
        ? activeRide.pickupLocation
        : activeRide?.status === 'IN_PROGRESS'
          ? activeRide.dropoffLocation
          : null;

    const nextLat = target
      ? Number((driverPos.lat + (target.lat - driverPos.lat) * 0.35).toFixed(6))
      : Number((driverPos.lat + (Math.random() - 0.5) * 0.002).toFixed(6));
    const nextLng = target
      ? Number((driverPos.lng + (target.lng - driverPos.lng) * 0.35).toFixed(6))
      : Number((driverPos.lng + (Math.random() - 0.5) * 0.002).toFixed(6));

    try {
      await apiRequest(
        '/locations/update',
        {
          method: 'POST',
          body: JSON.stringify({
            lat: nextLat,
            lng: nextLng,
            speedKmh: 26,
            headingDeg: 90,
            isSimulatedLocation: true,
            rideId: activeRide?.id ?? null,
          }),
        },
        token
      );
      setDriver((prev) =>
        prev
          ? {
              ...prev,
              currentLocation: { lat: nextLat, lng: nextLng, isSimulatedLocation: true },
            }
          : prev
      );
      setBanner(`Pushed simulated GPS (${nextLat}, ${nextLng}) to Redis GEO + PostGIS + Socket.IO`);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'GPS update failed');
    }
  };

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <Card className="w-full max-w-md space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-white">RideFlow Driver</h1>
              <p className="text-sm text-slate-400">Partner Dispatch &amp; Trip Console</p>
            </div>
            <Badge tone="sky">Driver App</Badge>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Driver Email"
              required
            />
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              required
            />
            {authError && <p className="text-xs text-rose-400">{authError}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing In...' : 'Sign In as Driver'}
            </Button>
          </form>
          <div className="rounded-lg bg-slate-950 p-3 text-xs text-slate-400">
            Seeded Verified Driver: <code className="text-sky-300">driver1@rideflow.dev</code> /{' '}
            <code className="text-sky-300">RideFlow123!</code>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <Car className="h-6 w-6 text-sky-400" />
            <span className="text-lg font-bold">RideFlow Driver</span>
            {driver && (
              <Badge tone={driver.verificationStatus === 'verified' ? 'emerald' : 'amber'}>
                <ShieldCheck className="h-3 w-3" /> {driver.verificationStatus}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-3">
            <a href="/" className="text-xs text-slate-400 hover:text-white">
              Customer App
            </a>
            <a href="/admin/" className="text-xs text-slate-400 hover:text-white">
              Admin
            </a>
            <Button variant="ghost" onClick={handleLogout}>
              <LogOut className="h-4 w-4" /> Sign Out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-4">
        {banner && (
          <div className="flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm text-sky-200">
            <span>{banner}</span>
            <button onClick={() => setBanner(null)} className="text-xs text-sky-400 hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {needsOnboarding ? (
          <Card className="mx-auto max-w-lg space-y-4">
            <h2 className="text-lg font-semibold">Complete Driver Onboarding</h2>
            <form onSubmit={handleOnboard} className="space-y-3">
              <Input
                value={licenseNumber}
                onChange={(e) => setLicenseNumber(e.target.value)}
                placeholder="Driver License Number"
              />
              <Input
                value={licenseExpiry}
                onChange={(e) => setLicenseExpiry(e.target.value)}
                placeholder="Expiry YYYY-MM-DD"
              />
              <div className="grid grid-cols-2 gap-2">
                <Input value={make} onChange={(e) => setMake(e.target.value)} placeholder="Make" />
                <Input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Model"
                />
              </div>
              <Input
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                placeholder="Plate Number"
              />
              <select
                value={vehicleClass}
                onChange={(e) => setVehicleClass(e.target.value as 'ECONOMY' | 'COMFORT' | 'XL')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="ECONOMY">ECONOMY</option>
                <option value="COMFORT">COMFORT</option>
                <option value="XL">XL</option>
              </select>
              <Button type="submit" className="w-full">
                Submit for Admin Verification
              </Button>
            </form>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              {/* Driver Availability & Stats */}
              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold">{driver?.fullName ?? 'Driver'}</h2>
                    <p className="text-xs text-slate-400">
                      Rating: {driver?.averageRating.toFixed(2) ?? '5.00'} &bull; Completed:{' '}
                      {driver?.totalCompletedRides ?? 0}
                    </p>
                  </div>
                  <Button
                    variant={driver?.isOnline ? 'danger' : 'primary'}
                    onClick={handleToggleOnline}
                  >
                    <Power className="h-4 w-4" />
                    {driver?.isOnline ? 'Go Offline' : 'Go Online'}
                  </Button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Badge tone={driver?.isOnline ? 'emerald' : 'slate'}>
                    {driver?.isOnline ? 'ONLINE' : 'OFFLINE'}
                  </Badge>
                  <Badge tone={driver?.isAvailable ? 'sky' : 'amber'}>
                    {driver?.isAvailable ? 'AVAILABLE FOR OFFERS' : 'BUSY / UNAVAILABLE'}
                  </Badge>
                </div>

                <Button variant="secondary" className="w-full" onClick={handlePushSimulatedGps}>
                  <Navigation className="h-4 w-4" /> Push Simulated GPS Step
                </Button>
              </Card>

              {/* Incoming Ride Offers */}
              {offers.length > 0 && (
                <Card className="space-y-3 border-amber-500/50 bg-amber-950/20">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-amber-300">Incoming Ride Offer</h3>
                    <Badge tone="amber">Simulated Haversine ETA</Badge>
                  </div>
                  {offers.map((offer) => (
                    <div key={offer.offerId} className="space-y-2 rounded-lg bg-slate-950 p-3 text-sm">
                      <div className="font-medium text-white">Pickup: {offer.pickupAddress}</div>
                      <div className="text-xs text-slate-400">Dropoff: {offer.dropoffAddress}</div>
                      <div className="flex items-center justify-between text-xs text-slate-300">
                        <span>
                          {offer.distanceToPickupKm} km away (~{Math.round(offer.estimatedEtaMin)}m)
                        </span>
                        <span className="font-bold text-emerald-400">
                          ${offer.estimatedFare.toFixed(2)} ({offer.vehicleClass})
                        </span>
                      </div>
                      <div className="flex gap-2 pt-2">
                        <Button
                          className="flex-1"
                          onClick={() => handleOfferDecision(offer.offerId, 'ACCEPT')}
                        >
                          <CheckCircle2 className="h-4 w-4" /> Accept
                        </Button>
                        <Button
                          variant="danger"
                          className="flex-1"
                          onClick={() => handleOfferDecision(offer.offerId, 'DECLINE')}
                        >
                          <XCircle className="h-4 w-4" /> Decline
                        </Button>
                      </div>
                    </div>
                  ))}
                </Card>
              )}

              {/* Active Trip Control */}
              {activeRide && (
                <Card className="space-y-3 border-emerald-500/40">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">Active Trip</h3>
                    <Badge tone="emerald">{activeRide.status}</Badge>
                  </div>
                  <div className="space-y-1 text-xs text-slate-300">
                    <div>Customer: {activeRide.customerName ?? 'Rider'}</div>
                    <div>Pickup: {activeRide.pickupAddress}</div>
                    <div>Dropoff: {activeRide.dropoffAddress}</div>
                    <div>
                      Est. Fare: <strong className="text-emerald-400">${activeRide.estimatedFare.toFixed(2)}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {activeRide.status === 'ACCEPTED' && (
                      <Button
                        className="w-full"
                        onClick={() => handleAdvanceStatus(activeRide.id, 'DRIVER_ARRIVED')}
                      >
                        Mark Arrived at Pickup
                      </Button>
                    )}
                    {activeRide.status === 'DRIVER_ARRIVED' && (
                      <Button
                        className="w-full"
                        onClick={() => handleAdvanceStatus(activeRide.id, 'IN_PROGRESS')}
                      >
                        Start Trip
                      </Button>
                    )}
                    {activeRide.status === 'IN_PROGRESS' && (
                      <Button
                        className="w-full"
                        onClick={() => handleAdvanceStatus(activeRide.id, 'COMPLETED')}
                      >
                        Complete Trip &amp; Capture Simulated Fare
                      </Button>
                    )}
                  </div>
                </Card>
              )}

              {/* Earnings Summary */}
              <Card className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <DollarSign className="h-4 w-4 text-emerald-400" /> Simulated Earnings
                  </h3>
                  <span className="text-lg font-bold text-emerald-400">
                    ${totalEarnings.toFixed(2)}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {earnings.length} recorded digital receipt(s) from PostgreSQL payments.
                </p>
              </Card>
            </div>

            <div className="space-y-4 lg:col-span-7">
              <DriverMap
                driverPos={driverPos}
                pickup={activeRide?.pickupLocation ?? offers[0]?.pickupLocation ?? null}
                dropoff={activeRide?.dropoffLocation ?? offers[0]?.dropoffLocation ?? null}
              />

              <Card className="space-y-3">
                <h3 className="text-sm font-semibold">Assigned Trips History</h3>
                {rides.length === 0 ? (
                  <p className="text-xs text-slate-500">No assigned trips yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2">Route</th>
                          <th className="py-2">Status</th>
                          <th className="py-2 text-right">Fare</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {rides.slice(0, 8).map((r) => (
                          <tr key={r.id}>
                            <td className="py-2 pr-2">
                              <div>{r.pickupAddress}</div>
                              <div className="text-slate-400">&rarr; {r.dropoffAddress}</div>
                            </td>
                            <td className="py-2">
                              <Badge tone={r.status === 'COMPLETED' ? 'emerald' : 'slate'}>
                                {r.status}
                              </Badge>
                            </td>
                            <td className="py-2 text-right font-semibold text-emerald-400">
                              ${(r.finalFare ?? r.estimatedFare).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
