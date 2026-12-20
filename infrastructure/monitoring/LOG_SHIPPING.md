# Log shipping

All services log to **stdout/stderr** (12-factor); the prod compose file rotates the Docker `json-file` driver
(`max-size`/`max-file`) so a disk cannot fill. The API (nestjs-pino) and the worker log one JSON object per line in production. The API tags every request with
`x-request-id` (also returned to clients and in error bodies); worker lines carry `jobId` / `videoId`. The API logger
redacts `Authorization`, cookies, internal tokens and password/token fields.

Pick one collector and keep retention short for anything containing user identifiers.

## Grafana Loki + Promtail / Grafana Alloy

Run the collector on the Docker host, discover containers by label and parse JSON:

```yaml
# promtail.yml (sketch)
scrape_configs:
  - job_name: docker
    docker_sd_configs:
      - host: unix:///var/run/docker.sock
        refresh_interval: 10s
        filters:
          - name: label
            values: ['com.docker.compose.project=nova']
    relabel_configs:
      - source_labels: ['__meta_docker_container_label_com_docker_compose_service']
        target_label: service
    pipeline_stages:
      - json:
          expressions: { level: level, msg: msg, reqId: req.id }
      - labels: { level }
```

Add Loki as a second Grafana data source and query `{service="api"} | json | level="error"`.

## Managed alternatives

- **CloudWatch / Datadog / Elastic**: switch the services' Docker logging driver (`awslogs`, `fluentd`, `gelf`) in a
  compose override file; no application changes are needed.
- **Journald**: `logging.driver: journald` and ship with the platform agent.

## Alerting on logs

Prefer the Prometheus alerts in `prometheus/alerts.yml` (metrics are cheaper and more reliable). Use logs for diagnosis:
failed worker jobs (`service="video-worker"` + `level="error"`), and 5xx bursts correlated with `reqId`.
