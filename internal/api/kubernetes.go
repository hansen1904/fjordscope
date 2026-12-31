package api

import (
	"cmp"
	"context"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	kindNamespace  = "namespace"
	kindDeployment = "deployment"
	kindPod        = "pod"
	kindNode       = "node"

	healthCritical = "critical"
	healthWarning  = "warning"
	healthOK       = "ok"
	healthUnknown  = "unknown"
)

const kubeFresh = "[2m]"

type KubeResource struct {
	Kind           string   `json:"kind"`
	Cluster        string   `json:"cluster"`
	Namespace      string   `json:"namespace"`
	Name           string   `json:"name"`
	Status         string   `json:"status"`
	Health         string   `json:"health"`
	Node           string   `json:"node"`
	WorkloadKind   string   `json:"workloadKind"`
	Workload       string   `json:"workload"`
	Ready          *int     `json:"ready"`
	Desired        *int     `json:"desired"`
	Pods           int      `json:"pods"`
	Restarts       *int     `json:"restarts"`
	RecentRestarts int      `json:"recentRestarts"`
	CPU            *float64 `json:"cpu"`
	CPULimit       *float64 `json:"cpuLimit"`
	Memory         *float64 `json:"memory"`
	MemoryLimit    *float64 `json:"memoryLimit"`

	Services []PodService `json:"services"`
}

type PodService struct {
	Name        string `json:"name"`
	Environment string `json:"environment"`
}

type kubeKey struct{ kind, cluster, namespace, name string }

type container struct {
	ready                 bool
	restarts              int
	cpuLimit, memoryLimit float64
}

type kubeObject struct {
	key         kubeKey
	labels      map[string]string
	phase       string
	desired     *int
	available   *int
	condition   *float64
	cpu, memory *float64
	memoryFree  *float64

	cpuAllocatable, memoryAllocatable *float64

	containers map[string]*container
}

type kubeState map[kubeKey]*kubeObject

func (k kubeState) at(key kubeKey) *kubeObject {
	o := k[key]
	if o == nil {
		o = &kubeObject{key: key, labels: map[string]string{}, containers: map[string]*container{}}
		k[key] = o
	}
	return o
}

func (o *kubeObject) container(name string) *container {
	c := o.containers[name]
	if c == nil {
		c = &container{}
		o.containers[name] = c
	}
	return c
}

var kubeLabels = map[string][]string{
	"cluster":        {"k8s_cluster_name", "cluster"},
	"namespace":      {"k8s_namespace_name", "namespace"},
	"pod":            {"k8s_pod_name", "pod"},
	"node":           {"k8s_node_name", "node"},
	"container":      {"k8s_container_name", "container"},
	"deployment":     {"k8s_deployment_name", "deployment"},
	"replicaset":     {"k8s_replicaset_name"},
	"statefulset":    {"k8s_statefulset_name"},
	"daemonset":      {"k8s_daemonset_name"},
	"job":            {"k8s_job_name"},
	"cronjob":        {"k8s_cronjob_name"},
	"createdByKind":  {"created_by_kind"},
	"createdByName":  {"created_by_name"},
	"phase":          {"phase"},
	"resource":       {"resource"},
	"conditionValue": {"status"},
}

var kubeMetrics = []string{
	"k8s_namespace_phase",
	"k8s_deployment_desired", "k8s_deployment_available",
	"k8s_pod_phase", "k8s_pod_cpu_usage", "k8s_pod_memory_working_set(_bytes)?",
	"k8s_container_ready", "k8s_container_restarts", "k8s_container_cpu_limit", "k8s_container_memory_limit(_bytes)?",
	"k8s_node_condition_ready", "k8s_node_cpu_usage", "k8s_node_memory_(working_set|available)(_bytes)?",
	"k8s_node_allocatable_cpu", "k8s_node_allocatable_memory(_bytes)?",
	"kube_deployment_spec_replicas", "kube_deployment_status_replicas_available",
	"kube_pod_info", "kube_pod_container_status_ready", "kube_pod_container_status_restarts_total",
}

func by(names ...string) string {
	var out []string
	for _, n := range names {
		out = append(out, kubeLabels[n]...)
	}
	return strings.Join(out, ", ")
}

