VERSION ?= dev
BIN := bin/everyonehome

.PHONY: build test lint vuln web docker run demo vectors clean

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=$(VERSION)" -o $(BIN) ./cmd/everyonehome

web:
	@if [ -d web ]; then cd web && npm ci --no-audit --no-fund && npm run build; fi

test:
	go test -race ./...

lint:
	gofmt -l . | (! grep .) || (echo "gofmt needed" && exit 1)
	go vet ./...

vuln:
	go run golang.org/x/vuln/cmd/govulncheck@latest ./...

vectors:
	go test ./internal/ehcrypto -run Vectors -update

docker:
	docker build --build-arg VERSION=$(VERSION) -t everyonehome:$(VERSION) .

run: build
	EH_DATA_DIR=./data $(BIN) serve

demo: build
	$(BIN) demo

clean:
	rm -rf bin data internal/web/dist/*
