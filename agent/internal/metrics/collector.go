package metrics

import (
	"bufio"
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
)

// StatfsFunc returns used and total bytes for a filesystem path.
type StatfsFunc func(path string) (usedBytes, totalBytes uint64, err error)

// DefaultStatfs queries filesystem capacity via syscall.Statfs.
func DefaultStatfs(path string) (uint64, uint64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	bsize := uint64(st.Bsize)
	total := st.Blocks * bsize
	free := st.Bfree * bsize
	var used uint64
	if total >= free {
		used = total - free
	}
	return used, total, nil
}

type cpuSample struct {
	idle  uint64
	total uint64
}

type netSample struct {
	rxBytes uint64
	txBytes uint64
	at      time.Time
}

// ProcCollector reads host CPU, memory, swap, load, disk, and network metrics
// directly from Linux /proc and syscall.Statfs without cross-OS SDK bloat.
type ProcCollector struct {
	procRoot string
	diskPath string
	statfs   StatfsFunc
	now      func() time.Time
	self     *SelfCollector

	mu      sync.Mutex
	prevCPU *cpuSample
	prevNet *netSample
}

// NewProcCollector constructs a Linux /proc host metrics collector.
func NewProcCollector(procRoot, diskPath string, statfs StatfsFunc) *ProcCollector {
	if procRoot == "" {
		procRoot = "/proc"
	}
	if diskPath == "" {
		diskPath = "/"
	}
	if statfs == nil {
		statfs = DefaultStatfs
	}
	return &ProcCollector{
		procRoot: procRoot,
		diskPath: diskPath,
		statfs:   statfs,
		now:      time.Now,
		self:     NewSelfCollector(procRoot),
	}
}

// Sample reads a single HostMetricsResponse snapshot.
func (c *ProcCollector) Sample(_ context.Context) (*hakov1.HostMetricsResponse, error) {
	now := c.now().UTC()
	resp := &hakov1.HostMetricsResponse{
		TimestampUnixMs: now.UnixMilli(),
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if curCPU, err := c.readCPU(); err == nil {
		if c.prevCPU != nil {
			totalDelta := curCPU.total - c.prevCPU.total
			idleDelta := curCPU.idle - c.prevCPU.idle
			if totalDelta > 0 && totalDelta >= idleDelta {
				resp.CpuPercent = float64(totalDelta-idleDelta) / float64(totalDelta) * 100.0
			}
		}
		c.prevCPU = &curCPU
	}

	if l1, l5, l15, err := c.readLoadAvg(); err == nil {
		resp.LoadAvg_1 = l1
		resp.LoadAvg_5 = l5
		resp.LoadAvg_15 = l15
	}

	if memUsed, memTotal, swapUsed, swapTotal, err := c.readMemInfo(); err == nil {
		resp.MemoryUsedBytes = memUsed
		resp.MemoryTotalBytes = memTotal
		resp.SwapUsedBytes = swapUsed
		resp.SwapTotalBytes = swapTotal
	}

	if diskUsed, diskTotal, err := c.statfs(c.diskPath); err == nil {
		resp.DiskUsedBytes = diskUsed
		resp.DiskTotalBytes = diskTotal
	}

	if rx, tx, err := c.readNetDev(); err == nil {
		curNet := netSample{rxBytes: rx, txBytes: tx, at: now}
		if c.prevNet != nil {
			dt := now.Sub(c.prevNet.at).Seconds()
			if dt > 0 {
				if curNet.rxBytes >= c.prevNet.rxBytes {
					resp.NetworkRxBytesPerSec = float64(curNet.rxBytes-c.prevNet.rxBytes) / dt
				}
				if curNet.txBytes >= c.prevNet.txBytes {
					resp.NetworkTxBytesPerSec = float64(curNet.txBytes-c.prevNet.txBytes) / dt
				}
			}
		}
		c.prevNet = &curNet
	}

	if c.self != nil {
		agentSample := c.self.Sample()
		resp.AgentRssBytes = agentSample.RSSBytes
		resp.AgentCpuPercent = agentSample.CPUPercent
		resp.AgentMemoryLimitBytes = agentSample.MemoryLimitBytes
		resp.AgentGoroutines = agentSample.Goroutines
	}

	return resp, nil
}

func (c *ProcCollector) readCPU() (cpuSample, error) {
	f, err := os.Open(filepath.Join(c.procRoot, "stat"))
	if err != nil {
		return cpuSample{}, err
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		fields := strings.Fields(line)
		var total, idle uint64
		for i := 1; i < len(fields); i++ {
			v, err := strconv.ParseUint(fields[i], 10, 64)
			if err != nil {
				continue
			}
			total += v
			// fields[4]=idle, fields[5]=iowait
			if i == 4 || i == 5 {
				idle += v
			}
		}
		return cpuSample{idle: idle, total: total}, nil
	}
	return cpuSample{}, os.ErrNotExist
}

func (c *ProcCollector) readLoadAvg() (float64, float64, float64, error) {
	raw, err := os.ReadFile(filepath.Join(c.procRoot, "loadavg"))
	if err != nil {
		return 0, 0, 0, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 3 {
		return 0, 0, 0, os.ErrInvalid
	}
	l1, err1 := strconv.ParseFloat(fields[0], 64)
	l5, err2 := strconv.ParseFloat(fields[1], 64)
	l15, err3 := strconv.ParseFloat(fields[2], 64)
	if err1 != nil || err2 != nil || err3 != nil {
		return 0, 0, 0, os.ErrInvalid
	}
	return l1, l5, l15, nil
}

func (c *ProcCollector) readMemInfo() (memUsed, memTotal, swapUsed, swapTotal uint64, err error) {
	f, err := os.Open(filepath.Join(c.procRoot, "meminfo"))
	if err != nil {
		return 0, 0, 0, 0, err
	}
	defer f.Close()

	var memAvail, memFree, buffers, cached, swapFree uint64
	var hasAvail bool

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		valKB, parseErr := strconv.ParseUint(fields[1], 10, 64)
		if parseErr != nil {
			continue
		}
		valBytes := valKB * 1024
		switch fields[0] {
		case "MemTotal:":
			memTotal = valBytes
		case "MemAvailable:":
			memAvail = valBytes
			hasAvail = true
		case "MemFree:":
			memFree = valBytes
		case "Buffers:":
			buffers = valBytes
		case "Cached:":
			cached = valBytes
		case "SwapTotal:":
			swapTotal = valBytes
		case "SwapFree:":
			swapFree = valBytes
		}
	}
	if !hasAvail {
		memAvail = memFree + buffers + cached
	}
	if memTotal >= memAvail {
		memUsed = memTotal - memAvail
	}
	if swapTotal >= swapFree {
		swapUsed = swapTotal - swapFree
	}
	return memUsed, memTotal, swapUsed, swapTotal, nil
}

func (c *ProcCollector) readNetDev() (rxTotal, txTotal uint64, err error) {
	f, err := os.Open(filepath.Join(c.procRoot, "net", "dev"))
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		iface, rest, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		iface = strings.TrimSpace(iface)
		if iface == "" || iface == "lo" {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) < 9 {
			continue
		}
		rx, err1 := strconv.ParseUint(fields[0], 10, 64)
		tx, err2 := strconv.ParseUint(fields[8], 10, 64)
		if err1 == nil && err2 == nil {
			rxTotal += rx
			txTotal += tx
		}
	}
	return rxTotal, txTotal, nil
}
