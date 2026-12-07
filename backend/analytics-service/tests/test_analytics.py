import unittest

from app.queries import compute_completion_rate


class AnalyticsQueryTests(unittest.TestCase):
    def test_completion_rate_handles_zero_and_normal_ratios(self):
        self.assertEqual(compute_completion_rate(0, 0), 0.0)
        self.assertEqual(compute_completion_rate(20, 15), 75.0)
        self.assertEqual(compute_completion_rate(3, 1), 33.33)


if __name__ == "__main__":
    unittest.main()
