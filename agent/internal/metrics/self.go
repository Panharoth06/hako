package metrics

import (
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"
)

const linuxClockTicksPerSec = 100.0

// AgentProcessSample captures lightweight self-telemetry for hako-agent.
type AgentProcessSample struct {
	RSSBytes         uint64
	CPUPercent       float64
	MemoryLimitBytes uint64
	Goroutines       uint32
}

type selfCPUSample struct {
	ticks uint64
	at    time.Time
}

// SelfCollector reads /proc/self/statm and /proc/self/stat lazily on demand
// without allocating background goroutines or ring buffers.
type SelfCollector struct {
	procRoot string
	pageSize uint64
	now      func() time.Time

	mu      sync.Mutex
	prevCPU *selfCPUSample
}

// NewSelfCollector constructs a process self-telemetry reader rooted at procRoot (default "/proc").
func NewSelfCollector(procRoot string) *SelfCollector {
	if procRoot == "" {
		procRoot = "/proc"
	}
	pageSize := os.Getpagesize()
	if pageSize <= 0 {
		pageSize = 4096
	}
	return &SelfCollector{
		procRoot: procRoot,
		pageSize: uint64(pageSize),
		now:      time.Now,
	}
}

// Sample reads current agent RSS, CPU% delta, Go memory soft limit, and goroutine count.
func (s *SelfCollector) Sample() AgentProcessSample {
	now := s.now().UTC()
	out := AgentProcessSample{
		Goroutines: uint32(runtime.NumGoroutine()),
	}
	if limit := debug.SetMemoryLimit(-1); limit > 0 {
		out.MemoryLimitBytes = uint64(limit)
	}

	if rss, err := s.readRSSBytes(); err == nil {
		out.RSSBytes = rss
	}

	if ticks, err := s.readCPUTicks(); err == nil {
		s.mu.Lock()
		if s.prevCPU != nil {
			dt := now.Sub(s.prevCPU.at).Seconds()
			if dt > 0 && ticks >= s.prevCPU.ticks {
				cpuSecs := float64(ticks-s.prevCPU.ticks) / linuxClockTicksPerSec
				out.CPUPercent = (cpuSecs / dt) * 100.0
			}
		}
		s.prevCPU = &selfCPUSample{ticks: ticks, at: now}
		s.mu.Unlock()
	}

	return out
}

func (s *SelfCollector) readRSSBytes() (uint64, error) {
	raw, err := os.ReadFile(filepath.Join(s.procRoot, "self", "statm"))
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 2 {
		return 0, os.ErrInvalid
	}
	residentPages, err := strconv.ParseUint(fields[1], 10, 64)
	if err != nil {
		return 0, err
	}
	return residentPages * s.pageSize, nil
}

func (s *SelfCollector) readCPUTicks() (uint64, error) {
	raw, err := os.ReadFile(filepath.Join(s.procRoot, "self", "stat"))
	if err != nil {
		return 0, err
	}
	content := string(raw)
	rparen := strings.LastIndexByte(content, ')')
	if rparen < 0 || rparen+1 >= len(content) {
		return 0, os.ErrInvalid
	}
	// Fields after ") ": index 0 is state (field 3), so utime (field 14) is 11 and stime (field 15) is 12.
	fields := strings.Fields(content[rparen+1:])
	if len(fields) < 13 {
		return 0, os.ErrInvalid
	}
	utime, err1 := strconv.ParseUint(fields[11], 10, 64)
	stime, err2 := strconv.ParseUint(fields[12], 10, 64)
	if err1 != nil || err2 != nil {
		return 0, os.ErrInvalid
	}
	return utime + stime, nil
}
