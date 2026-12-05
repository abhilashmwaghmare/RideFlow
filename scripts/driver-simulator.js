#!/usr/bin/env node
/**
 * RIDEFLOW — Multi-Driver Classroom GPS Movement Simulator (Zero External Dependencies)
 *
 * Usage:
 *   node scripts/driver-simulator.js                       # Simulates 4 seeded drivers via API Gateway
 *   API_URL=http://localhost/api INTERVAL_MS=3000 node scripts/driver-simulator.js
 *   node scripts/driver-simulator.js --server-start        # Triggers location-service built-in simulator as admin
 *   node scripts/driver-simulator.js --server-stop         # Stops location-service built-in simulator as admin
 */

'use strict';

const API_URL = (process.env.API_URL || 'http://localhost/api').replace(/\/+$/, '');
const INTERVAL_MS = Math.max(1000, Number(process.env.INTERVAL_MS || 3000));
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'RideFlow123!';

const SEEDED_DRIVERS = [
  { email: 'driver1@rideflow.dev', lat: 12.9716, lng: 77.5946 },
  { email: 'driver2@rideflow.dev', lat: 12.9742, lng: 77.6101 },
  { email: 'driver3@rideflow.dev', lat: 12.9719, lng: 77.6387 },
  { email: 'driver4@rideflow.dev', lat: 12.9389, lng: 77.6221 },
];

const CENTER = { lat: 12.9716, lng: 77.5946 };

async function apiJson(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function login(email) {
  const res = await apiJson('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: DEMO_PASSWORD }),
  });
  return { token: res.accessToken, user: res.user };
}

async function toggleServerSimulator(action) {
  const { token } = await login('admin@rideflow.dev');
  const endpoint = action === 'start' ? '/locations/simulator/start' : '/locations/simulator/stop';
  const result = await apiJson(endpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ intervalMs: INTERVAL_MS }),
  });
  console.log(`[SIMULATED GPS] Server simulator ${action} ->`, JSON.stringify(result, null, 2));
}

function advancePosition(driver) {
  const step = 0.0011;
  const angle = Math.random() * Math.PI * 2;
  let dLat = Math.cos(angle) * step;
  let dLng = Math.sin(angle) * step;

  if (Math.hypot(driver.lat + dLat - CENTER.lat, driver.lng + dLng - CENTER.lng) > 0.04) {
    dLat = (CENTER.lat - driver.lat) * 0.15;
    dLng = (CENTER.lng - driver.lng) * 0.15;
  }

  driver.lat = Number((driver.lat + dLat).toFixed(6));
  driver.lng = Number((driver.lng + dLng).toFixed(6));
  const headingDeg = Number((((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360).toFixed(1));
  const speedKmh = Number((18 + Math.random() * 15).toFixed(1));
  return { lat: driver.lat, lng: driver.lng, headingDeg, speedKmh };
}

async function runCliSimulation() {
  console.log(`[SIMULATED GPS] Connecting to ${API_URL} (interval=${INTERVAL_MS}ms)...`);

  const sessions = [];
  for (const d of SEEDED_DRIVERS) {
    try {
      const auth = await login(d.email);
      await apiJson('/drivers/me/status', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${auth.token}` },
        body: JSON.stringify({
          isOnline: true,
          isAvailable: true,
          lat: d.lat,
          lng: d.lng,
          isSimulatedLocation: true,
        }),
      });
      sessions.push({ ...d, token: auth.token, name: auth.user.fullName });
      console.log(`[SIMULATED GPS] Online: ${auth.user.fullName} (${d.email})`);
    } catch (err) {
      console.error(`[SIMULATED GPS] Failed initializing ${d.email}:`, err.message);
    }
  }

  if (sessions.length === 0) {
    console.error('[SIMULATED GPS] No drivers initialized. Is the RIDEFLOW stack running?');
    process.exit(1);
  }

  let ticks = 0;
  const tick = async () => {
    ticks += 1;
    await Promise.all(
      sessions.map(async (s) => {
        const next = advancePosition(s);
        try {
          await apiJson('/locations/update', {
            method: 'POST',
            headers: { authorization: `Bearer ${s.token}` },
            body: JSON.stringify({
              ...next,
              isSimulatedLocation: true,
            }),
          });
        } catch (err) {
          console.error(`[SIMULATED GPS] Update failed for ${s.email}:`, err.message);
        }
      })
    );
    console.log(
      `[SIMULATED GPS] Tick #${ticks} pushed for ${sessions.length} drivers at ${new Date().toISOString()}`
    );
  };

  await tick();
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  process.on('SIGINT', () => {
    clearInterval(timer);
    console.log('\n[SIMULATED GPS] Stopped.');
    process.exit(0);
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--server-start')) {
    await toggleServerSimulator('start');
    return;
  }
  if (args.has('--server-stop')) {
    await toggleServerSimulator('stop');
    return;
  }
  await runCliSimulation();
}

main().catch((err) => {
  console.error('[SIMULATED GPS] Fatal error:', err.message);
  process.exit(1);
});
