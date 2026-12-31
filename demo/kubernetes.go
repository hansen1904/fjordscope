package main

import (
	"context"
	"math"
	"math/rand/v2"
	"sync"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
)

const (
	mebibyte  = 1 << 20
	nameChars = "bcdfghjklmnpqrstvwxz2456789"
)

const (
	pending   = 1
	running   = 2
	succeeded = 3
)

type kubePod struct {
	namespace, name, workloadKey, workload, node string
	phase                                        int64
	cpu, memory, memoryLimit                     float64
	leaks                                        bool
	until                                        time.Time

	restarts  int64
	startedAt time.Time
	notReady  time.Time
}

type kubeCluster struct {
	mu   sync.Mutex
	pods []*kubePod
}

var cluster = &kubeCluster{}

var kubeNodes = []string{"demo-node-1", "demo-node-2", "demo-node-3"}

func shopNamespace(env string) string {
	if env == "prod" {
		return "shop"
	}
	return "shop-" + env
}

func suffix(n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = nameChars[rand.IntN(len(nameChars))]
	}
	return string(b)
}

func (c *kubeCluster) deploy(namespace, deployment string, p kubePod) *kubePod {
	p.namespace, p.workloadKey, p.workload = namespace, "k8s.deployment.name", deployment
	return c.add(deployment+"-"+suffix(10)+"-"+suffix(5), p)
}

func (c *kubeCluster) add(name string, p kubePod) *kubePod {
	c.mu.Lock()
	defer c.mu.Unlock()
	p.name, p.startedAt = name, time.Now()
	if p.phase == 0 {
		p.phase = running
	}
	if p.node == "" && p.phase != pending {
		p.node = kubeNodes[len(c.pods)%len(kubeNodes)]
	}
	c.pods = append(c.pods, &p)
	return &p
}

func (c *kubeCluster) addSystem() {
	c.deploy("kube-system", "coredns", kubePod{cpu: 0.01, memory: 24, memoryLimit: 170})
	c.deploy("kube-system", "coredns", kubePod{cpu: 0.01, memory: 23, memoryLimit: 170})
	c.deploy("kube-system", "traefik", kubePod{cpu: 0.03, memory: 60})
	c.deploy("shop-staging", "reports", kubePod{phase: pending, memoryLimit: 128})
	c.add("postgresql-main-0", kubePod{namespace: "shop", workloadKey: "k8s.statefulset.name", workload: "postgresql-main", cpu: 0.2, memory: 700, memoryLimit: 1024})
	c.add("nightly-export-"+suffix(5), kubePod{namespace: "shop", workloadKey: "k8s.job.name", workload: "nightly-export", phase: succeeded})
	for _, node := range kubeNodes {
		c.add("otel-collector-"+suffix(5), kubePod{namespace: "observability", workloadKey: "k8s.daemonset.name", workload: "otel-collector", node: node, cpu: 0.05, memory: 90, memoryLimit: 384})
	}
}

func (c *kubeCluster) podName(workload string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, p := range c.pods {
		if p.workload == workload {
			return p.name
		}
	}
	return ""
}

func (c *kubeCluster) crash(p *kubePod) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if now.Before(p.notReady) {
		return
	}
	p.restarts++
	p.startedAt, p.notReady = now, now.Add(40*time.Second)
}

func (p *kubePod) usage(now time.Time) (cpu, memory float64) {
	if p.phase != running {
		return 0, 0
	}
	wave := math.Sin(float64(now.Unix())/90 + float64(len(p.name)))
	cpu = p.cpu * (1 + 0.25*wave + 0.1*rand.Float64())
	memory = p.memory * (1 + 0.04*wave)
	if p.leaks {
		memory += min(now.Sub(p.startedAt).Minutes()*8, p.memoryLimit*0.95-memory)
	}
	return cpu, memory * mebibyte
}

