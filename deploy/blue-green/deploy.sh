#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/docker-compose.blue-green.yml}"
ENV_FILE="${ENV_FILE:-$SCRIPT_DIR/.env}"
STATE_FILE="$SCRIPT_DIR/.state"
UPSTREAM_CONF="$SCRIPT_DIR/nginx/conf.d/active-upstream.conf"
READY_TIMEOUT="${READY_TIMEOUT:-120}"
DRAIN_STOP_TIMEOUT="${DRAIN_STOP_TIMEOUT:-135}"

usage() {
  cat <<'EOF'
Usage:
  deploy.sh init
  deploy.sh deploy [--image <image:tag> | --build] [--keep-old]
  deploy.sh rollback [--keep-old]
  deploy.sh status

Options:
  --image <ref>   Deploy a specific container image into the inactive slot.
  --build         Build the inactive slot image locally from Dockerfile.
  --keep-old      Keep the previous slot container running after cutover.
EOF
}

require_env() {
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Error: missing $ENV_FILE. Copy $SCRIPT_DIR/.env.example to $ENV_FILE and configure secrets first." >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  if [[ -f "$STATE_FILE" ]]; then
    # shellcheck disable=SC1090
    source "$STATE_FILE"
  fi
  set +a
}

compose() {
  docker compose --project-directory "$ROOT_DIR" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

active_slot() {
  if grep -q 'new-api-green:3000' "$UPSTREAM_CONF" 2>/dev/null; then
    echo "green"
  else
    echo "blue"
  fi
}

inactive_slot() {
  if [[ "$(active_slot)" == "blue" ]]; then
    echo "green"
  else
    echo "blue"
  fi
}

service_for_slot() {
  echo "new-api-$1"
}

write_state() {
  cat > "$STATE_FILE.tmp" <<EOF
NEW_API_BLUE_IMAGE=${NEW_API_BLUE_IMAGE:-calciumion/new-api:latest}
NEW_API_GREEN_IMAGE=${NEW_API_GREEN_IMAGE:-calciumion/new-api:latest}
EOF
  mv -f "$STATE_FILE.tmp" "$STATE_FILE"
}

write_upstream_conf() {
  local slot="$1"
  local maint="${2:-0}"
  local service
  service="$(service_for_slot "$slot")"
  printf 'set $new_api_upstream "%s:3000";\nset $new_api_maintenance %s;\n' "$service" "$maint" > "$UPSTREAM_CONF.tmp"
  mv -f "$UPSTREAM_CONF.tmp" "$UPSTREAM_CONF"
}

wait_slot_ready() {
  local slot="$1"
  local service
  service="$(service_for_slot "$slot")"
  local deadline=$((SECONDS + READY_TIMEOUT))
  echo "Waiting for $service (/readyz) to report ready (timeout: ${READY_TIMEOUT}s)..."
  while (( SECONDS < deadline )); do
    if compose exec -T "$service" wget -q -O - http://127.0.0.1:3000/readyz 2>/dev/null | grep -q '"status":"ready"'; then
      echo "$service is ready."
      return 0
    fi
    sleep 2
  done
  echo "Error: $service failed to become ready within ${READY_TIMEOUT}s." >&2
  compose logs --tail=50 "$service" >&2 || true
  return 1
}

switch_nginx() {
  local target_slot="$1"
  local previous_slot="$2"
  write_upstream_conf "$target_slot"
  if ! compose exec -T nginx nginx -t >/dev/null 2>&1; then
    echo "Error: nginx config validation failed; reverting upstream to $previous_slot." >&2
    write_upstream_conf "$previous_slot"
    return 1
  fi
  compose exec -T nginx nginx -s reload
  sleep 1
  if ! compose exec -T nginx wget -q -O - http://127.0.0.1/readyz 2>/dev/null | grep -q "\"slot\":\"$target_slot\""; then
    echo "Error: live traffic verification via nginx did not hit slot $target_slot; rolling back to $previous_slot." >&2
    write_upstream_conf "$previous_slot"
    compose exec -T nginx nginx -s reload || true
    return 1
  fi
  echo "Traffic switched cleanly to $target_slot."
}

cmd_init() {
  require_env
  write_upstream_conf "blue" 0
  write_state
  if [[ "${EXTERNAL_DB:-false}" == "true" ]]; then
    compose up -d deploy-agent new-api-blue
  else
    compose up -d postgres redis deploy-agent new-api-blue
  fi
  wait_slot_ready "blue"
  compose up -d nginx
  echo "Blue-green stack initialized. Active slot: blue (http://${PUBLIC_BIND:-127.0.0.1}:${PUBLIC_PORT:-3000})."
}

cmd_deploy() {
  require_env
  local image=""
  local build_local=false
  local keep_old=false

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --image)
        if [[ $# -lt 2 ]]; then
          echo "Error: --image requires an argument" >&2
          exit 1
        fi
        image="$2"
        shift 2
        ;;
      --build)
        build_local=true
        shift
        ;;
      --keep-old)
        keep_old=true
        shift
        ;;
      *)
        echo "Unknown option: $1" >&2
        usage
        exit 1
        ;;
    esac
  done

  if [[ -n "$image" && "$build_local" == true ]]; then
    echo "Error: --image and --build cannot be used together" >&2
    exit 1
  fi

  local current target target_service old_service
  current="$(active_slot)"
  target="$(inactive_slot)"
  target_service="$(service_for_slot "$target")"
  old_service="$(service_for_slot "$current")"

  echo "Active slot: $current -> deploying to target slot: $target"

  if [[ -n "$image" ]]; then
    if [[ "$target" == "blue" ]]; then
      export NEW_API_BLUE_IMAGE="$image"
    else
      export NEW_API_GREEN_IMAGE="$image"
    fi
  elif [[ "$build_local" == true ]]; then
    local local_tag="new-api:local-$(date +%Y%m%d%H%M%S)"
    if [[ "$target" == "blue" ]]; then
      export NEW_API_BLUE_IMAGE="$local_tag"
    else
      export NEW_API_GREEN_IMAGE="$local_tag"
    fi
  fi

  # Ensure stateful services and proxy are up before booting target slot.
  if [[ "${EXTERNAL_DB:-false}" == "true" ]]; then
    compose up -d nginx
  else
    compose up -d postgres redis nginx
  fi

  if [[ "$build_local" == true ]]; then
    compose --profile green build "$target_service"
    compose --profile green up -d --no-deps --force-recreate "$target_service"
  elif [[ -n "$image" ]]; then
    compose --profile green pull "$target_service" || true
    compose --profile green up -d --no-deps --force-recreate "$target_service"
  else
    compose --profile green up -d --no-deps --force-recreate "$target_service"
  fi

  if ! wait_slot_ready "$target"; then
    echo "Aborting deploy; stopping failed slot $target_service while $old_service continues serving." >&2
    compose --profile green stop -t 15 "$target_service" || true
    exit 1
  fi

  if ! switch_nginx "$target" "$current"; then
    compose --profile green stop -t 15 "$target_service" || true
    exit 1
  fi

  write_state

  if [[ "$keep_old" == false ]]; then
    echo "Gracefully draining and stopping old slot $old_service (grace period: ${DRAIN_STOP_TIMEOUT}s)..."
    compose --profile green stop -t "$DRAIN_STOP_TIMEOUT" "$old_service"
  else
    echo "Keeping old slot $old_service running (--keep-old)."
  fi

  echo "Zero-downtime deploy complete. Active slot: $target."
}