func kubeStateQuery() string {
	labels := make([]string, 0, len(kubeLabels))
	for n := range kubeLabels {
		labels = append(labels, n)
	}
	slices.Sort(labels)
	selectors := []string{
		`__name__=~"` + strings.Join(kubeMetrics, "|") + `"`,
		`__name__=~"kube_namespace_status_phase|kube_pod_status_phase"`,
		`__name__="kube_node_status_condition",condition="Ready",status="true"`,
		`__name__=~"kube_node_status_allocatable|kube_pod_container_resource_limits",resource=~"cpu|memory"`,
	}
	return fmt.Sprintf("max by (__name__, %s) (last_over_time({%s}%s))", by(labels...), strings.Join(selectors, " or "), kubeFresh)
}

const (
	cadvisorCPU    = `rate(container_cpu_usage_seconds_total{%s}[5m])`
	cadvisorMemory = `last_over_time(container_memory_working_set_bytes{%s}` + kubeFresh + `)`

	cadvisorContainers = `pod!="",container!="",container!="POD"`
	cadvisorNode       = `id="/"`
)

const kubeRestarts = `__name__=~"k8s_container_restarts|kube_pod_container_status_restarts_total"`

var podPhases = []string{"", "Pending", "Running", "Succeeded", "Failed", "Unknown"}

func (k kubeState) add(name string, labels map[string]string, value float64) {
	get := func(n string) string { return firstField(labels, kubeLabels[n]) }
	cluster, namespace := get("cluster"), get("namespace")
	object := func(kind string) *kubeObject {
		key := kubeKey{kind: kind, cluster: cluster, name: get(kind)}
		if kind == kindPod || kind == kindDeployment {
			key.namespace = namespace
		}
		if key.name == "" {
			return &kubeObject{labels: map[string]string{}, containers: map[string]*container{}}
		}
		o := k.at(key)
		if kind == kindPod {
			for _, n := range []string{"node", "deployment", "replicaset", "statefulset", "daemonset", "job", "cronjob", "createdByKind", "createdByName"} {
				if v := get(n); v != "" {
					o.labels[n] = v
				}
			}
		}
		return o
	}
	whole := int(value)
	switch strings.TrimSuffix(name, "_bytes") {
	case "k8s_namespace_phase":
		object(kindNamespace).phase = map[bool]string{true: "Active", false: "Terminating"}[value == 1]
	case "kube_namespace_status_phase":
		if value == 1 {
			object(kindNamespace).phase = get("phase")
		}
	case "k8s_deployment_desired", "kube_deployment_spec_replicas":
		object(kindDeployment).desired = &whole
	case "k8s_deployment_available", "kube_deployment_status_replicas_available":
		object(kindDeployment).available = &whole
	case "k8s_pod_phase":
		if whole > 0 && whole < len(podPhases) {
			object(kindPod).phase = podPhases[whole]
		}
	case "kube_pod_status_phase":
		if value == 1 {
			object(kindPod).phase = get("phase")
		}
	case "kube_pod_info":
		object(kindPod)
	case "k8s_pod_cpu_usage":
		object(kindPod).cpu = &value
	case "k8s_pod_memory_working_set":
		object(kindPod).memory = &value
	case "k8s_container_ready", "kube_pod_container_status_ready":
		object(kindPod).container(get("container")).ready = value == 1
	case "k8s_container_restarts", "kube_pod_container_status_restarts_total":
		object(kindPod).container(get("container")).restarts = whole
	case "k8s_container_cpu_limit":
		object(kindPod).container(get("container")).cpuLimit = value
	case "k8s_container_memory_limit":
		object(kindPod).container(get("container")).memoryLimit = value
	case "kube_pod_container_resource_limits":
		if c := object(kindPod).container(get("container")); get("resource") == "cpu" {
			c.cpuLimit = value
		} else {
			c.memoryLimit = value
		}
	case "k8s_node_condition_ready", "kube_node_status_condition":
		object(kindNode).condition = &value
	case "k8s_node_cpu_usage":
		object(kindNode).cpu = &value
	case "k8s_node_memory_working_set":
		object(kindNode).memory = &value
	case "k8s_node_memory_available":
		object(kindNode).memoryFree = &value
	case "k8s_node_allocatable_cpu":
		object(kindNode).cpuAllocatable = &value
	case "k8s_node_allocatable_memory":
		object(kindNode).memoryAllocatable = &value
	case "kube_node_status_allocatable":
		if o := object(kindNode); get("resource") == "cpu" {
			o.cpuAllocatable = &value
		} else {
			o.memoryAllocatable = &value
		}
	}
}

