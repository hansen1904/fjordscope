package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/hansen1904/fjordscope/internal/config"
)

type kubeResponse struct {
	Found     bool
	Resources []KubeResource
	Series    map[string][]Point
	Warnings  []string
	Error     string
}

func kubeBackend(t *testing.T, state, recent, cpu string) (string, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var queries []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.FormValue("query")
		mu.Lock()
		queries = append(queries, q)
		mu.Unlock()
		result := ""
		switch {
		case r.URL.Path == "/select/logsql/query":
			if strings.Contains(q, "resource_attr:") {
				fmt.Fprintln(w, `{"resource_attr:service.name":"web","resource_attr:deployment.environment.name":"prod","resource_attr:k8s.namespace.name":"shop","resource_attr:k8s.pod.name":"web-7d9f8b6c5d-x2k4p","hits":"3"}`)
			}
			return
		case strings.Contains(q, "min_over_time"):
			result = recent
		case strings.HasPrefix(q, "max by (__name__"):
			result = state
		case strings.HasPrefix(q, "sum by (cluster, namespace, pod) (rate("):
			result = cpu
		}
		fmt.Fprintf(w, `{"data":{"result":[%s]}}`, result)
	}))
	t.Cleanup(srv.Close)
	return srv.URL, func() []string { mu.Lock(); defer mu.Unlock(); return queries }
}

func kubeCall(t *testing.T, backend, path string) (int, kubeResponse) {
	t.Helper()
	cfg := config.Default()
	cfg.Backends = config.Backends{Metrics: backend, Logs: backend, Traces: backend}
	rec := httptest.NewRecorder()
	New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	var got kubeResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	return rec.Code, got
}

func series(name, labels, value string) string {
	return fmt.Sprintf(`{"metric":{"__name__":%q%s},"value":[1,%q]}`, name, labels, value)
}

func find(t *testing.T, resources []KubeResource, kind, name string) KubeResource {
	t.Helper()
	for _, r := range resources {
		if r.Kind == kind && r.Name == name {
			return r
		}
	}
	t.Fatalf("no %s %s in %+v", kind, name, resources)
	return KubeResource{}
}

const (
	otelPod = `,"k8s_namespace_name":"shop","k8s_pod_name":"web-7d9f8b6c5d-x2k4p","k8s_node_name":"n1"`
	promPod = `,"namespace":"shop","pod":"web-7d9f8b6c5d-x2k4p"`
)

func TestKubernetesNamingSchemes(t *testing.T) {
	otel := strings.Join([]string{
		series("k8s_deployment_desired", `,"k8s_namespace_name":"shop","k8s_deployment_name":"web"`, "2"),
		series("k8s_deployment_available", `,"k8s_namespace_name":"shop","k8s_deployment_name":"web"`, "1"),
		series("k8s_pod_phase", otelPod, "2"),
		series("k8s_container_ready", otelPod+`,"k8s_container_name":"app"`, "0"),
		series("k8s_container_restarts", otelPod+`,"k8s_container_name":"app"`, "4"),
		series("k8s_container_memory_limit_bytes", otelPod+`,"k8s_container_name":"app"`, "200"),
		series("k8s_pod_cpu_usage", otelPod, "0.25"),
		series("k8s_node_condition_ready", `,"k8s_node_name":"n1"`, "1"),
		series("k8s_node_memory_working_set_bytes", `,"k8s_node_name":"n1"`, "300"),
		series("k8s_node_memory_available_bytes", `,"k8s_node_name":"n1"`, "700"),
		series("k8s_namespace_phase", `,"k8s_namespace_name":"shop"`, "1"),
	}, ",")
	prom := strings.Join([]string{
		series("kube_deployment_spec_replicas", `,"namespace":"shop","deployment":"web"`, "2"),
		series("kube_deployment_status_replicas_available", `,"namespace":"shop","deployment":"web"`, "1"),
		series("kube_pod_status_phase", promPod+`,"phase":"Pending"`, "0"),
		series("kube_pod_status_phase", promPod+`,"phase":"Running"`, "1"),
		series("kube_pod_info", promPod+`,"node":"n1","created_by_kind":"ReplicaSet","created_by_name":"web-7d9f8b6c5d"`, "1"),
		series("kube_pod_container_status_ready", promPod+`,"container":"app"`, "0"),
		series("kube_pod_container_status_restarts_total", promPod+`,"container":"app"`, "4"),
		series("kube_pod_container_resource_limits", promPod+`,"container":"app","resource":"memory"`, "200"),
		series("kube_node_status_condition", `,"node":"n1","condition":"Ready","status":"true"`, "1"),
		series("kube_node_status_allocatable", `,"node":"n1","resource":"memory"`, "1000"),
		series("kube_namespace_status_phase", `,"namespace":"shop","phase":"Active"`, "1"),
	}, ",")
	for name, tc := range map[string]struct{ state, recent, cpu string }{
		"OpenTelemetry":      {otel, `{"metric":{"k8s_namespace_name":"shop","k8s_pod_name":"web-7d9f8b6c5d-x2k4p"},"value":[1,"2"]}`, ""},
		"kube-state-metrics": {prom, `{"metric":{"namespace":"shop","pod":"web-7d9f8b6c5d-x2k4p"},"value":[1,"2"]}`, `{"metric":{"namespace":"shop","pod":"web-7d9f8b6c5d-x2k4p"},"value":[1,"0.25"]}`},
	} {
		t.Run(name, func(t *testing.T) {
			url, _ := kubeBackend(t, tc.state, tc.recent, tc.cpu)
			code, got := kubeCall(t, url, "/api/kubernetes")
			if code != 200 || !got.Found || len(got.Resources) != 4 {
				t.Fatalf("status %d: %+v", code, got)
			}
			pod := find(t, got.Resources, "pod", "web-7d9f8b6c5d-x2k4p")
			if pod.Status != "Restarting" || pod.Health != "critical" || pod.Workload != "web" || pod.WorkloadKind != "Deployment" || pod.Node != "n1" {
				t.Errorf("wrong pod: %+v", pod)
			}
			if *pod.Restarts != 4 || pod.RecentRestarts != 2 || *pod.CPU != 0.25 || *pod.MemoryLimit != 200 || pod.CPULimit != nil {
				t.Errorf("wrong numbers: %+v", pod)
			}
			if fmt.Sprint(pod.Services) != "[{web prod}]" {
				t.Errorf("wrong services: %v", pod.Services)
			}
			if d := find(t, got.Resources, "deployment", "web"); d.Status != "Degraded" || d.Pods != 1 || *d.Restarts != 4 || *d.CPU != 0.25 {
				t.Errorf("wrong deployment: %+v", d)
			}
			if n := find(t, got.Resources, "node", "n1"); n.Status != "Ready" || n.Pods != 1 || *n.MemoryLimit != 1000 {
				t.Errorf("wrong node: %+v", n)
			}
			if n := find(t, got.Resources, "namespace", "shop"); n.Status != "Active" || n.Pods != 1 {
				t.Errorf("wrong namespace: %+v", n)
			}
			if _, only := kubeCall(t, url, "/api/kubernetes?service=web&env=prod"); len(only.Resources) != 1 {
				t.Errorf("want only the pod of the service, got %+v", only.Resources)
			}
			if _, none := kubeCall(t, url, "/api/kubernetes?service=web&env=staging"); len(none.Resources) != 0 || !none.Found {
				t.Errorf("want no pods in staging, got %+v", none.Resources)
			}
		})
	}
}

