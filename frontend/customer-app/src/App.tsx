import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Car, CheckCheck, LogOut, MapPin, Navigation, Receipt, Star, User, XCircle } from 'lucide-react';
import {
  apiRequest,
  connectLocationSocket,
  connectNotificationSocket,
  type AuthUser,
} from './lib/api';
import { Badge, Button, Card, Input } from './components/ui';
import { RideMap, type LatLngPoint, type NearbyDriverPin } from './components/RideMap';

interface FareEstimateItem {
  vehicleClass: 'ECONOMY' | 'COMFORT' | 'XL';
  currency: string;
  distanceKm: number;
  durationMin: number;
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  surgeMultiplier: number;
  totalFare: number;
  isSimulatedRoute: boolean;
  routingSource: string;
}

interface RideRecord {
  id: string;
  vehicleClass: 'ECONOMY' | 'COMFORT' | 'XL';
  status: string;
  pickupAddress: string;
  pickupLocation: LatLngPoint;
  dropoffAddress: string;
  dropoffLocation: LatLngPoint;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  estimatedFare: number;
  finalFare: number | null;
  currency: string;
  driverName?: string;
  vehicleSummary?: {
    make: string;
    model: string;
    color: string;
    plateNumber: string;
  } | null;
  simulation: { isSimulated: boolean; routingSource: string; note: string };
  createdAt: string;
}

interface PaymentReceipt {
  id: string;
  rideId: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  status: string;
  isSimulatedPayment: boolean;
  receiptNumber: string;
  paidAt: string;
}

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  eventType: string;
  createdAt: string;
}