const generatedName = "[bcdfghjklmnpqrstvwxz2456789]"

var (
	replicaSetName = regexp.MustCompile(`^(.+)-` + generatedName + `{1,10}$`)
	replicaPodName = regexp.MustCompile(`^(.+)-` + generatedName + `{1,10}-` + generatedName + `{5}$`)
)

func podsOfDeployment(name string) string {
	return regexp.QuoteMeta(name) + "-" + generatedName + "{1,10}-" + generatedName + "{5}"
}

func (k kubeState) workload(pod *kubeObject) (kind, name string) {
	known := func(name string) bool {
		_, ok := k[kubeKey{kindDeployment, pod.key.cluster, pod.key.namespace, name}]
		return ok
	}
	for _, w := range []struct{ label, kind string }{
		{"deployment", "Deployment"}, {"statefulset", "StatefulSet"}, {"daemonset", "DaemonSet"}, {"cronjob", "CronJob"}, {"job", "Job"},
	} {
		if v := pod.labels[w.label]; v != "" {
			return w.kind, v
		}
	}
	replicaSet := pod.labels["replicaset"]
	if pod.labels["createdByKind"] == "ReplicaSet" {
		replicaSet = pod.labels["createdByName"]
	}
	if m := replicaSetName.FindStringSubmatch(replicaSet); m != nil && known(m[1]) {
		return "Deployment", m[1]
	}
	if replicaSet != "" {
		return "ReplicaSet", replicaSet
	}
	if owner := pod.labels["createdByKind"]; owner != "" && owner != "<none>" {
		return owner, pod.labels["createdByName"]
	}
	if m := replicaPodName.FindStringSubmatch(pod.key.name); m != nil && known(m[1]) {
		return "Deployment", m[1]
	}
	return "", ""
}

func podStatus(phase string, ready, containers, recentRestarts int) (status, health string) {
	switch phase {
	case "Pending", "Unknown":
		return phase, healthWarning
	case "Failed":
		return phase, healthCritical
	case "Succeeded":
		return "Completed", healthOK
	case "Running":
		switch {
		case ready == containers:
			return phase, healthOK
		case recentRestarts > 0:
			return "Restarting", healthCritical
		}
		return "Not ready", healthWarning
	}
	return "Unknown", healthUnknown
}

func deploymentStatus(desired, available *int) (status, health string) {
	switch {
	case desired == nil || available == nil:
		return "Unknown", healthUnknown
	case *desired == 0:
		return "Scaled to zero", healthOK
	case *available == 0:
		return "Unavailable", healthCritical
	case *available < *desired:
		return "Degraded", healthWarning
	}
	return "Available", healthOK
}

func addTo(total **float64, v *float64) {
	if v == nil {
		return
	}
	sum := *v
	if *total != nil {
		sum += **total
	}
	*total = &sum
}

func (r *KubeResource) include(pod KubeResource) {
	r.Pods++
	if pod.Restarts != nil {
		sum := *pod.Restarts
		if r.Restarts != nil {
			sum += *r.Restarts
		}
		r.Restarts = &sum
	}
	r.RecentRestarts += pod.RecentRestarts
	if r.Kind != kindNode {
		addTo(&r.CPU, pod.CPU)
		addTo(&r.Memory, pod.Memory)
	}
	if r.Kind != kindDeployment || pod.Status == "Completed" {
		return
	}
	if r.Pods == 1 {
		r.CPULimit, r.MemoryLimit = pod.CPULimit, pod.MemoryLimit
		return
	}
	r.CPULimit, r.MemoryLimit = sumOfBoth(r.CPULimit, pod.CPULimit), sumOfBoth(r.MemoryLimit, pod.MemoryLimit)
}