cmd_rollback() {
  require_env
  local keep_old=false
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --keep-old)
        keep_old=true
        shift
        ;;
      *)
        echo "Unknown option: $1" >&2
        usage
        exit 1
        ;;
    esac
  done

  local current target target_service old_service
  current="$(active_slot)"
  target="$(inactive_slot)"
  target_service="$(service_for_slot "$target")"
  old_service="$(service_for_slot "$current")"

  echo "Rolling back from $current to $target..."
  compose --profile green up -d --no-deps "$target_service"
  wait_slot_ready "$target"
  switch_nginx "$target" "$current"

  if [[ "$keep_old" == false ]]; then
    echo "Gracefully draining and stopping $old_service..."
    compose --profile green stop -t "$DRAIN_STOP_TIMEOUT" "$old_service"
  fi
  echo "Rollback complete. Active slot: $target."
}

cmd_status() {
  require_env
  local current
  current="$(active_slot)"
  echo "Active upstream slot: $current"
  compose --profile green ps
  echo "--- Live /readyz via nginx ---"
  compose exec -T nginx wget -q -O - http://127.0.0.1/readyz 2>/dev/null || echo "(unavailable)"
  echo ""
}

case "${1:-}" in
  init)
    shift
    cmd_init "$@"
    ;;
  deploy)
    shift
    cmd_deploy "$@"
    ;;
  rollback)
    shift
    cmd_rollback "$@"
    ;;
  status)
    shift
    cmd_status "$@"
    ;;
  *)
    usage
    exit 1
    ;;
esac
