package config

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"slices"

	"go.yaml.in/yaml/v3"
)

type Config struct {
	Backends       Backends        `yaml:"backends"`
	Fields         Fields          `yaml:"fields"`
	Metrics        Metrics         `yaml:"metrics"`
	ServiceFilters []ServiceFilter `yaml:"service_filters"`
}

type ServiceFilter struct {
	Key    string   `yaml:"key"`
	Fields []string `yaml:"fields"`
}

const (
	KeyServiceNamespace = "service-namespace"
	KeyLanguage         = "language"
)

var (
	filterKey    = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)
	reservedKeys = []string{"env", "namespace", "health", "signal", "service", "type", KeyServiceNamespace, KeyLanguage}
)

func (c Config) AttributeFilters() []ServiceFilter {
	return append([]ServiceFilter{
		{KeyServiceNamespace, c.Fields.ServiceNamespace},
		{KeyLanguage, c.Fields.Language},
	}, c.ServiceFilters...)
}

type Backends struct {
	Metrics string `yaml:"metrics"`
	Logs    string `yaml:"logs"`
	Traces  string `yaml:"traces"`
}

type Fields struct {
	Service          []string `yaml:"service"`
	TraceID          []string `yaml:"trace_id"`
	SpanID           []string `yaml:"span_id"`
	Level            []string `yaml:"level"`
	SeverityNumber   []string `yaml:"severity_number"`
	Environment      []string `yaml:"environment"`
	Version          []string `yaml:"version"`
	Namespace        []string `yaml:"namespace"`
	Pod              []string `yaml:"pod"`
	ServiceNamespace []string `yaml:"service_namespace"`
	Language         []string `yaml:"language"`
	Session          []string `yaml:"session"`
}

type Metrics struct {
	DurationHistogram string `yaml:"duration_histogram"`
	ErrorFilter       string `yaml:"error_filter"`
}

func Default() Config {
	return Config{
		Fields: Fields{
			Service: []string{"service.name", "service_name", "service", "app", "job"},
			TraceID: []string{"trace_id", "traceId", "traceID", "TraceId"},
			SpanID:  []string{"span_id", "spanId", "spanID", "SpanId"},
			Level:   []string{"severity_text", "level", "severity"},

			SeverityNumber: []string{"severity_number"},
			Environment:    []string{"deployment.environment.name", "deployment.environment", "environment", "env"},
			Version:        []string{"service.version", "service_version", "version"},
			Namespace:      []string{"k8s.namespace.name", "kubernetes.namespace_name", "namespace"},
			Pod:            []string{"k8s.pod.name", "kubernetes.pod_name", "pod"},

			ServiceNamespace: []string{"service.namespace", "service_namespace"},
			Language:         []string{"telemetry.sdk.language"},
			Session:          []string{"session.id"},
		},
		Metrics: Metrics{
			DurationHistogram: "http_server_request_duration_seconds",
			ErrorFilter:       `http_response_status_code=~"5.."`,
		},
	}
}

func Load(path string) (Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	return parse(b)
}

func parse(b []byte) (Config, error) {
	c := Default()
	dec := yaml.NewDecoder(bytes.NewReader(b))
	dec.KnownFields(true)
	if err := dec.Decode(&c); err != nil && !errors.Is(err, io.EOF) {
		return c, err
	}
	return c, c.validate()
}

func (c Config) validate() error {
	seen := slices.Clone(reservedKeys)
	for _, f := range c.ServiceFilters {
		if !filterKey.MatchString(f.Key) {
			return fmt.Errorf("service_filters: key %q must be lower case letters, digits and dashes, starting with a letter", f.Key)
		}
		if slices.Contains(seen, f.Key) {
			return fmt.Errorf("service_filters: key %q is already in use", f.Key)
		}
		if len(f.Fields) == 0 || slices.Contains(f.Fields, "") {
			return fmt.Errorf("service_filters: %q needs the names of its fields", f.Key)
		}
		seen = append(seen, f.Key)
	}
	if c.Backends == (Backends{}) {
		return errors.New("configure at least one of backends.metrics, backends.logs and backends.traces")
	}
	for name, raw := range map[string]string{"metrics": c.Backends.Metrics, "logs": c.Backends.Logs, "traces": c.Backends.Traces} {
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			return fmt.Errorf("backends.%s must be an http or https URL", name)
		}
	}
	if len(c.Fields.Service) == 0 || len(c.Fields.TraceID) == 0 {
		return errors.New("fields.service and fields.trace_id need at least one name each")
	}
	return nil
}