func sumOfBoth(a, b *float64) *float64 {
	if a == nil || b == nil {
		return nil
	}
	sum := *a + *b
	return &sum
}

func (k kubeState) podResource(o *kubeObject, recentRestarts int) KubeResource {
	r := KubeResource{
		Kind: kindPod, Cluster: o.key.cluster, Namespace: o.key.namespace, Name: o.key.name, Node: o.labels["node"],
		CPU: o.cpu, Memory: o.memory, RecentRestarts: recentRestarts, Services: []PodService{},
	}
	r.WorkloadKind, r.Workload = k.workload(o)
	ready, total := 0, len(o.containers)
	if total > 0 {
		restarts, cpu, memory, cpuLimits, memoryLimits := 0, 0.0, 0.0, 0, 0
		for _, c := range o.containers {
			restarts += c.restarts
			cpu, memory = cpu+c.cpuLimit, memory+c.memoryLimit
			if c.ready {
				ready++
			}
			if c.cpuLimit > 0 {
				cpuLimits++
			}
			if c.memoryLimit > 0 {
				memoryLimits++
			}
		}
		r.Ready, r.Desired, r.Restarts = &ready, &total, &restarts
		if cpuLimits == total {
			r.CPULimit = &cpu
		}
		if memoryLimits == total {
			r.MemoryLimit = &memory
		}
	}
	r.Status, r.Health = podStatus(o.phase, ready, total, recentRestarts)
	return r
}

func (k kubeState) resources(recent map[kubeKey]int) []KubeResource {
	groups := map[kubeKey]*KubeResource{}
	group := func(key kubeKey) *KubeResource {
		if groups[key] == nil {
			groups[key] = &KubeResource{
				Kind: key.kind, Cluster: key.cluster, Namespace: key.namespace, Name: key.name,
				Status: "Unknown", Health: healthUnknown, Services: []PodService{},
			}
		}
		return groups[key]
	}
	out := []KubeResource{}
	for key, o := range k {
		if key.kind == kindPod {
			pod := k.podResource(o, recent[key])
			out = append(out, pod)
			if pod.Namespace != "" {
				group(kubeKey{kindNamespace, key.cluster, "", pod.Namespace}).include(pod)
			}
			if pod.Node != "" {
				group(kubeKey{kindNode, key.cluster, "", pod.Node}).include(pod)
			}
			if pod.WorkloadKind == "Deployment" {
				group(kubeKey{kindDeployment, key.cluster, pod.Namespace, pod.Workload}).include(pod)
			}
			continue
		}
		r := group(key)
		switch key.kind {
		case kindNamespace:
			r.Status, r.Health = o.phase, healthOK
			if o.phase == "Terminating" {
				r.Health = healthWarning
			}
		case kindDeployment:
			r.Ready, r.Desired = o.available, o.desired
			r.Status, r.Health = deploymentStatus(o.desired, o.available)
		case kindNode:
			r.CPU, r.Memory, r.CPULimit, r.MemoryLimit = o.cpu, o.memory, o.cpuAllocatable, o.memoryAllocatable
			if r.MemoryLimit == nil {
				r.MemoryLimit = sumOfBoth(o.memory, o.memoryFree)
			}
			if o.condition != nil {
				r.Status, r.Health = "Not ready", healthCritical
				if *o.condition == 1 {
					r.Status, r.Health = "Ready", healthOK
				}
			}
		}
	}
	for _, r := range groups {
		out = append(out, *r)
	}
	slices.SortFunc(out, func(a, b KubeResource) int {
		return cmp.Or(cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.Name, b.Name), cmp.Compare(a.Namespace, b.Namespace), cmp.Compare(a.Cluster, b.Cluster))
	})
	return out
}

