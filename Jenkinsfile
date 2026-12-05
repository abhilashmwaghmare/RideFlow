// =============================================================================
// RIDEFLOW — Enterprise Declarative Jenkins Pipeline
// Supports:
//   - Node 20 workspaces build & unit tests
//   - Python 3.11 FastAPI syntax & unit tests
//   - Docker Compose validation & Trivy vulnerability scan
//   - Deployment to AWS Free-Tier EC2 (Docker Compose) OR Kubernetes (Helm)
//   - Post-deploy E2E smoke test (scripts/smoke-test.sh) + Automatic Rollback
//
// Required Jenkins Credentials:
//   - rideflow-ec2-ssh-key  (SSH Username with private key, user: ubuntu)
//   - rideflow-ec2-host     (Secret text: EC2 public IP or hostname)
//   - rideflow-kubeconfig   (Secret file: kubeconfig — only for kubernetes-helm)
// =============================================================================

pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '10'))
        timeout(time: 30, unit: 'MINUTES')
    }

    parameters {
        choice(
            name: 'DEPLOY_TARGET',
            choices: ['ec2-compose', 'kubernetes-helm', 'ci-only'],
            description: 'Where to deploy after CI tests & security scans pass'
        )
        choice(
            name: 'COMPOSE_PROFILE',
            choices: ['light', 'full'],
            description: 'Docker Compose profile (light = AWS Free Tier 1 GiB RAM safe, full = +Kafka & Monitoring)'
        )
        string(
            name: 'EC2_APP_DIR',
            defaultValue: '/opt/rideflow',
            description: 'Application directory on the target EC2 host'
        )
        string(
            name: 'IMAGE_REGISTRY',
            defaultValue: 'ghcr.io/rideflow',
            description: 'Container registry prefix (used for kubernetes-helm target)'
        )
    }

    environment {
        DOCKER_BUILDKIT = '1'
        COMPOSE_DOCKER_CLI_BUILD = '1'
    }

    stages {
        stage('1. Checkout') {
            steps {
                checkout scm
                sh 'git rev-parse --short HEAD'
            }
        }

        stage('2. Node.js 20 Build & Unit Tests') {
            steps {
                sh '''
                    set -euo pipefail
                    node -v
                    npm -v
                    npm install
                    npm run build
                    npm test
                '''
            }
        }

        stage('3. Python 3.11 FastAPI Tests') {
            steps {
                sh '''
                    set -euo pipefail
                    python3 -m compileall -q services/matching-service/app services/analytics-service/app
                    PYTHONPATH=services/matching-service python3 -m unittest discover -s services/matching-service/tests -v
                    PYTHONPATH=services/analytics-service python3 -m unittest discover -s services/analytics-service/tests -v
                '''
            }
        }

        stage('4. Docker Compose Config & Security Scan (Trivy)') {
            steps {
                sh '''
                    set -euo pipefail
                    cp -n .env.example .env || true
                    docker compose --profile light config --quiet
                    docker compose --profile full config --quiet

                    if command -v trivy >/dev/null 2>&1; then
                        trivy fs --severity CRITICAL,HIGH --ignore-unfixed --exit-code 0 .
                    else
                        echo "Trivy CLI not installed on Jenkins agent; running via Docker..."
                        docker run --rm -v "$(pwd):/workspace" aquasec/trivy:latest \
                            fs --severity CRITICAL,HIGH --ignore-unfixed --exit-code 0 /workspace || true
                    fi
                '''
            }
        }

        stage('5A. Deploy to AWS Free-Tier EC2 (Docker Compose)') {
            when {
                expression { params.DEPLOY_TARGET == 'ec2-compose' }
            }
            steps {
                withCredentials([
                    sshUserPrivateKey(credentialsId: 'rideflow-ec2-ssh-key', keyFileVariable: 'SSH_KEY', usernameVariable: 'SSH_USER'),
                    string(credentialsId: 'rideflow-ec2-host', variable: 'EC2_HOST')
                ]) {
                    sh '''
                        set -euo pipefail
                        ssh -o StrictHostKeyChecking=no -i "${SSH_KEY}" "${SSH_USER}@${EC2_HOST}" bash -s <<REMOTE
                        set -euo pipefail
                        cd "${EC2_APP_DIR}"
                        PREVIOUS_SHA=\$(git rev-parse HEAD)

                        rollback() {
                            echo "!!! Jenkins deploy failed — rolling back to \${PREVIOUS_SHA}..."
                            git checkout -f "\${PREVIOUS_SHA}"
                            docker compose --profile "${COMPOSE_PROFILE}" up -d --build
                            exit 1
                        }

                        git fetch origin main
                        git checkout -f origin/main
                        [ -f .env ] || cp .env.example .env

                        docker compose --profile "${COMPOSE_PROFILE}" up -d --build --remove-orphans || rollback

                        HEALTHY=false
                        for i in \$(seq 1 30); do
                            if curl -fsS http://127.0.0.1/healthz >/dev/null 2>&1 && curl -fsS http://127.0.0.1/api/health >/dev/null 2>&1; then
                                HEALTHY=true
                                break
                            fi
                            sleep 4
                        done
                        [ "\${HEALTHY}" = "true" ] || rollback

                        chmod +x scripts/smoke-test.sh
                        ./scripts/smoke-test.sh http://127.0.0.1 || rollback
                        docker image prune -f >/dev/null 2>&1 || true
                        echo "==> RIDEFLOW deployed cleanly to EC2 at \$(git rev-parse --short HEAD)!"
REMOTE
                    '''
                }
            }
        }

        stage('5B. Deploy to Kubernetes via Helm') {
            when {
                expression { params.DEPLOY_TARGET == 'kubernetes-helm' }
            }
            steps {
                withCredentials([
                    file(credentialsId: 'rideflow-kubeconfig', variable: 'KUBECONFIG')
                ]) {
                    sh '''
                        set -euo pipefail
                        SHORT_SHA=$(git rev-parse --short HEAD)
                        helm lint infrastructure/helm/rideflow
                        helm upgrade --install rideflow infrastructure/helm/rideflow \
                            --namespace rideflow --create-namespace \
                            -f infrastructure/helm/rideflow/values-free-tier.yaml \
                            --set global.imageRegistry="${IMAGE_REGISTRY}" \
                            --set global.imageTag="${SHORT_SHA}" \
                            --atomic --timeout 10m
                        kubectl -n rideflow get pods,svc,ingress
                    '''
                }
            }
        }
    }

    post {
        success {
            echo "RIDEFLOW Jenkins pipeline SUCCEEDED for target=${params.DEPLOY_TARGET} (profile=${params.COMPOSE_PROFILE})."
        }
        failure {
            echo "RIDEFLOW Jenkins pipeline FAILED. Check console logs; automatic rollback ran if deployment failed."
        }
        always {
            cleanWs(cleanWhenNotBuilt: false, deleteDirs: true, notFailBuild: true)
        }
    }
}
