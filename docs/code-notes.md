# Code notes

The code has no comments. These are the reasons behind it that names can't
carry.

## Reading the databases

- VictoriaTraces also stores index entries among the spans. They have no name,
  which is how the explorer leaves them out.
- VictoriaTraces sets `error="unset"` on spans without a status, so the
  attribute being there says nothing.
- Jaeger times are cut to whole microseconds, so the end of a service's window
  is rounded up.
- The logs backend rounds the start of a range down to a whole step. One large
  bucket would count entries from before the range, so the explorer adds up the
  histogram's buckets instead.
- The database skips empty buckets, and the UI adds them back for the time axis.
- Request counts use `increase`, not `rate`. `rate` counts a series that started
  inside the window as if it ran all along, so a new release counts twice.
- Quantiles can't be added up. When a service has several label groups, the
  slowest one is shown.
- The stored data doesn't say what type a metric is. It is guessed from the
  Prometheus naming conventions.

## Kubernetes

- The state is the last value in the two minutes before the end of the time
  range. A deleted pod is therefore listed for up to two minutes.
- Restarts are compared per container name, because the container ID, and with
  it the series, can change with every restart.
- A pod that isn't ready is critical when it also restarted in the time range.
  Restarts alone don't change the health, as an old one says nothing about now.
- Not every source says which deployment a pod belongs to. It is then taken from
  the pod's name, if a deployment with that name exists. Generated parts of names
  use only certain letters, which keeps `web-agent-x2k4p` out of `web`.
- Limits are only shown when every container has one, as the total would
  otherwise be too low.
- The environment isn't used on this page, because a cluster's own metrics seldom
  have one. Links to logs and traces leave it out too.

## Services, logs and traces

- A service is instrumented when it sends traces, request metrics or logs from
  an OpenTelemetry SDK. Only those get a colour, as the others never appear in
  charts.
- Databases, queues and external APIs are found in outgoing spans, first match
  wins: database fields, messaging fields, a known service, a call that goes on
  as a span in another service, then the address. A public address is external,
  and an internal one is an unknown host.
- Whether a call goes on in another service is checked for a few spans per
  address, as looking up all of them would be slow.
- Messages are counted when sent, or when received if nothing traced sends them,
  so that a message doesn't count twice.
- Sources with only logs are hidden until picked, because a cluster has many of
  them. The type filter always counts them.
- A log without a trace ID is matched to a trace on service and time, and marked
  as approximate. The time has a margin, because clocks differ and logs can be
  written late. Entries that don't say which environment they are from are
  included.
- The end of a time range is exclusive and the start inclusive. When showing the
  logs around an entry, the entry itself comes first in the second half.
- An error started in the failed span that has no failed child. The spans above
  only passed it on.
- The usual time of a span is the median of the same service, operation and span
  kind in the hour before the trace. Failed spans are left out, and an operation
  with fewer than 10 spans has no usual time. Neither has an HTTP span whose name
  doesn't say which path it is for, such as `GET` or `ReverseProxy` from Traefik:
  its usual time would mix every page and file.
- VictoriaTraces doesn't store a span under its start time, so a linked span is
  looked up by its ID. A linked log is looked up by its time.
- When a whole call chain fails, the services in it have about the same error
  rate. The Services page then explains the one furthest down the chain, among
  those with at least 80% of the highest rate.
- A visit is every request with the same session ID. Only server spans count, and
  the first one with the ID in each trace, so a request that passes several
  services is one request.
- A page is a GET without a file extension that isn't a redirect, under `/api/`
  or under `/cdn-cgi/`, which Cloudflare answers itself. Spans don't say what the
  browser asked for, so this is a guess. A page answered with 304 still counts.
- A file belongs to the latest page on the same host, as spans don't say which
  page asked for it.
- What happened on a page comes from log events with the trace ID of the page:
  `page.visible`, `page.load` and `app.widget.click`. A page sends its time on
  screen every time it's hidden, so the parts are added up. They are looked for
  until 4 hours after the last request. Without them, or without a logs database,
  a visit is shown without this.
- Those events don't count when deciding whether a service logs trace IDs.
- Visits are read from 4 hours outside the time range on each side, so that one
  crossing its edge isn't cut. Only visits active inside the range are listed.
- A visit is mostly waiting, so when it is drawn as one trace, waits over half a
  second are drawn short and marked with their real length.
- New traces can't be searched right away, so the trace page retries for about
  45 seconds.
- Some services, such as scheduled jobs, only have internal spans. Their
  operations are listed from those.

## The server

- `/healthz` doesn't contact the databases, so a slow database never gets
  Fjordscope restarted.
- Unknown keys in the configuration are errors, so that a typo doesn't silently
  fall back to a default.
- An unexpected answer from a database is only logged. The UI shows messages
  that are known to be safe.

## The UI

- Orange, amber and red are never given to a service, because they read as
  problems.
- Colours follow the name and not the rank, so they stay put while values change.
- A chosen filter value stays visible when nothing matches it any more.
- Floating parts render inside the nearest element with `data-theme`, so a menu
  in a dark region stays dark.

## Tests and workflows

- The browser tests use a fake API typed with the types of the UI, so the two
  can't drift apart. The Go tests cover what the real API returns.
- Actions are pinned to a commit, because a tag can be moved to other code.
- Pull requests run code from strangers, so the token in the Test workflow can
  only read.
- vmauth has no authentication in the demo, so its ports are published on
  localhost only.