func (s *Server) kubeState(ctx context.Context, tr timeRange) (kubeState, map[kubeKey]int, error) {
	window := fmt.Sprintf("[%ds]", int(tr.end.Sub(tr.start).Seconds()))
	perContainer, perPod := by("cluster", "namespace", "pod", "container"), by("cluster", "namespace", "pod")
	queries := []string{
		kubeStateQuery(),
		fmt.Sprintf("sum by (%s) (max by (%s) (max_over_time({%s}%s)) - min by (%s) (min_over_time({%s}%s)))",
			perPod, perContainer, kubeRestarts, window, perContainer, kubeRestarts, window),
		fmt.Sprintf("sum by (cluster, namespace, pod) ("+cadvisorCPU+")", cadvisorContainers),
		fmt.Sprintf("sum by (cluster, namespace, pod) ("+cadvisorMemory+")", cadvisorContainers),
		fmt.Sprintf("max by (cluster, node) ("+cadvisorCPU+")", cadvisorNode),
		fmt.Sprintf("max by (cluster, node) ("+cadvisorMemory+")", cadvisorNode),
	}
	results, errs := make([][]sample, len(queries)), make([]error, len(queries))
	var wg sync.WaitGroup
	for i, q := range queries {
		wg.Go(func() {
			results[i], errs[i] = s.promQuery(ctx, "/api/v1/query", url.Values{"query": {q}, "time": {strconv.FormatInt(tr.end.Unix(), 10)}})
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, nil, err
		}
	}
	state, recent := kubeState{}, map[kubeKey]int{}
	each := func(i int, fn func(labels map[string]string, v float64)) {
		for _, smp := range results[i] {
			if len(smp.points) > 0 {
				fn(smp.metric, smp.points[len(smp.points)-1].V)
			}
		}
	}
	each(0, func(labels map[string]string, v float64) { state.add(labels["__name__"], labels, v) })
	each(1, func(l map[string]string, v float64) {
		recent[kubeKey{kindPod, firstField(l, kubeLabels["cluster"]), firstField(l, kubeLabels["namespace"]), firstField(l, kubeLabels["pod"])}] = int(v)
	})
	usage := func(i int, kind string, field func(*kubeObject) **float64) {
		each(i, func(l map[string]string, v float64) {
			if o := state[kubeKey{kind, l["cluster"], l["namespace"], l[kind]}]; o != nil && *field(o) == nil {
				*field(o) = &v
			}
		})
	}
	cpu, memory := func(o *kubeObject) **float64 { return &o.cpu }, func(o *kubeObject) **float64 { return &o.memory }
	usage(2, kindPod, cpu)
	usage(3, kindPod, memory)
	usage(4, kindNode, cpu)
	usage(5, kindNode, memory)
	return state, recent, nil
}

type podPlace struct{ namespace, pod string }

func (s *Server) podServices(ctx context.Context, tr timeRange) (map[podPlace][]PodService, []string) {
	out, warnings := map[podPlace][]PodService{}, []string{}
	var mu sync.Mutex
	add := func(f map[string]string, services, environments, namespaces, pods []string) {
		at := podPlace{firstField(f, namespaces), firstField(f, pods)}
		svc := PodService{firstField(f, services), firstField(f, environments)}
		if at.pod == "" || svc.Name == "" {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		if !slices.Contains(out[at], svc) {
			out[at] = append(out[at], svc)
		}
	}
	stored := func(sig signal, only string, rename func([]string) []string) error {
		namespaces, pods := rename(s.cfg.Fields.Namespace), rename(s.cfg.Fields.Pod)
		if len(pods) == 0 {
			return nil
		}
		var quoted []string
		for _, f := range unique(slices.Concat(sig.services, sig.environment, namespaces, pods)) {
			quoted = append(quoted, strconv.Quote(f))
		}
		body, err := s.query(ctx, sig.backend, "/select/logsql/query", url.Values{
			"query": {only + " | stats by (" + strings.Join(quoted, ", ") + ") count() hits | limit 5000"},
			"start": {tr.start.UTC().Format(time.RFC3339)}, "end": {tr.end.UTC().Format(time.RFC3339)},
		})
		if err != nil {
			return err
		}
		return eachLine(body, func(f map[string]string) { add(f, sig.services, sig.environment, namespaces, pods) })
	}
	var logsErr, tracesErr error
	var wg sync.WaitGroup
	if s.cfg.Backends.Logs != "" {
		wg.Go(func() { logsErr = stored(s.logSignal(), strconv.Quote(sdkField)+":*", sameNames) })
	}
	if s.cfg.Backends.Traces != "" {
		wg.Go(func() { sig := s.spanSignal(); tracesErr = stored(sig, sig.base, resourceFields) })
	}
	wg.Wait()
	for signal, err := range map[string]error{"logs": logsErr, "traces": tracesErr} {
		if err != nil {
			log.Printf("linking pods to services from %s: %v", signal, err)
			warnings = append(warnings, "Could not link pods to services from "+signal+".")
		}
	}
	slices.Sort(warnings)
	for _, services := range out {
		slices.SortFunc(services, func(a, b PodService) int {
			return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.Environment, b.Environment))
		})
	}
	return out, warnings
}

