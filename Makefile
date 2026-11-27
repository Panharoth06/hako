PROTO_DIR := proto
PROTO_FILES := $(wildcard $(PROTO_DIR)/hako/v1/*.proto)
GO_OUT_DIR := agent/internal/gen
AGENT_DIR := agent
DIST_DIR := $(AGENT_DIR)/dist

.PHONY: proto agent-test agent-build agent-size-check agent-clean packaging-check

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
		out="$(DIST_DIR)/hako-agent-linux-$$arch"; \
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

agent-size-check:
	@for arch in amd64 arm64; do \
		raw="$(DIST_DIR)/hako-agent-linux-$$arch"; \
		xz_file="$$raw.xz"; \
		raw_size=$$(wc -c < "$$raw" | tr -d ' '); \
		xz_size=$$(wc -c < "$$xz_file" | tr -d ' '); \
		if [ "$$raw_size" -ge 10485760 ]; then \
			echo "WARNING: $$raw is $$raw_size bytes (>= 10 MB target)"; \
		fi; \
		if [ "$$xz_size" -ge 4194304 ]; then \
			echo "ERROR: $$xz_file is $$xz_size bytes (>= 4 MB limit)" >&2; exit 1; \
		fi; \
		echo "OK: $$raw ($${raw_size}B), $$xz_file ($${xz_size}B)"; \
	done

packaging-check:
	sh -n scripts/install.sh
	bash -n packaging/render-manifests.sh
	@tmp_dir=$$(mktemp -d); \
	printf '%s\n%s\n%s\n' \
		"0000000000000000000000000000000000000000000000000000000000000001  Hako_0.1.0_aarch64.dmg" \
		"0000000000000000000000000000000000000000000000000000000000000002  Hako_0.1.0_x64.dmg" \
		"0000000000000000000000000000000000000000000000000000000000000003  Hako_0.1.0_windows-x64-portable.zip" \
		> "$$tmp_dir/SHA256SUMS.txt"; \
	bash packaging/render-manifests.sh "0.1.0" "$$tmp_dir/SHA256SUMS.txt" "$$tmp_dir/out"; \
	python3 -m json.tool "$$tmp_dir/out/scoop/bucket/hako.json" >/dev/null; \
	if command -v ruby >/dev/null 2>&1; then ruby -c "$$tmp_dir/out/homebrew/Casks/hako.rb"; fi; \
	rm -rf "$$tmp_dir"

agent-clean:
	rm -rf $(DIST_DIR)
