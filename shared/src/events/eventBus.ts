import crypto from 'node:crypto';
import Redis from 'ioredis';
import type { Logger } from 'pino';
import type { EventEnvelope, EventPayloadMap, EventTopic } from '../types/events';

export type EventBusMode = 'redis' | 'kafka';

export type EventHandler<K extends EventTopic> = (
  event: EventEnvelope<EventPayloadMap[K]>
) => Promise<void> | void;

export interface EventBusConfig {
  serviceName: string;
  mode?: EventBusMode;
  redisUrl?: string;
  kafkaBrokers?: string[];
  logger: Logger;
}

export interface EventBus {
  readonly mode: EventBusMode;
  connect(): Promise<void>;
  start(): Promise<void>;
  publish<K extends EventTopic>(
    topic: K,
    payload: EventPayloadMap[K],
    correlationId?: string
  ): Promise<EventEnvelope<EventPayloadMap[K]>>;
  subscribe<K extends EventTopic>(topic: K, handler: EventHandler<K>): Promise<void>;
  disconnect(): Promise<void>;
}

function buildEnvelope<K extends EventTopic>(
  topic: K,
  producer: string,
  payload: EventPayloadMap[K],
  correlationId?: string
): EventEnvelope<EventPayloadMap[K]> {
  return {
    eventId: crypto.randomUUID(),
    topic,
    occurredAt: new Date().toISOString(),
    producer,
    correlationId,
    payload,
  };
}

/**
 * Free-Tier default EventBus using Redis Pub/Sub (0 extra container RAM).
 */
class RedisEventBus implements EventBus {
  public readonly mode: EventBusMode = 'redis';
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly handlers = new Map<EventTopic, Array<EventHandler<EventTopic>>>();
  private connected = false;

