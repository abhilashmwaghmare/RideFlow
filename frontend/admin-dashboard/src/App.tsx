import React, { useEffect, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Car,
  CheckCircle2,
  DollarSign,
  Flame,
  LogOut,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest, connectLocationSocket, connectNotificationSocket } from './lib/api';
import { Badge, Button, Card, Input } from './components/ui';
import { FleetMap, type FleetDriverMarker, type HeatmapPoint } from './components/FleetMap';

interface OverviewResponse {
  rides: {
    total: number;
    completed: number;
    cancelled: number;
    active: number;
    completionRatePct: number;
    avgFare: number;
    avgDistanceKm: number;
  };
  revenue: {
    grossSimulatedRevenue: number;
    currency: string;
    isSimulatedPayment: boolean;
  };
  fleet: {
    totalDrivers: number;
    verifiedDrivers: number;
    pendingVerificationDrivers: number;
    onlineDrivers: number;
    availableDrivers: number;
    fleetAvgRating: number;
  };
  customers: { activeCustomers: number };
}

interface DailyPoint {
  date: string;
  totalRides: number;
  completedRides: number;
  grossRevenue: number;
}

interface BreakdownResponse {
  byStatus: Array<{ status: string; count: number }>;
  byVehicleClass: Array<{ vehicleClass: string; count: number; revenue: number }>;
}

interface DriverDirectoryRow {
  driverId: string;
  fullName: string;
  email: string;
  licenseNumber: string;
  verificationStatus: string;
  isOnline: boolean;
  isAvailable: boolean;
  averageRating: number;
  totalCompletedRides: number;
  activeVehicle: { make: string; model: string; plateNumber: string; vehicleClass: string } | null;
}

interface FareRule {
  id: string;
  vehicleClass: string;
  baseFare: number;
  perKmRate: number;
  perMinuteRate: number;
  minimumFare: number;
  surgeMultiplier: number;
}

interface SimulatorStatus {
  running: boolean;
  intervalMs: number;
  tickCount: number;
}

