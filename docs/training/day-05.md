# Day 5 — Dual-Mode Event Bus (Redis Pub/Sub vs Apache Kafka KRaft) & Socket.IO

## Learning Objectives
- Decouple microservices using a clean `EventBus` interface (`shared/src/events/eventBus.ts`) supporting both zero-overhead Redis Pub/Sub (`EVENT_BUS=redis`) and Apache Kafka KRaft (`EVENT_BUS=kafka`).
- Stream live simulated GPS coordinates and push notifications over WebSockets (`location-service` & `notification-service`).

## Hands-On Lab
```bash
# 1. Inspect the dual-mode EventBus abstraction (lazy-loaded KafkaJS!)
cat shared/src/events/eventBus.ts

# 2. Watch live Redis Pub/Sub ride events in real time while booking a ride
docker exec -it rideflow-redis redis-cli PSUBSCRIBE "ride.*" "payment.*"

# 3. Run the classroom multi-driver GPS simulator
node scripts/driver-simulator.js

# 4. Switch to Apache Kafka KRaft (--profile full) with zero code changes
EVENT_BUS=kafka docker compose --profile full up -d kafka ride-booking-service fare-payment-service notification-service location-service
docker exec -it rideflow-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list
```

## Checkpoint
- Open `http://localhost/admin/` and watch driver markers animate live on the Leaflet fleet map with the **Simulated GPS Fleet Feed** transparency badge while notifications arrive in real time.