func TestKubernetesWithoutMetrics(t *testing.T) {
	url, _ := kubeBackend(t, "", "", "")
	if code, got := kubeCall(t, url, "/api/kubernetes"); code != 200 || got.Found || got.Resources == nil {
		t.Errorf("status %d: %+v", code, got)
	}
}

func TestPodStatus(t *testing.T) {
	for _, tc := range []struct {
		phase                     string
		ready, containers, recent int
		wantStatus, wantHealth    string
	}{
		{"Running", 2, 2, 5, "Running", "ok"}, {"Running", 1, 2, 0, "Not ready", "warning"}, {"Running", 1, 2, 1, "Restarting", "critical"},
		{"Succeeded", 0, 1, 0, "Completed", "ok"}, {"Failed", 0, 1, 0, "Failed", "critical"}, {"Pending", 0, 1, 0, "Pending", "warning"}, {"", 0, 0, 0, "Unknown", "unknown"},
	} {
		if status, health := podStatus(tc.phase, tc.ready, tc.containers, tc.recent); status != tc.wantStatus || health != tc.wantHealth {
			t.Errorf("%+v: got %s, %s", tc, status, health)
		}
	}
}

func TestPodsOfDeployment(t *testing.T) {
	re := regexp.MustCompile("^(?:" + podsOfDeployment("web.a") + ")$")
	for name, want := range map[string]bool{
		"web.a-7d9f8b6c5d-x2k4p": true, "web.a-api-7d9f8b6c5d-x2k4p": false, "web.a-agent-x2k4p": false, "webxa-7d9f8b6c5d-x2k4p": false, "web.a-0": false,
	} {
		if re.MatchString(name) != want {
			t.Errorf("%s: want %v", name, want)
		}
	}
}

func TestKubernetesUsage(t *testing.T) {
	url, queries := kubeBackend(t, "", "", "")
	if code, got := kubeCall(t, url, `/api/kubernetes/usage?kind=pod&namespace=shop&name=x%22%7D`); code != 200 || got.Series["cpu"] == nil || got.Series["memory"] == nil {
		t.Errorf("status %d: %+v", code, got)
	}
	for _, q := range queries() {
		if !strings.Contains(q, `k8s_pod_name="x\"}"`) || !strings.Contains(q, `pod="x\"}"`) {
			t.Errorf("the name must be quoted: %s", q)
		}
	}
	for _, path := range []string{"kind=pod", "kind=secret&name=x"} {
		if code, got := kubeCall(t, url, "/api/kubernetes/usage?"+path); code != 400 || got.Error == "" {
			t.Errorf("%s: status %d", path, code)
		}
	}
}

func TestPlaceFilters(t *testing.T) {
	s := New(config.Default())
	if got, want := s.fieldFilter(s.logSignal(), "pod", "a"), `("k8s.pod.name":="a" or "kubernetes.pod_name":="a" or "pod":="a")`; got != want {
		t.Errorf("got %s, want %s", got, want)
	}
	if got := s.fieldFilter(s.spanSignal(), "namespace", "a"); !strings.HasPrefix(got, `("resource_attr:k8s.namespace.name":="a"`) {
		t.Errorf("got %s", got)
	}
}