func (c *kubeCluster) report(ctx context.Context, base string) {
	exporter, err := otlpmetrichttp.New(ctx, otlpmetrichttp.WithEndpointURL(base+"/metrics/insert/opentelemetry/v1/metrics"))
	must(err)
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithResource(resource.Empty()),
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(exporter, sdkmetric.WithInterval(10*time.Second))))
	meter := provider.Meter("demo-kubernetes")
	gauge := func(name, unit string) metric.Float64ObservableGauge {
		g, err := meter.Float64ObservableGauge(name, metric.WithUnit(unit))
		must(err)
		return g
	}
	namespacePhase, nodeReady := gauge("k8s.namespace.phase", ""), gauge("k8s.node.condition_ready", "")
	desired, available := gauge("k8s.deployment.desired", "{pod}"), gauge("k8s.deployment.available", "{pod}")
	phase, podCPU, podMemory := gauge("k8s.pod.phase", ""), gauge("k8s.pod.cpu.usage", "{cpu}"), gauge("k8s.pod.memory.working_set", "By")
	ready, restarts := gauge("k8s.container.ready", ""), gauge("k8s.container.restarts", "{restart}")
	cpuLimit, memoryLimit := gauge("k8s.container.cpu_limit", "{cpu}"), gauge("k8s.container.memory_limit", "By")
	nodeCPU, nodeMemory := gauge("k8s.node.cpu.usage", "{cpu}"), gauge("k8s.node.memory.working_set", "By")
	nodeCPUs, nodeMemoryFree := gauge("k8s.node.allocatable_cpu", "{cpu}"), gauge("k8s.node.memory.available", "By")

	_, err = meter.RegisterCallback(func(_ context.Context, o metric.Observer) error {
		c.mu.Lock()
		defer c.mu.Unlock()
		now := time.Now()
		type deployment struct{ namespace, name string }
		type count struct{ desired, available float64 }
		deployments, namespaces := map[deployment]count{}, map[string]bool{}
		cpuOn, memoryOn := map[string]float64{}, map[string]float64{}
		for _, p := range c.pods {
			if !p.until.IsZero() && now.After(p.until) {
				continue
			}
			namespaces[p.namespace] = true
			isReady := 0.0
			if p.phase == running && now.After(p.notReady) {
				isReady = 1
			}
			pod := []attribute.KeyValue{attribute.String("k8s.namespace.name", p.namespace), attribute.String("k8s.pod.name", p.name), attribute.String(p.workloadKey, p.workload)}
			if p.node != "" {
				pod = append(pod, attribute.String("k8s.node.name", p.node))
			}
			container := append(pod[:len(pod):len(pod)], attribute.String("k8s.container.name", "app"))
			onPod, onContainer := metric.WithAttributes(pod...), metric.WithAttributes(container...)
			o.ObserveFloat64(phase, float64(p.phase), onPod)
			o.ObserveFloat64(ready, isReady, onContainer)
			o.ObserveFloat64(restarts, float64(p.restarts), onContainer)
			if p.memoryLimit > 0 {
				o.ObserveFloat64(cpuLimit, 0.5, onContainer)
				o.ObserveFloat64(memoryLimit, p.memoryLimit*mebibyte, onContainer)
			}
			if cpu, memory := p.usage(now); memory > 0 {
				o.ObserveFloat64(podCPU, cpu, onPod)
				o.ObserveFloat64(podMemory, memory, onPod)
				cpuOn[p.node] += cpu
				memoryOn[p.node] += memory
			}
			if p.workloadKey == "k8s.deployment.name" {
				d := deployment{p.namespace, p.workload}
				n := deployments[d]
				deployments[d] = count{n.desired + 1, n.available + isReady}
			}
		}
		for d, n := range deployments {
			on := metric.WithAttributes(attribute.String("k8s.namespace.name", d.namespace), attribute.String("k8s.deployment.name", d.name))
			o.ObserveFloat64(desired, n.desired, on)
			o.ObserveFloat64(available, n.available, on)
		}
		for n := range namespaces {
			o.ObserveFloat64(namespacePhase, 1, metric.WithAttributes(attribute.String("k8s.namespace.name", n)))
		}
		for _, n := range kubeNodes {
			on := metric.WithAttributes(attribute.String("k8s.node.name", n))
			used := memoryOn[n] + 600*mebibyte
			o.ObserveFloat64(nodeReady, 1, on)
			o.ObserveFloat64(nodeCPU, cpuOn[n]+0.15, on)
			o.ObserveFloat64(nodeCPUs, 2, on)
			o.ObserveFloat64(nodeMemory, used, on)
			o.ObserveFloat64(nodeMemoryFree, 4096*mebibyte-used, on)
		}
		return nil
	}, namespacePhase, nodeReady, desired, available, phase, podCPU, podMemory, ready, restarts, cpuLimit, memoryLimit, nodeCPU, nodeMemory, nodeCPUs, nodeMemoryFree)
	must(err)
}
