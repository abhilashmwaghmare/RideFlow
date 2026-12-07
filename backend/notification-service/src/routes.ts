import { Router, type NextFunction, type Response } from 'express';
import { db } from './db';
import { requireAuth, type AuthenticatedRequest } from './authMiddleware';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export function createNotificationRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
      const unreadOnly = req.query.unreadOnly === 'true';
      const userId = req.user!.sub;

      const [itemsRes, countRes] = await Promise.all([
        db.query(
          `SELECT id, user_id, ride_id, event_type, title, body, payload, is_read, created_at
           FROM notifications
           WHERE user_id = $1 AND ($2::boolean = FALSE OR is_read = FALSE)
           ORDER BY created_at DESC
           LIMIT $3`,
          [userId, unreadOnly, limit]
        ),
        db.query<{ unread_count: string }>(
          `SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
          [userId]
        ),
      ]);

      res.status(200).json({
        unreadCount: Number(countRes.rows[0]?.unread_count ?? 0),
        notifications: itemsRes.rows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          rideId: r.ride_id,
          eventType: r.event_type,
          title: r.title,
          body: r.body,
          payload: r.payload,
          isRead: r.is_read,
          createdAt: r.created_at,
        })),
      });
    })
  );

  router.patch(
    '/read-all',
    asyncHandler(async (req, res) => {
      const result = await db.query(
        `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE`,
        [req.user!.sub]
      );
      res.status(200).json({ markedRead: result.rowCount ?? 0 });
    })
  );

  router.patch(
    '/:id/read',
    asyncHandler(async (req, res) => {
      const result = await db.query(
        `UPDATE notifications SET is_read = TRUE
         WHERE id = $1 AND user_id = $2
         RETURNING id, is_read`,
        [String(req.params.id), req.user!.sub]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Notification not found' });
        return;
      }
      res.status(200).json({ id: result.rows[0].id, isRead: true });
    })
  );

  return router;
}
