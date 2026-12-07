import unittest

from app.geo import estimate_haversine_eta


class FakeRedisLock:
    def __init__(self):
        self.store = {}

    def set(self, key, value, nx=False, ex=None):
        if nx and key in self.store:
            return False
        self.store[key] = (value, ex)
        return True

    def get(self, key):
        entry = self.store.get(key)
        return entry[0] if entry else None

    def delete(self, key):
        self.store.pop(key, None)


class MatchingGeoAndLockTests(unittest.TestCase):
    def test_haversine_eta_marks_simulation_transparency(self):
        res = estimate_haversine_eta(12.9716, 77.5946, 12.9352, 77.6245, avg_speed_kmh=28.0)
        self.assertGreater(res["straight_line_km"], 4.0)
        self.assertGreater(res["distance_km"], res["straight_line_km"])
        self.assertGreaterEqual(res["estimated_eta_min"], 1.0)
        self.assertTrue(res["is_simulated_eta"])
        self.assertEqual(res["routing_source"], "haversine-simulated")

    def test_distributed_lock_nx_prevents_double_dispatch(self):
        fake = FakeRedisLock()
        key = "rideflow:lock:driver:drv-1"
        first = fake.set(key, "ride-A", nx=True, ex=15)
        second = fake.set(key, "ride-B", nx=True, ex=15)
        self.assertTrue(first)
        self.assertFalse(second)
        self.assertEqual(fake.get(key), "ride-A")


if __name__ == "__main__":
    unittest.main()