interface DriverLeaderboardRow {
  driverId: string;
  fullName: string;
  averageRating: number;
  totalCompletedRides: number;
  totalEarnings: number;
  isOnline: boolean;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('rf_admin_token'));
  const [email, setEmail] = useState('admin@rideflow.dev');
  const [password, setPassword] = useState('RideFlow123!');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [dailySeries, setDailySeries] = useState<DailyPoint[]>([]);
  const [breakdown, setBreakdown] = useState<BreakdownResponse>({
    byStatus: [],
    byVehicleClass: [],
  });
  const [fleetMarkers, setFleetMarkers] = useState<FleetDriverMarker[]>([]);
  const [drivers, setDrivers] = useState<DriverDirectoryRow[]>([]);
  const [leaderboard, setLeaderboard] = useState<DriverLeaderboardRow[]>([]);
  const [heatmapPoints, setHeatmapPoints] = useState<HeatmapPoint[]>([]);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [fareRules, setFareRules] = useState<FareRule[]>([]);
  const [simStatus, setSimStatus] = useState<SimulatorStatus>({
    running: false,
    intervalMs: 3000,
    tickCount: 0,
  });
  const [banner, setBanner] = useState<string | null>(null);

  const refreshDashboard = async (authToken: string) => {
    try {
      const [ov, daily, br, locDrv, drvList, rulesRes, simRes, lbRes, hmRes] = await Promise.all([
        apiRequest<OverviewResponse>('/analytics/overview', {}, authToken),
        apiRequest<{ series: DailyPoint[] }>('/analytics/daily?days=14', {}, authToken),
        apiRequest<BreakdownResponse>('/analytics/ride-status-breakdown', {}, authToken),
        apiRequest<{ drivers: FleetDriverMarker[] }>('/locations/drivers', {}, authToken),
        apiRequest<{ drivers: DriverDirectoryRow[] }>('/drivers', {}, authToken),
        apiRequest<{ rules: FareRule[] }>('/fares/rules', {}, authToken),
        apiRequest<SimulatorStatus>('/locations/simulator/status', {}, authToken),
        apiRequest<{ drivers: DriverLeaderboardRow[] }>('/analytics/drivers?limit=10', {}, authToken),
        apiRequest<{ points: HeatmapPoint[] }>('/analytics/pickup-heatmap?limit=100', {}, authToken),
      ]);
      setOverview(ov);
      setDailySeries(daily.series);
      setBreakdown(br);
      setFleetMarkers(locDrv.drivers);
      setDrivers(drvList.drivers);
      setFareRules(rulesRes.rules);
      setSimStatus(simRes);
      setLeaderboard(lbRes.drivers);
      setHeatmapPoints(hmRes.points);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed refreshing admin metrics');
    }
  };

  useEffect(() => {
    if (!token) return;
    void refreshDashboard(token);
    const interval = setInterval(() => void refreshDashboard(token), 10_000);
    return () => clearInterval(interval);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const locSocket = connectLocationSocket(token);
    const notifSocket = connectNotificationSocket(token);

    locSocket.on(
      'driver:location',
      (update: {
        driverId: string;
        lat: number;
        lng: number;
        speedKmh?: number;
        isSimulatedLocation: boolean;
      }) => {
        setFleetMarkers((prev) =>
          prev.map((d) =>
            d.driverId === update.driverId
              ? {
                  ...d,
                  lat: update.lat,
                  lng: update.lng,
                  speedKmh: update.speedKmh,
                  isSimulatedLocation: update.isSimulatedLocation,
                }
              : d
          )
        );
      }
    );

    notifSocket.on('ride:update', () => void refreshDashboard(token));
    notifSocket.on('payment:receipt', () => void refreshDashboard(token));

    return () => {
      locSocket.disconnect();
      notifSocket.disconnect();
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
      if (res.user.role !== 'admin') {
        throw new Error('Admin privileges required.');
      }
      localStorage.setItem('rf_admin_token', res.accessToken);
      if (res.refreshToken) localStorage.setItem('rf_admin_refresh', res.refreshToken);
      setToken(res.accessToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('rf_admin_token');
    localStorage.removeItem('rf_admin_refresh');
    setToken(null);
  };

  const handleToggleSimulator = async (start: boolean) => {
    if (!token) return;
    try {
      const res = await apiRequest<SimulatorStatus>(
        start ? '/locations/simulator/start' : '/locations/simulator/stop',
        { method: 'POST', body: JSON.stringify({ intervalMs: 3000 }) },
        token
      );
      setSimStatus(res);
      setBanner(start ? 'Classroom GPS fleet simulator started!' : 'GPS simulator stopped.');
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Simulator action failed');
    }
  };

  const handleVerifyDriver = async (
    driverId: string,
    verificationStatus: 'verified' | 'rejected' | 'suspended'
  ) => {
    if (!token) return;
    try {
      await apiRequest(
        `/drivers/${driverId}/verify`,
        { method: 'PATCH', body: JSON.stringify({ verificationStatus }) },
        token
      );
      setBanner(`Driver verification updated to "${verificationStatus}"`);
      await refreshDashboard(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Verification update failed');
    }
  };

  const handleUpdateSurge = async (vehicleClass: string, surgeMultiplier: number) => {
    if (!token) return;
    try {
      await apiRequest(
        `/fares/rules/${vehicleClass}`,
        { method: 'PATCH', body: JSON.stringify({ surgeMultiplier }) },
        token
      );
      setBanner(`Updated ${vehicleClass} surge multiplier to ${surgeMultiplier.toFixed(2)}x`);
      await refreshDashboard(token);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Surge update failed');
    }
  };

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <Card className="w-full max-w-md space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-white">RideFlow Admin</h1>
              <p className="text-sm text-slate-400">Operations, Fleet &amp; Analytics Control</p>
            </div>
            <Badge tone="violet">Admin</Badge>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Admin Email"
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
              {loading ? 'Signing In...' : 'Sign In as Admin'}
            </Button>
          </form>
          <div className="rounded-lg bg-slate-950 p-3 text-xs text-slate-400">
            Seeded Admin: <code className="text-violet-300">admin@rideflow.dev</code> /{' '}
            <code className="text-violet-300">RideFlow123!</code>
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
            <BarChart3 className="h-6 w-6 text-violet-400" />
            <span className="text-lg font-bold">RideFlow Operations</span>
            <Badge tone="violet">Admin RBAC</Badge>
            <Badge tone="amber">Real PostGIS + Simulated GPS</Badge>
          </div>
          <div className="flex items-center gap-3">
            <a href="/" className="text-xs text-slate-400 hover:text-white">
              Customer
            </a>
            <a href="/driver/" className="text-xs text-slate-400 hover:text-white">
              Driver
            </a>
            <Button variant="secondary" onClick={() => void refreshDashboard(token)}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            <Button variant="ghost" onClick={handleLogout}>
              <LogOut className="h-4 w-4" /> Sign Out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-4">
        {banner && (
          <div className="flex items-center justify-between rounded-lg border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-sm text-violet-200">
            <span>{banner}</span>
            <button
              onClick={() => setBanner(null)}
              className="text-xs text-violet-300 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Total Rides</span>
              <Activity className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {overview?.rides.total ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Active: {overview?.rides.active ?? 0} &bull; Completion:{' '}
              {overview?.rides.completionRatePct ?? 0}%
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Gross Revenue (Simulated)</span>
              <DollarSign className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-emerald-400">
              ${(overview?.revenue.grossSimulatedRevenue ?? 0).toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Avg Fare: ${(overview?.rides.avgFare ?? 0).toFixed(2)}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Online / Available Drivers</span>
              <Car className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {overview?.fleet.onlineDrivers ?? 0} / {overview?.fleet.availableDrivers ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Pending Approval: {overview?.fleet.pendingVerificationDrivers ?? 0}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Customers &amp; Fleet Rating</span>
              <Users className="h-4 w-4 text-violet-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {overview?.customers.activeCustomers ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Fleet Avg Rating: {(overview?.fleet.fleetAvgRating ?? 5).toFixed(2)} / 5.0
            </div>
          </Card>
        </div>

        {/* Fleet Map + Simulator Controls */}
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Live Fleet Map &amp; Classroom GPS Simulator</h2>
              <p className="text-xs text-slate-400">
                Real PostgreSQL/PostGIS &amp; Redis GEO coordinates streaming over Socket.IO
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={showHeatmap ? 'primary' : 'secondary'}
                onClick={() => setShowHeatmap((v) => !v)}
              >
                <Flame className="h-4 w-4" /> Pickup Heatmap ({heatmapPoints.length})
              </Button>
              <Badge tone={simStatus.running ? 'emerald' : 'slate'}>
                Simulator: {simStatus.running ? `RUNNING (tick #${simStatus.tickCount})` : 'STOPPED'}
              </Badge>
              {simStatus.running ? (
                <Button variant="danger" onClick={() => handleToggleSimulator(false)}>
                  <Square className="h-4 w-4" /> Stop Simulator
                </Button>
              ) : (
                <Button onClick={() => handleToggleSimulator(true)}>
                  <Play className="h-4 w-4" /> Start GPS Simulator
                </Button>
              )}
            </div>
          </div>
          <FleetMap
            drivers={fleetMarkers}
            heatmapPoints={heatmapPoints}
            showHeatmap={showHeatmap}
          />
        </Card>

        {/* Recharts Analytics */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Daily Rides &amp; Revenue (14 Days)</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="date" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '8px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="totalRides"
                    stroke="#38bdf8"
                    fill="#38bdf8"
                    fillOpacity={0.2}
                    name="Total Rides"
                  />
                  <Area
                    type="monotone"
                    dataKey="grossRevenue"
                    stroke="#10b981"
                    fill="#10b981"
                    fillOpacity={0.2}
                    name="Revenue ($)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Rides by Status</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={breakdown.byStatus}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="status" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '8px',
                    }}
                  />
                  <Bar dataKey="count" fill="#8b5cf6" radius={[6, 6, 0, 0]} name="Rides" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>

        {/* Driver Verification Queue + Dynamic Surge Fare Rules */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="space-y-3 lg:col-span-7">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldAlert className="h-4 w-4 text-amber-400" /> Driver Directory &amp; Verification
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2">Driver</th>
                    <th className="py-2">Vehicle</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {drivers.map((d) => (
                    <tr key={d.driverId}>
                      <td className="py-2 pr-2">
                        <div className="font-medium text-white">{d.fullName}</div>
                        <div className="text-slate-400">{d.licenseNumber}</div>
                      </td>
                      <td className="py-2">
                        {d.activeVehicle ? (
                          <span>
                            {d.activeVehicle.make} {d.activeVehicle.model} ({d.activeVehicle.vehicleClass})
                          </span>
                        ) : (
                          <span className="text-slate-500">None</span>
                        )}
                      </td>
                      <td className="py-2">
                        <Badge
                          tone={
                            d.verificationStatus === 'verified'
                              ? 'emerald'
                              : d.verificationStatus === 'pending'
                                ? 'amber'
                                : 'rose'
                          }
                        >
                          {d.verificationStatus}
                        </Badge>
                      </td>
                      <td className="py-2 text-right">
                        <div className="inline-flex gap-1">
                          {d.verificationStatus !== 'verified' && (
                            <Button
                              className="px-2 py-1 text-xs"
                              onClick={() => handleVerifyDriver(d.driverId, 'verified')}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Verify
                            </Button>
                          )}
                          {d.verificationStatus === 'verified' && (
                            <Button
                              variant="danger"
                              className="px-2 py-1 text-xs"
                              onClick={() => handleVerifyDriver(d.driverId, 'suspended')}
                            >
                              Suspend
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="space-y-3 lg:col-span-5">
            <h3 className="text-sm font-semibold">Dynamic Fare Rules &amp; Surge Controls</h3>
            <div className="space-y-3">
              {fareRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white">{rule.vehicleClass}</div>
                    <div className="text-slate-400">
                      Base ${rule.baseFare.toFixed(2)} + ${rule.perKmRate.toFixed(2)}/km + $
                      {rule.perMinuteRate.toFixed(2)}/min
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1.0, 1.25, 1.5, 2.0].map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => handleUpdateSurge(rule.vehicleClass, mult)}
                        className={`rounded px-2 py-1 font-medium ${
                          Math.abs(rule.surgeMultiplier - mult) < 0.01
                            ? 'bg-violet-500 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {mult}x
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Top Driver Performance Leaderboard (analytics-service v_driver_performance) */}
        <Card className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Award className="h-4 w-4 text-emerald-400" /> Driver Performance Leaderboard (PostgreSQL KPI View)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2">Driver</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Completed Rides</th>
                  <th className="py-2 text-right">Avg Rating</th>
                  <th className="py-2 text-right">Simulated Earnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {leaderboard.map((row) => (
                  <tr key={row.driverId}>
                    <td className="py-2 font-medium text-white">{row.fullName}</td>
                    <td className="py-2">
                      <Badge tone={row.isOnline ? 'emerald' : 'slate'}>
                        {row.isOnline ? 'Online' : 'Offline'}
                      </Badge>
                    </td>
                    <td className="py-2 text-right text-slate-200">{row.totalCompletedRides}</td>
                    <td className="py-2 text-right text-amber-300">{row.averageRating.toFixed(2)}</td>
                    <td className="py-2 text-right font-semibold text-emerald-400">
                      ${row.totalEarnings.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </main>
    </div>
  );
}