  constructor(
    private readonly serviceName: string,
    redisUrl: string,
    private readonly logger: Logger
  ) {
    this.pub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });
    this.sub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });

    this.sub.on('message', (channel, rawMessage) => {
      const topic = channel as EventTopic;
      const topicHandlers = this.handlers.get(topic);
      if (!topicHandlers || topicHandlers.length === 0) {
        return;
      }

      let parsed: EventEnvelope<EventPayloadMap[EventTopic]>;
      try {
        parsed = JSON.parse(rawMessage) as EventEnvelope<EventPayloadMap[EventTopic]>;
      } catch (err) {
        this.logger.error({ err, channel }, 'Failed to parse Redis event payload');
        return;
      }

      for (const handler of topicHandlers) {
        Promise.resolve(handler(parsed)).catch((err) => {
          this.logger.error({ err, topic, eventId: parsed.eventId }, 'Event handler error');
        });
      }
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await Promise.all([this.pub.connect(), this.sub.connect()]);
    this.connected = true;
    this.logger.info({ mode: this.mode }, 'Connected to Redis Pub/Sub event bus');
  }

  async start(): Promise<void> {
    if (!this.connected) await this.connect();
  }

  async publish<K extends EventTopic>(
    topic: K,
    payload: EventPayloadMap[K],
    correlationId?: string
  ): Promise<EventEnvelope<EventPayloadMap[K]>> {
    if (!this.connected) await this.connect();
    const envelope = buildEnvelope(topic, this.serviceName, payload, correlationId);
    await this.pub.publish(topic, JSON.stringify(envelope));
    return envelope;
  }

  async subscribe<K extends EventTopic>(topic: K, handler: EventHandler<K>): Promise<void> {
    if (!this.connected) await this.connect();
    const existing = this.handlers.get(topic) ?? [];
    if (existing.length === 0) {
      await this.sub.subscribe(topic);
    }
    existing.push(handler as EventHandler<EventTopic>);
    this.handlers.set(topic, existing);
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    this.connected = false;
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}

/**
 * Full-profile EventBus using Apache Kafka KRaft.
 * KafkaJS is loaded dynamically so `EVENT_BUS=redis` incurs zero KafkaJS heap cost.
 */
class KafkaEventBus implements EventBus {
  public readonly mode: EventBusMode = 'kafka';
  private producer: import('kafkajs').Producer | null = null;
  private consumer: import('kafkajs').Consumer | null = null;
  private readonly handlers = new Map<EventTopic, Array<EventHandler<EventTopic>>>();
  private consumerRunning = false;

  constructor(
    private readonly serviceName: string,
    private readonly brokers: string[],
    private readonly logger: Logger
  ) {}

  async connect(): Promise<void> {
    if (this.producer) return;
    const { Kafka, logLevel } = await import('kafkajs');
    const kafka = new Kafka({
      clientId: `${process.env.KAFKA_CLIENT_ID ?? 'rideflow'}-${this.serviceName}`,
      brokers: this.brokers,
      logLevel: logLevel.WARN,
    });
    this.producer = kafka.producer();
    this.consumer = kafka.consumer({
      groupId: `${process.env.KAFKA_GROUP_PREFIX ?? 'rideflow'}-${this.serviceName}`,
    });
    await this.producer.connect();
    await this.consumer.connect();
    this.logger.info({ mode: this.mode, brokers: this.brokers }, 'Connected to Kafka event bus');
  }

  async publish<K extends EventTopic>(
    topic: K,
    payload: EventPayloadMap[K],
    correlationId?: string
  ): Promise<EventEnvelope<EventPayloadMap[K]>> {
    if (!this.producer) await this.connect();
    const envelope = buildEnvelope(topic, this.serviceName, payload, correlationId);
    await this.producer!.send({
      topic,
      messages: [{ key: envelope.eventId, value: JSON.stringify(envelope) }],
    });
    return envelope;
  }

  async subscribe<K extends EventTopic>(topic: K, handler: EventHandler<K>): Promise<void> {
    if (!this.consumer) await this.connect();
    if (this.consumerRunning) {
      throw new Error(
        `Cannot subscribe to Kafka topic "${topic}" after eventBus.start() has been called`
      );
    }
    const existing = this.handlers.get(topic) ?? [];
    existing.push(handler as EventHandler<EventTopic>);
    this.handlers.set(topic, existing);

    if (existing.length === 1) {
      await this.consumer!.subscribe({ topic, fromBeginning: false });
    }
  }

  async start(): Promise<void> {
    if (!this.consumer) await this.connect();
    if (this.consumerRunning || this.handlers.size === 0) return;
    this.consumerRunning = true;
    await this.consumer!.run({
      eachMessage: async ({ topic: msgTopic, message }) => {
        if (!message.value) return;
        const t = msgTopic as EventTopic;
        const topicHandlers = this.handlers.get(t);
        if (!topicHandlers) return;
        try {
          const parsed = JSON.parse(
            message.value.toString('utf8')
          ) as EventEnvelope<EventPayloadMap[EventTopic]>;
          for (const h of topicHandlers) {
            await h(parsed);
          }
        } catch (err) {
          this.logger.error({ err, topic: msgTopic }, 'Failed processing Kafka message');
        }
      },
    });
  }

  async disconnect(): Promise<void> {
    await Promise.allSettled([
      this.producer?.disconnect() ?? Promise.resolve(),
      this.consumer?.disconnect() ?? Promise.resolve(),
    ]);
    this.producer = null;
    this.consumer = null;
    this.consumerRunning = false;
  }
}

export function createEventBus(config: EventBusConfig): EventBus {
  const resolvedMode: EventBusMode =
    config.mode ?? (process.env.EVENT_BUS === 'kafka' ? 'kafka' : 'redis');

  if (resolvedMode === 'kafka') {
    const brokers =
      config.kafkaBrokers ??
      (process.env.KAFKA_BROKERS ?? 'kafka:9092')
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean);
    return new KafkaEventBus(config.serviceName, brokers, config.logger);
  }

  const redisUrl = config.redisUrl ?? process.env.REDIS_URL ?? 'redis://redis:6379';
  return new RedisEventBus(config.serviceName, redisUrl, config.logger);
}
