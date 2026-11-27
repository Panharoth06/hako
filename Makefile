PROTO_DIR := proto
PROTO_FILES := $(wildcard $(PROTO_DIR)/dockview/v1/*.proto)
GO_OUT_DIR := agent/internal/gen
AGENT_DIR := agent
DIST_DIR := $(AGENT_DIR)/dist

.PHONY: proto agent-test agent-build agent-clean

proto:
	@mkdir -p $(GO_OUT_DIR)
	protoc \
		-I $(PROTO_DIR) \
		--go_out=$(GO_OUT_DIR) --go_opt=paths=source_relative \
		--go-grpc_out=$(GO_OUT_DIR) --go-grpc_opt=paths=source_relative \
		$(PROTO_FILES)

agent-test:
	cd $(AGENT_DIR) && go vet ./... && go test -race ./...

agent-build:
	@mkdir -p $(DIST_DIR)
	@for arch in amd64 arm64; do \
		out="$(DIST_DIR)/dockview-agent-linux-$$arch"; \
		echo "Building $$out..."; \
		(cd $(AGENT_DIR) && CGO_ENABLED=0 GOOS=linux GOARCH=$$arch go build -tags grpcnotrace -ldflags="-s -w" -trimpath -o "../$$out" ./cmd/agent); \
		gzip -9 -k -f "$$out"; \
		raw_size=$$(wc -c < "$$out" | tr -d ' '); \
		gz_size=$$(wc -c < "$$out.gz" | tr -d ' '); \
		echo "  $$out: $${raw_size} bytes (gz: $${gz_size} bytes)"; \
		if which xz >/dev/null 2>&1; then \
			xz -9 -k -f "$$out"; \
			xz_size=$$(wc -c < "$$out.xz" | tr -d ' '); \
			echo "  $$out.xz: $${xz_size} bytes"; \
		fi; \
	done

agent-clean:
	rm -rf $(DIST_DIR)
