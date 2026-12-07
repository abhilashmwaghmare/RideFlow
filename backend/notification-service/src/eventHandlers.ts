import type { Server as SocketIOServer } from 'socket.io';
import { EVENT_TOPICS, type EventBus, type Logger } from '@rideflow/shared';
import { db } from './db';

export interface NotificationMessage {
  userId: string;
  rideId?: string | null;
  eventType: string;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
}

export function formatStatusCopy(toStatus: string): { title: string; body: string } {
  switch (toStatus) {
    case 'ACCEPTED':
      return { title: 'Driver Assigned', body: 'A verified driver accepted your ride request.' };
    case 'DRIVER_ARRIVED':
      return { title: 'Driver Arrived', body: 'Your driver has arrived at the pickup location.' };
    case 'IN_PROGRESS':
      return { title: 'Trip Started', body: 'Your ride is now in progress.' };
    case 'COMPLETED':
      return { title: 'Trip Completed', body: 'You have arrived! Your digital receipt is ready.' };
    case 'CANCELLED':
      return { title: 'Ride Cancelled', body: 'The ride has been cancelled.' };
    default:
      return { title: 'Ride Update', body: `Ride status updated to ${toStatus}.` };
  }
}

async function persistAndPush(
  io: SocketIOServer,
  msg: NotificationMessage,
  socketEvent = 'notification'
): Promise<void> {
  const inserted = await db.query(
    `INSERT INTO notifications (user_id, ride_id, event_type, title, body, payload)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id, user_id, ride_id, event_type, title, body, payload, is_read, created_at`,
    [
      msg.userId,
      msg.rideId ?? null,
      msg.eventType,
      msg.title,
      msg.body,
      JSON.stringify(msg.payload ?? {}),
    ]
  );

  const row = inserted.rows[0];
  const notification = {
    id: row.id,
    userId: row.user_id,
    rideId: row.ride_id,
    eventType: row.event_type,
    title: row.title,
    body: row.body,
    payload: row.payload,
    isRead: row.is_read,
    createdAt: row.created_at,
  };

  io.to(`user:${msg.userId}`).emit(socketEvent, notification);
  if (socketEvent !== 'notification') {
    io.to(`user:${msg.userId}`).emit('notification', notification);
  }
}

export async function registerEventBusSubscribers(
  eventBus: EventBus,
  io: SocketIOServer,
  logger: Logger
): Promise<void> {
  await eventBus.subscribe(EVENT_TOPICS.RIDE_REQUESTED, async ({ payload }) => {
    await persistAndPush(io, {
      userId: payload.customerId,
      rideId: payload.rideId,
      eventType: EVENT_TOPICS.RIDE_REQUESTED,
      title: 'Ride Requested',
      body: `Searching for a nearby ${payload.vehicleClass} driver (est. $${payload.estimatedFare.toFixed(2)}).`,
      payload: payload as unknown as Record<string, unknown>,
    });
    io.to('role:admin').emit('ride:update', { topic: EVENT_TOPICS.RIDE_REQUESTED, ...payload });
  });

  await eventBus.subscribe(EVENT_TOPICS.RIDE_MATCHED, async ({ payload }) => {
    await persistAndPush(
      io,
      {
        userId: payload.driverId,
        rideId: payload.rideId,
        eventType: EVENT_TOPICS.RIDE_MATCHED,
        title: 'New Ride Offer',
        body: `Pickup ${payload.distanceToPickupKm} km away (~${payload.estimatedEtaMin} min simulated ETA).`,
        payload: payload as unknown as Record<string, unknown>,
      },
      'ride:offer'
    );

    await persistAndPush(io, {
      userId: payload.customerId,
      rideId: payload.rideId,
      eventType: EVENT_TOPICS.RIDE_MATCHED,
      title: 'Matching Nearby Driver',
      body: 'We found a nearby driver and sent them your ride offer.',
      payload: payload as unknown as Record<string, unknown>,
    });
  });

  await eventBus.subscribe(EVENT_TOPICS.RIDE_ACCEPTED, async ({ payload }) => {
    await persistAndPush(
      io,
      {
        userId: payload.customerId,
        rideId: payload.rideId,
        eventType: EVENT_TOPICS.RIDE_ACCEPTED,
        title: 'Driver On The Way',
        body: 'Your driver accepted the ride and is heading to pickup.',
        payload: payload as unknown as Record<string, unknown>,
      },
      'ride:update'
    );
    io.to('role:admin').emit('ride:update', { topic: EVENT_TOPICS.RIDE_ACCEPTED, ...payload });
  });

  await eventBus.subscribe(EVENT_TOPICS.RIDE_STATUS_CHANGED, async ({ payload }) => {
    const copy = formatStatusCopy(payload.toStatus);
    await persistAndPush(
      io,
      {
        userId: payload.customerId,
        rideId: payload.rideId,
        eventType: EVENT_TOPICS.RIDE_STATUS_CHANGED,
        title: copy.title,
        body: copy.body,
        payload: payload as unknown as Record<string, unknown>,
      },
      'ride:update'
    );

    if (payload.driverId) {
      await persistAndPush(
        io,
        {
          userId: payload.driverId,
          rideId: payload.rideId,
          eventType: EVENT_TOPICS.RIDE_STATUS_CHANGED,
          title: copy.title,
          body: `Ride ${payload.rideId.slice(0, 8)} is now ${payload.toStatus}.`,
          payload: payload as unknown as Record<string, unknown>,
        },
        'ride:update'
      );
    }

    io.to('role:admin').emit('ride:update', { topic: EVENT_TOPICS.RIDE_STATUS_CHANGED, ...payload });
  });

  await eventBus.subscribe(EVENT_TOPICS.PAYMENT_COMPLETED, async ({ payload }) => {
    await persistAndPush(
      io,
      {
        userId: payload.customerId,
        rideId: payload.rideId,
        eventType: EVENT_TOPICS.PAYMENT_COMPLETED,
        title: 'Digital Receipt Ready (Simulated)',
        body: `Simulated payment of ${payload.currency} ${payload.amount.toFixed(2)} captured. Receipt: ${payload.receiptNumber}.`,
        payload: payload as unknown as Record<string, unknown>,
      },
      'payment:receipt'
    );

    if (payload.driverId) {
      await persistAndPush(
        io,
        {
          userId: payload.driverId,
          rideId: payload.rideId,
          eventType: EVENT_TOPICS.PAYMENT_COMPLETED,
          title: 'Earnings Recorded (Simulated)',
          body: `Trip fare ${payload.currency} ${payload.amount.toFixed(2)} recorded (${payload.receiptNumber}).`,
          payload: payload as unknown as Record<string, unknown>,
        },
        'payment:receipt'
      );
    }

    io.to('role:admin').emit('payment:receipt', payload);
  });

  await eventBus.subscribe(EVENT_TOPICS.NOTIFICATION_SEND, async ({ payload }) => {
    await persistAndPush(io, {
      userId: payload.userId,
      rideId: payload.rideId ?? null,
      eventType: payload.eventType,
      title: payload.title,
      body: payload.body,
      payload: payload.payload,
    });
  });

  await eventBus.start();
  logger.info({ mode: eventBus.mode }, 'Notification event subscribers started');
}