func (s *Server) getKubernetes(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	var services map[podPlace][]PodService
	var warnings []string
	var wg sync.WaitGroup
	wg.Go(func() { services, warnings = s.podServices(r.Context(), tr) })
	state, recent, err := s.kubeState(r.Context(), tr)
	wg.Wait()
	if err != nil {
		return nil, err
	}
	resources := state.resources(recent)
	for i, res := range resources {
		if res.Kind != kindPod {
			continue
		}
		found := services[podPlace{res.Namespace, res.Name}]
		if found == nil {
			found = services[podPlace{"", res.Name}]
		}
		if found != nil {
			resources[i].Services = found
		}
	}
	if service := r.URL.Query().Get("service"); service != "" {
		env := r.URL.Query().Get("env")
		resources = slices.DeleteFunc(resources, func(res KubeResource) bool {
			return !slices.ContainsFunc(res.Services, func(p PodService) bool {
				return p.Name == service && inEnvironment(place{p.Name, p.Environment}, env)
			})
		})
	}
	return map[string]any{"found": len(state) > 0, "resources": resources, "warnings": warnings}, nil
}

func (s *Server) getKubernetesUsage(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	args := r.URL.Query()
	kind, name := args.Get("kind"), args.Get("name")
	if name == "" {
		return nil, badRequest("name is required")
	}
	namespace, pod := args.Get("namespace"), ""
	switch kind {
	case kindPod:
		pod = "=" + strconv.Quote(name)
	case kindDeployment:
		pod = "=~" + strconv.Quote(podsOfDeployment(name))
	case kindNamespace:
		namespace, pod = name, `!=""`
	case kindNode:
	default:
		return nil, badRequest("kind must be namespace, deployment, pod or node")
	}
	selector := func(style int) string {
		cluster := kubeLabels["cluster"][style] + "=" + strconv.Quote(args.Get("cluster"))
		if kind == kindNode {
			return cluster + "," + kubeLabels["node"][style] + "=" + strconv.Quote(name)
		}
		return cluster + "," + kubeLabels["namespace"][style] + "=" + strconv.Quote(namespace) + "," + kubeLabels["pod"][style] + pod
	}
	otel, prom := selector(0), selector(1)
	level, same, containers := "pod", "k8s_namespace_name, k8s_pod_name", cadvisorContainers
	if kind == kindNode {
		level, same, containers = "node", "k8s_node_name", cadvisorNode
	}
	usage := func(metric, cadvisor string) string {
		return fmt.Sprintf("sum(max by (%s) ({__name__=~%q,%s})) or sum(%s)", same, metric, otel, fmt.Sprintf(cadvisor, prom+","+containers))
	}
	queries := map[string]string{
		"cpu":    usage("k8s_"+level+"_cpu_usage", cadvisorCPU),
		"memory": usage("k8s_"+level+"_memory_working_set(_bytes)?", cadvisorMemory),
	}
	step := metricStep(tr)
	series := map[string][]Point{}
	for name, q := range queries {
		res, err := s.promQuery(r.Context(), "/api/v1/query_range", url.Values{
			"query": {q}, "step": {strconv.Itoa(step)},
			"start": {strconv.FormatInt(tr.start.Unix(), 10)}, "end": {strconv.FormatInt(tr.end.Unix(), 10)},
		})
		if err != nil {
			return nil, err
		}
		series[name] = []Point{}
		if len(res) > 0 {
			series[name] = res[0].points
		}
	}
	return map[string]any{"step": step, "series": series}, nil
}
