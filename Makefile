# ==============================================================================
# RIDEFLOW — Standard Engineering & DevOps Task Runner
# Usage: make help | make up-light | make up-full | make test | make smoke
# ==============================================================================

.PHONY: help env up-light up-full down ps logs stats test typecheck migrate smoke simulate helm-lint tf-plan tf-apply tf-destroy

help:
	@echo "RIDEFLOW Makefile targets:"
	@echo "  make env         - Copy .env.example to .env if missing"
	@echo "  make up-light    - Build & start Free-Tier light profile (1 GiB RAM safe, EVENT_BUS=redis)"
	@echo "  make up-full     - Build & start full profile (+ Kafka KRaft & Prometheus/Grafana/Loki)"
	@echo "  make down        - Stop and remove running containers"
	@echo "  make ps          - Show running container health status"
	@echo "  make stats       - Show live container RAM usage vs limits"
	@echo "  make logs        - Tail container logs"
	@echo "  make test        - Run Node.js & Python unit tests"
	@echo "  make typecheck   - Run TypeScript strict typecheck across workspaces"
	@echo "  make migrate     - Apply pending PostgreSQL/PostGIS migrations + seeds"
	@echo "  make smoke       - Run end-to-end 10-step ride workflow smoke test"
	@echo "  make simulate    - Start standalone CLI multi-driver GPS simulator"
	@echo "  make helm-lint   - Lint RideFlow Helm chart"
	@echo "  make tf-plan     - Preview AWS Free-Tier Terraform plan"
	@echo "  make tf-destroy  - Destroy AWS Terraform resources ($0 teardown)"

env:
	@[ -f .env ] || cp .env.example .env

up-light: env
	DOCKER_BUILDKIT=1 docker compose --profile light up -d --build

up-full: env
	EVENT_BUS=kafka DOCKER_BUILDKIT=1 docker compose --profile full up -d --build

down:
	docker compose --profile full down

ps:
	docker compose --profile full ps

stats:
	docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

logs:
	docker compose --profile full logs -f --tail=100

test:
	npm test
	PYTHONPATH=services/matching-service python3 -m unittest discover -s services/matching-service/tests -v
	PYTHONPATH=services/analytics-service python3 -m unittest discover -s services/analytics-service/tests -v

typecheck:
	npm run typecheck

migrate:
	bash scripts/migrate.sh --seed

smoke:
	bash scripts/smoke-test.sh http://localhost

simulate:
	node scripts/driver-simulator.js

helm-lint:
	helm lint infrastructure/helm/rideflow

tf-plan:
	terraform -chdir=infrastructure/terraform init && terraform -chdir=infrastructure/terraform plan

tf-apply:
	terraform -chdir=infrastructure/terraform apply

tf-destroy:
	terraform -chdir=infrastructure/terraform destroy -auto-approve