const PRESET_LOCATIONS = [
  { label: 'MG Road, Bengaluru', lat: 12.9756, lng: 77.6066 },
  { label: 'Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408 },
  { label: 'Koramangala, Bengaluru', lat: 12.9352, lng: 77.6245 },
  { label: 'Cubbon Park, Bengaluru', lat: 12.9763, lng: 77.5929 },
];

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('rf_cust_token'));
  const [user, setUser] = useState<AuthUser | null>(() => {
    const raw = localStorage.getItem('rf_cust_user');
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  });

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('alice@rideflow.dev');
  const [password, setPassword] = useState('RideFlow123!');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Booking & live state
  const [pickupAddress, setPickupAddress] = useState(PRESET_LOCATIONS[0].label);
  const [pickup, setPickup] = useState<LatLngPoint>({
    lat: PRESET_LOCATIONS[0].lat,
    lng: PRESET_LOCATIONS[0].lng,
  });
  const [dropoffAddress, setDropoffAddress] = useState(PRESET_LOCATIONS[2].label);
  const [dropoff, setDropoff] = useState<LatLngPoint>({
    lat: PRESET_LOCATIONS[2].lat,
    lng: PRESET_LOCATIONS[2].lng,
  });
  const [selectionMode, setSelectionMode] = useState<'pickup' | 'dropoff'>('pickup');
  const [vehicleClass, setVehicleClass] = useState<'ECONOMY' | 'COMFORT' | 'XL'>('ECONOMY');

  const [estimates, setEstimates] = useState<FareEstimateItem[]>([]);
  const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriverPin[]>([]);
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [activeDriverPos, setActiveDriverPos] = useState<LatLngPoint | null>(null);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [ratingScore, setRatingScore] = useState(5);
  const [ratingSubmittedFor, setRatingSubmittedFor] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Customer profile (user-service:8002)
  const [showProfile, setShowProfile] = useState(false);
  const [profilePaymentMethod, setProfilePaymentMethod] = useState<'SIMULATED_WALLET' | 'SIMULATED_CARD' | 'CASH'>('SIMULATED_WALLET');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [homeAddress, setHomeAddress] = useState('');

  const activeRide = useMemo(
    () =>
      rides.find((r) =>
        ['REQUESTED', 'MATCHING', 'ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(r.status)
      ) ?? null,
    [rides]
  );

  const latestCompletedRide = useMemo(
    () => rides.find((r) => r.status === 'COMPLETED') ?? null,
    [rides]
  );

  const refreshData = async (authToken: string) => {
    try {
      const [ridesRes, nearbyRes, notifRes, profileRes] = await Promise.all([
        apiRequest<{ rides: RideRecord[] }>('/rides', {}, authToken),
        apiRequest<{ drivers: NearbyDriverPin[] }>(
          `/locations/nearby?lat=${pickup.lat}&lng=${pickup.lng}&radiusKm=8`,
          {},
          authToken
        ),
        apiRequest<{ unreadCount: number; notifications: NotificationItem[] }>(
          '/notifications?limit=10',
          {},
          authToken
        ),
        apiRequest<{
          user: {
            profile: {
              defaultPaymentMethod: 'SIMULATED_WALLET' | 'SIMULATED_CARD' | 'CASH';
              emergencyContactName: string | null;
              emergencyContactPhone: string | null;
              homeAddress: string | null;
            };
          };
        }>('/users/me', {}, authToken).catch(() => null),
      ]);
      setRides(ridesRes.rides);
      setNearbyDrivers(nearbyRes.drivers);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount ?? 0);
      if (profileRes?.user?.profile) {
        setProfilePaymentMethod(profileRes.user.profile.defaultPaymentMethod);
        setEmergencyContactName(profileRes.user.profile.emergencyContactName ?? '');
        setEmergencyContactPhone(profileRes.user.profile.emergencyContactPhone ?? '');
        setHomeAddress(profileRes.user.profile.homeAddress ?? '');
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed loading data');
    }
  };

  const fetchEstimate = async (authToken: string) => {
    try {
      const res = await apiRequest<{ estimates: FareEstimateItem[] }>(
        '/fares/estimate',
        {
          method: 'POST',
          body: JSON.stringify({ pickupLocation: pickup, dropoffLocation: dropoff }),
        },
        authToken
      );
      setEstimates(res.estimates);
    } catch {
      // Ignore transient estimate errors
    }
  };

  useEffect(() => {
    if (!token) return;
    void refreshData(token);
    void fetchEstimate(token);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void fetchEstimate(token);
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  // Fetch digital receipt when a ride completes
  useEffect(() => {
    if (!token || !latestCompletedRide) return;
    apiRequest<{ payment: PaymentReceipt }>(
      `/payments/ride/${latestCompletedRide.id}`,
      {},
      token
    )
      .then((res) => setReceipt(res.payment))
      .catch(() => setReceipt(null));
  }, [token, latestCompletedRide?.id]);

  // Real-time Socket.IO subscriptions (notifications + live driver location)
  useEffect(() => {
    if (!token) return;
    const notifSocket = connectNotificationSocket(token);
    const locSocket = connectLocationSocket(token);

    notifSocket.on('notification', (item: NotificationItem) => {
      setNotifications((prev) => [item, ...prev.slice(0, 14)]);
      setBanner(`${item.title}: ${item.body}`);
      void refreshData(token);
    });

    notifSocket.on('ride:update', () => {
      void refreshData(token);
    });

    notifSocket.on('payment:receipt', () => {
      void refreshData(token);
    });

    locSocket.on('driver:location', (loc: { lat: number; lng: number }) => {
      setActiveDriverPos({ lat: loc.lat, lng: loc.lng });
    });

    if (activeRide) {
      locSocket.emit('ride:subscribe', activeRide.id);
    }

    return () => {
      notifSocket.disconnect();
      locSocket.disconnect();
    };
  }, [token, activeRide?.id]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoading(true);
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register';
      const body =
        authMode === 'login'
          ? { email, password }
          : { email, password, fullName, phone, role: 'customer' };

      const res = await apiRequest<{ user: AuthUser; accessToken: string; refreshToken?: string }>(
        endpoint,
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      localStorage.setItem('rf_cust_token', res.accessToken);
      if (res.refreshToken) localStorage.setItem('rf_cust_refresh', res.refreshToken);
      localStorage.setItem('rf_cust_user', JSON.stringify(res.user));
      setToken(res.accessToken);
      setUser(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    const refreshToken = localStorage.getItem('rf_cust_refresh');
    if (token) {
      await apiRequest(
        '/auth/logout',
        { method: 'POST', body: JSON.stringify(refreshToken ? { refreshToken } : {}) },
        token
      ).catch(() => {});
    }
    localStorage.removeItem('rf_cust_token');
    localStorage.removeItem('rf_cust_refresh');
    localStorage.removeItem('rf_cust_user');
    setToken(null);
    setUser(null);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    try {
      await apiRequest(
        '/users/me',
        {
          method: 'PATCH',
          body: JSON.stringify({
            defaultPaymentMethod: profilePaymentMethod,
            emergencyContactName: emergencyContactName || null,
            emergencyContactPhone: emergencyContactPhone || null,
            homeAddress: homeAddress || null,
          }),
        },
        token
      );
      setBanner('Customer profile saved to PostgreSQL (user-service).');
      setShowProfile(false);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed saving profile');
    }
  };

  const handleMarkAllRead = async () => {
    if (!token) return;
    try {
      await apiRequest('/notifications/read-all', { method: 'PATCH' }, token);
      setUnreadCount(0);
      setBanner('All notifications marked as read.');
    } catch {
      // Ignore transient errors
    }
  };

  const handleRequestRide = async () => {
    if (!token) return;
    setLoading(true);
    setBanner(null);
    try {
      await apiRequest(
        '/rides',
        {
          method: 'POST',
          body: JSON.stringify({
            vehicleClass,
            pickupAddress,
            pickupLocation: pickup,
            dropoffAddress,
            dropoffLocation: dropoff,
          }),
        },
        token
      );
      await refreshData(token);
      setBanner('Ride requested! Searching PostGIS for nearby verified drivers...');
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Could not book ride');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelRide = async (rideId: string) => {
    if (!token) return;
    try {
      await apiRequest(
        `/rides/${rideId}/cancel`,
        { method: 'POST', body: JSON.stringify({ reason: 'Cancelled by customer' }) },
        token
      );
      setActiveDriverPos(null);
      await refreshData(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed to cancel ride');
    }
  };

  const handleRateRide = async (rideId: string) => {
    if (!token) return;
    try {
      await apiRequest(
        `/rides/${rideId}/rate`,
        { method: 'POST', body: JSON.stringify({ score: ratingScore }) },
        token
      );
      setRatingSubmittedFor(rideId);
      setBanner(`Submitted ${ratingScore}-star rating!`);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Rating failed');
    }
  };

  if (!token || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <Card className="w-full max-w-md space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">RideFlow</h1>
              <p className="text-sm text-slate-400">Real-Time Customer Ride Booking</p>
            </div>
            <Badge tone="emerald">Customer App</Badge>
          </div>

          <div className="flex gap-2">
            <Button
              variant={authMode === 'login' ? 'primary' : 'secondary'}
              className="flex-1"
              onClick={() => setAuthMode('login')}
            >
              Sign In
            </Button>
            <Button
              variant={authMode === 'register' ? 'primary' : 'secondary'}
              className="flex-1"
              onClick={() => setAuthMode('register')}
            >
              Register
            </Button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'register' && (
              <>
                <Input
                  placeholder="Full Name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
                <Input
                  placeholder="Phone (+15550001234)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </>
            )}
            <Input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {authError && <p className="text-xs text-rose-400">{authError}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Please wait...' : authMode === 'login' ? 'Sign In' : 'Create Account'}
            </Button>
          </form>

          <div className="rounded-lg bg-slate-950 p-3 text-xs text-slate-400">
            Seeded Demo Customer: <code className="text-emerald-300">alice@rideflow.dev</code> /{' '}
            <code className="text-emerald-300">RideFlow123!</code>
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
            <Car className="h-6 w-6 text-emerald-400" />
            <span className="text-lg font-bold">RideFlow</span>
            <Badge tone="emerald">Customer</Badge>
            <Badge tone="amber">Simulated GPS / Haversine ETA</Badge>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-slate-300 sm:inline">{user.fullName}</span>
            <Button
              variant="secondary"
              className="px-2.5 py-1 text-xs"
              onClick={() => setShowProfile((v) => !v)}
            >
              <User className="h-3.5 w-3.5" /> Profile
            </Button>
            <a href="/driver/" className="text-xs text-slate-400 hover:text-white">
              Driver Portal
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
          <div className="flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-sm text-sky-200">
            <span>{banner}</span>
            <button onClick={() => setBanner(null)} className="text-xs text-sky-400 hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {showProfile && (
          <Card className="space-y-3 border-emerald-500/30">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Customer Profile (user-service)</h2>
              <button
                type="button"
                onClick={() => setShowProfile(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <select
                value={profilePaymentMethod}
                onChange={(e) =>
                  setProfilePaymentMethod(
                    e.target.value as 'SIMULATED_WALLET' | 'SIMULATED_CARD' | 'CASH'
                  )
                }
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="SIMULATED_WALLET">Simulated Wallet</option>
                <option value="SIMULATED_CARD">Simulated Card</option>
                <option value="CASH">Cash</option>
              </select>
              <Input
                placeholder="Emergency Contact Name"
                value={emergencyContactName}
                onChange={(e) => setEmergencyContactName(e.target.value)}
              />
              <Input
                placeholder="Emergency Contact Phone"
                value={emergencyContactPhone}
                onChange={(e) => setEmergencyContactPhone(e.target.value)}
              />
              <div className="flex gap-2">
                <Input
                  placeholder="Home Address"
                  value={homeAddress}
                  onChange={(e) => setHomeAddress(e.target.value)}
                />
                <Button type="submit">Save</Button>
              </div>
            </form>
          </Card>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel: Booking or Active Ride */}
          <div className="space-y-4 lg:col-span-5">
            {activeRide ? (
              <Card className="space-y-4 border-emerald-500/40">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Active Ride</h2>
                  <Badge tone="emerald">{activeRide.status}</Badge>
                </div>
                <div className="space-y-2 text-sm">
                  <p className="flex items-center gap-2 text-slate-300">
                    <MapPin className="h-4 w-4 text-emerald-400" />
                    <span>Pickup: {activeRide.pickupAddress}</span>
                  </p>
                  <p className="flex items-center gap-2 text-slate-300">
                    <Navigation className="h-4 w-4 text-rose-400" />
                    <span>Dropoff: {activeRide.dropoffAddress}</span>
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-950 p-3 text-center text-xs">
                  <div>
                    <div className="text-slate-400">Class</div>
                    <div className="font-semibold text-white">{activeRide.vehicleClass}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Est. Distance</div>
                    <div className="font-semibold text-white">
                      {activeRide.estimatedDistanceKm} km
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Est. Fare</div>
                    <div className="font-semibold text-emerald-400">
                      ${activeRide.estimatedFare.toFixed(2)}
                    </div>
                  </div>
                </div>
                {activeRide.driverName && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-sm">
                    <div className="font-medium text-white">Driver: {activeRide.driverName}</div>
                    {activeRide.vehicleSummary && (
                      <div className="text-xs text-slate-400">
                        {activeRide.vehicleSummary.color} {activeRide.vehicleSummary.make}{' '}
                        {activeRide.vehicleSummary.model} &bull;{' '}
                        {activeRide.vehicleSummary.plateNumber}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <Badge tone="amber">Haversine Simulated Route</Badge>
                  <Button variant="danger" onClick={() => handleCancelRide(activeRide.id)}>
                    <XCircle className="h-4 w-4" /> Cancel Ride
                  </Button>
                </div>
              </Card>
            ) : (
              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Book a Ride</h2>
                  <div className="flex gap-1">
                    <Button
                      variant={selectionMode === 'pickup' ? 'primary' : 'secondary'}
                      className="px-2.5 py-1 text-xs"
                      onClick={() => setSelectionMode('pickup')}
                    >
                      Set Pickup
                    </Button>
                    <Button
                      variant={selectionMode === 'dropoff' ? 'primary' : 'secondary'}
                      className="px-2.5 py-1 text-xs"
                      onClick={() => setSelectionMode('dropoff')}
                    >
                      Set Dropoff
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs text-slate-400">Pickup Address</label>
                  <Input
                    value={pickupAddress}
                    onChange={(e) => setPickupAddress(e.target.value)}
                  />
                  <label className="text-xs text-slate-400">Dropoff Address</label>
                  <Input
                    value={dropoffAddress}
                    onChange={(e) => setDropoffAddress(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {PRESET_LOCATIONS.map((loc) => (
                      <button
                        key={loc.label}
                        type="button"
                        onClick={() => {
                          if (selectionMode === 'pickup') {
                            setPickupAddress(loc.label);
                            setPickup({ lat: loc.lat, lng: loc.lng });
                          } else {
                            setDropoffAddress(loc.label);
                            setDropoff({ lat: loc.lat, lng: loc.lng });
                          }
                        }}
                        className="rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300 hover:border-emerald-500"
                      >
                        {loc.label.split(',')[0]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">
                      Choose Vehicle Class
                    </span>
                    <Badge tone="amber">Simulated Haversine Estimate</Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {estimates.map((est) => (
                      <button
                        key={est.vehicleClass}
                        type="button"
                        onClick={() => setVehicleClass(est.vehicleClass)}
                        className={`rounded-lg border p-2.5 text-left transition ${
                          vehicleClass === est.vehicleClass
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold text-white">{est.vehicleClass}</div>
                        <div className="mt-1 text-base font-bold text-emerald-400">
                          ${est.totalFare.toFixed(2)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {est.distanceKm} km &bull; ~{Math.round(est.durationMin)}m
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <Button className="w-full" onClick={handleRequestRide} disabled={loading}>
                  {loading ? 'Dispatching...' : `Request ${vehicleClass} Ride`}
                </Button>
              </Card>
            )}

            {/* Latest Digital Receipt + Rating */}
            {receipt && latestCompletedRide && (
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Receipt className="h-4 w-4 text-emerald-400" /> Latest Digital Receipt
                  </h3>
                  <Badge tone="sky">Simulated Payment</Badge>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-400">{receipt.receiptNumber}</span>
                  <span className="text-lg font-bold text-emerald-400">
                    {receipt.currency} {receipt.amount.toFixed(2)}
                  </span>
                </div>
                {ratingSubmittedFor !== latestCompletedRide.id && (
                  <div className="flex items-center justify-between border-t border-slate-800 pt-2">
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setRatingScore(s)}
                          className={s <= ratingScore ? 'text-amber-400' : 'text-slate-600'}
                        >
                          <Star className="h-4 w-4 fill-current" />
                        </button>
                      ))}
                    </div>
                    <Button
                      variant="secondary"
                      className="px-3 py-1 text-xs"
                      onClick={() => handleRateRide(latestCompletedRide.id)}
                    >
                      Rate Driver
                    </Button>
                  </div>
                )}
              </Card>
            )}

            {/* Live Push Notifications */}
            <Card className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Bell className="h-4 w-4 text-sky-400" /> Live Notifications
                  {unreadCount > 0 && <Badge tone="sky">{unreadCount} unread</Badge>}
                </h3>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline"
                  >
                    <CheckCheck className="h-3.5 w-3.5" /> Mark all read
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500">No notifications yet.</p>
              ) : (
                <ul className="max-h-40 space-y-2 overflow-y-auto text-xs">
                  {notifications.map((n) => (
                    <li key={n.id} className="rounded-md bg-slate-950 p-2">
                      <div className="font-medium text-slate-200">{n.title}</div>
                      <div className="text-slate-400">{n.body}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* Right Panel: Live Map & Ride History */}
          <div className="space-y-4 lg:col-span-7">
            <RideMap
              pickup={pickup}
              dropoff={dropoff}
              nearbyDrivers={nearbyDrivers}
              activeDriverPos={activeDriverPos}
              selectionMode={selectionMode}
              onMapSelect={(pt) => {
                if (selectionMode === 'pickup') {
                  setPickup(pt);
                  setPickupAddress(`Selected (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`);
                } else {
                  setDropoff(pt);
                  setDropoffAddress(`Selected (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`);
                }
              }}
            />

            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Recent Ride History</h3>
                <span className="text-xs text-slate-400">
                  {nearbyDrivers.length} available driver(s) nearby
                </span>
              </div>
              {rides.length === 0 ? (
                <p className="text-xs text-slate-500">No rides yet. Request your first ride above!</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2">Route</th>
                        <th className="py-2">Class</th>
                        <th className="py-2">Status</th>
                        <th className="py-2 text-right">Fare</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {rides.slice(0, 8).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-2">
                            <div className="font-medium text-slate-200">{r.pickupAddress}</div>
                            <div className="text-slate-400">&rarr; {r.dropoffAddress}</div>
                          </td>
                          <td className="py-2">{r.vehicleClass}</td>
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
      </main>
    </div>
  );
}
