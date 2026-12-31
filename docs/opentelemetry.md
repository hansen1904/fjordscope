# OpenTelemetry notes for Fjordscope

What to remember about OpenTelemetry when designing and building Fjordscope.

Main source: *OpenTelemetry For Dummies, Dash0 Special Edition* (Isaiah and
Nissen, Wiley, 2026), summarised in our own words. Page numbers are the printed
ones. Dash0 sells an observability product, so read its claims about "native"
tools with that in mind. Points marked **Update** come from the OpenTelemetry
project and were checked on 2026-12-20.

## The ideas that matter most

1. **Connect the signals.** The path to support is metric spike → trace → log,
   and back again (p. 57). Every screen should lead to the next clue.
2. **Context makes data useful.** Always show which service, which environment
   and which request something belongs to (p. 8).
3. **Show less, but the right things.** Group and filter before showing (p. 56).
   Healthy, repetitive data should stay in the background.
4. **Use OpenTelemetry's own words:** "attributes", not "tags" (p. 14).
5. **Let people see the raw data.** It helps them debug their instrumentation
   (p. 14).

## Resource attributes

A resource describes *what produced* the data. Span and log attributes describe
*what happened* (p. 33-34). Keep the two apart in the UI.

| Attribute | Use |
|---|---|
| `service.name` | The main identity. Should not contain the environment (p. 35) |
| `deployment.environment.name` | Required context next to the service (p. 35-36) |
| `service.version` | Finding out whether a release caused a problem (p. 21) |
| `cloud.region`, `host.id`, `container.name`, `k8s.pod.name` | Where it ran (p. 35-36) |

- The same service in production and staging must not be silently mixed.
- Values unique to each request, such as a user ID, belong on spans and logs,
  never on resources or metric labels (p. 37, 56).

## Traces

- A span has a name, start, end, attributes, IDs, and optionally events and a
  status (p. 25-26).
- **Missing parents are normal.** If context isn't passed on, the trace breaks or
  shows only the first service (p. 26). Show what is there and say it looks
  incomplete. The message should point to context propagation.
- **Sampling:** stored traces may be only a share of all requests (p. 27). Take
  rates from metrics. Counts taken from traces must say that they count *stored*
  traces.
- A status of "unset" is not an error.
- **Sessions:** `session.id` ties the requests of one visitor together. Each page
  is its own trace, so a visit is a list of traces and not one long trace.

## Logs

- A log record has a timestamp, severity text and number, body, attributes,
  resource, and optionally trace and span IDs (p. 20-21).
- Severity numbers: 1-4 TRACE, 5-8 DEBUG, 9-12 INFO, 13-16 WARN, 17-20 ERROR,
  21-24 FATAL. (From the OpenTelemetry log data model, not the book.)
- Exceptions come with a stack trace attribute, which needs a readable,
  multi-line view.
- Useful filters: service, environment, version, severity, trace ID (p. 21).

### What pages can report

The Visits page shows what happened on a page when its site sends these log
events, with the trace and span ID of the request that served the page. A page
can learn its trace from a `Server-Timing: traceparent;desc="00-…"` header. Ask
visitors before you collect this.

| Event name | Attributes |
|---|---|
| `page.visible` | `page.visible_ms`: time on screen since the last such event |
| `page.load` | `page.load.first_byte_ms`, `page.load.largest_paint_ms`, `page.load.finished_ms`: counted from when the page was opened |
| `app.widget.click` | `app.widget.name`: the text of the link or button. `page.click.target`: where a link goes |

`app.widget.click` and `app.widget.name` are OpenTelemetry's own names, still in
development. It has none for the others that we know of.

## Metrics

| Instrument | Meaning (p. 23) | Default chart |
|---|---|---|
| Counter | Only goes up | Rate |
| UpDownCounter | Goes up and down | Value |
| Gauge | Value right now | Value |
| Histogram | Distribution, such as latency | p50 / p95 / p99 |

- The core service view is requests, errors and duration (p. 32).
- Metrics lead to traces through shared attributes such as `http.route` and the
  environment (p. 31).
- Prometheus and OpenTelemetry work together; support both namings (p. 23-24).

## Sending data

- `service.name` and `deployment.environment.name` are the minimum (p. 36).
- Start with automatic instrumentation, then add manual spans (p. 46).
- Drop noise and remove sensitive data in the Collector, before storage (p. 61).

## Where the book is out of date

- **Update:** `db.system` (p. 25) is now `db.system.name`, and `db.statement` is
  `db.query.text`. `deployment.environment` is now `deployment.environment.name`,
  as the book says. Real data contains both, so accept old and new names.
  [Database migration](https://github.com/open-telemetry/semantic-conventions/blob/main/docs/non-normative/db-migration.md)
- **Update:** The API for adding span events (p. 47) is being deprecated in
  favour of logs linked to the span. Existing events must still be shown, so put
  events and logs on the same timeline.
  [Announcement](https://opentelemetry.io/blog/2026/deprecating-span-events/)
- **Update:** Profiles entered public alpha in March 2026. Not for production yet.
  [Announcement](https://opentelemetry.io/blog/2026/profiles-alpha)

## Gaps in Fjordscope today

Found by reading the code on 2026-12-20, most important first.

- [x] **Environment** has a field mapping, and every endpoint takes `env`.
- [x] **Resource attributes** are read from `processes[].tags`.
- [x] **Span events** are read from `spans[].logs`, exceptions included.
- [x] **Span links** are read from every reference that is not the parent. Links
      pointing *to* a span are not searched for yet.
- [x] **Incomplete traces**: spans whose parent is not stored are marked.
- [x] **FATAL** and **TRACE** are levels of their own.
- [x] **Severity number** is used when a log has no severity text.
- [x] **Raw data**: attributes can be viewed as JSON and copied.
- [x] **Demo data** sets environment, version, region and pod, and has
      exceptions, links and lost spans.

## Not now

Profiles, recordings of the screen or cursor, and AI summaries. None are needed to
follow a problem from metric to trace to log.
