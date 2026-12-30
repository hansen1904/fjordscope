package api

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	typeService  = "service"
	typeDatabase = "database"
	typeQueue    = "queue"
	typeExternal = "external"
	typeUnknown  = "unknown"
	typeLogs     = "logs"
)

const (
	inferredLimit  = 1000
	sampledCalls   = 5
	minSeenSeconds = 60
	consumerKind   = "5"
)

var (
	hostFields      = []string{"span_attr:server.address", "span_attr:net.peer.name"}
	targetFields    = slices.Concat([]string{"span_attr:peer.service", "span_attr:messaging.destination.name"}, hostFields)
	databaseFields  = []string{"span_attr:db.system.name", "span_attr:db.system"}
	messagingFields = []string{"span_attr:messaging.system"}
	systemFields    = slices.Concat(databaseFields, messagingFields)

	internalSuffixes = []string{".local", ".localhost", ".localdomain", ".internal", ".intranet", ".lan", ".home.arpa", ".svc"}
)

type entity struct {
	place
	kind string
}

type calls struct {
	entity
	host, system, filter string
	consumed             bool
	hits, errors, p95    float64
	first                time.Time
	spanIDs              []string
}

func presentField(f map[string]string, names []string) string {
	for _, n := range names {
		if f[n] != "" {
			return n
		}
	}
	return ""
}

func isInternalHost(host string, namespaces map[string]bool) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if ip, err := netip.ParseAddr(strings.Trim(host, "[]")); err == nil {
		return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsUnspecified()
	}
	_, rest, dotted := strings.Cut(host, ".")
	return !dotted || namespaces[rest] || slices.ContainsFunc(internalSuffixes, func(s string) bool { return strings.HasSuffix(host, s) })
}

func callsService(c calls, services, namespaces map[string]bool) bool {
	first, _, _ := strings.Cut(c.host, ".")
	return services[c.service] || services[c.host] || services[first] && isInternalHost(c.host, namespaces)
}

func (s *Server) outgoingCalls(ctx context.Context, tr timeRange, env string) ([]calls, bool, error) {
	sig := s.spanSignal()
	var by []string
	for _, f := range unique(slices.Concat([]string{"kind"}, sig.environment, targetFields, systemFields)) {
		by = append(by, strconv.Quote(f))
	}
	filters := []string{sig.base, fmt.Sprintf(`(%s or (kind:=%q %q:*))`, outgoingSpans, consumerKind, messagingFields[0])}
	if env != allEnvironments {
		filters = append(filters, environmentFilter(sig.environment, env))
	}
	body, err := s.query(ctx, sig.backend, "/select/logsql/query", url.Values{
		"query": {fmt.Sprintf(`* | stats by (%s) count() hits, count() if (status_code:="2") errors, quantile(0.95, duration) p95,
			min(_time) first, uniq_values(span_id) limit %d ids | sort by (hits desc) limit %d`, strings.Join(by, ", "), sampledCalls, inferredLimit)},
		"extra_filters": filters,
		"start":         {tr.start.UTC().Format(time.RFC3339Nano)}, "end": {tr.end.UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return nil, false, err
	}
	var out []calls
	groups := 0
	err = eachLine(body, func(f map[string]string) {
		groups++
		named := presentField(f, slices.Concat(targetFields, systemFields))
		if named == "" {
			return
		}
		num := func(k string) float64 { v, _ := strconv.ParseFloat(f[k], 64); return v }
		c := calls{
			entity: entity{place: place{f[named], firstField(f, sig.environment)}},
			host:   firstField(f, hostFields), system: firstField(f, systemFields), filter: named + "=" + f[named],
			consumed: f["kind"] == consumerKind, hits: num("hits"), errors: num("errors"), p95: num("p95") / 1e9, first: tr.start,
		}
		if t, err := time.Parse(time.RFC3339Nano, f["first"]); err == nil {
			c.first = t
		}
		switch {
		case firstField(f, databaseFields) != "":
			c.kind = typeDatabase
		case firstField(f, messagingFields) != "":
			c.kind = typeQueue
		default:
			_ = json.Unmarshal([]byte(f["ids"]), &c.spanIDs)
		}
		out = append(out, c)
	})
	return out, groups >= inferredLimit, err
}

func (s *Server) continuedSpans(ctx context.Context, tr timeRange, found []calls) (map[string]bool, error) {
	ids := map[string]bool{}
	for _, c := range found {
		for _, id := range c.spanIDs {
			ids[id] = true
		}
	}
	out := map[string]bool{}
	if len(ids) == 0 {
		return out, nil
	}
	sig := s.spanSignal()
	body, err := s.query(ctx, sig.backend, "/select/logsql/query", url.Values{
		"query":         {`* | stats by ("parent_span_id") count() hits`},
		"extra_filters": {sig.base, incomingSpans, inValues("parent_span_id", ids)},
		"start":         {tr.start.UTC().Format(time.RFC3339Nano)}, "end": {tr.end.Add(time.Minute).UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return nil, err
	}
	err = eachLine(body, func(f map[string]string) { out[f["parent_span_id"]] = true })
	return out, err
}

func (s *Server) inferred(ctx context.Context, tr timeRange, found []calls, places map[place]*placeInfo) ([]Service, error) {
	services, namespaces := map[string]bool{}, map[string]bool{}
	for p, info := range places {
		if info.instrumented {
			services[p.service] = true
		}
		if info.namespace != "" {
			namespaces[info.namespace] = true
		}
	}
	found = slices.DeleteFunc(slices.Clone(found), func(c calls) bool { return c.kind == "" && callsService(c, services, namespaces) })
	continued, err := s.continuedSpans(ctx, tr, found)
	if err != nil {
		return nil, err
	}
	traced := map[string]bool{}
	for _, c := range found {
		if slices.ContainsFunc(c.spanIDs, func(id string) bool { return continued[id] }) {
			traced[c.service] = true
		}
	}
	merged := map[entity]*calls{}
	slices.SortStableFunc(found, func(a, b calls) int {
		if a.consumed == b.consumed {
			return 0
		}
		if b.consumed {
			return -1
		}
		return 1
	})
	for _, c := range found {
		if c.kind == "" {
			if traced[c.service] {
				continue
			}
			c.kind = typeExternal
			if isInternalHost(firstNonEmpty(c.host, c.service), namespaces) {
				c.kind = typeUnknown
			}
		}
		m := merged[c.entity]
		if m == nil {
			merged[c.entity] = &c
			continue
		}
		if c.consumed && !m.consumed {
			continue
		}
		m.hits, m.errors, m.p95 = m.hits+c.hits, m.errors+c.errors, math.Max(m.p95, c.p95)
		if c.first.Before(m.first) {
			m.first = c.first
		}
	}
	out := []Service{}
	for _, m := range merged {
		rate, ratio := m.hits/math.Max(minSeenSeconds, tr.end.Sub(m.first).Seconds()), 0.0
		if m.hits > 0 {
			ratio = m.errors / m.hits
		}
		out = append(out, Service{
			Name: m.service, Environment: m.environment, Type: m.kind, System: m.system, Filter: m.filter,
			Rate: &rate, ErrorRatio: &ratio, P95: &m.p95, Signals: []string{}, Attributes: map[string][]string{},
		})
	}
	return out, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
