.DEFAULT_GOAL := help

PNPM ?= pnpm
CARGO ?= cargo

.PHONY: help install install-desktop dev web build build-tauri build-cli mcp bundle check test test-web test-rust test-bridge fmt clean

help: ## Show available commands
	@awk 'BEGIN {FS = ":.*##"; printf "\n\033[1mSonatyr — KeoH Game Suite\033[0m\n\n"} /^[a-zA-Z0-9_-]+:.*?##/ { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 } END { printf "\n" }' $(MAKEFILE_LIST)

install: ## Install JS/TS dependencies with pnpm
	$(PNPM) install

install-desktop: ## Install Linux .desktop entry and hicolor icons for Wayland/GNOME
	./scripts/install-desktop.sh

dev: ## Launch Sonatyr desktop app (Tauri + Angular on :1450)
	$(PNPM) run tauri:dev

web: ## Run only the Angular frontend in browser on http://localhost:1450 (demo mode)
	$(PNPM) start

build: ## Build the Angular frontend for production
	$(PNPM) run build

build-tauri: ## Build the native Tauri desktop binary
	$(PNPM) run tauri:build

build-cli: ## Build the headless sonatyr-cli binary
	$(CARGO) build -p sonatyr-cli

mcp: ## Run the sonatyr-cli stdio MCP server
	$(CARGO) run -p sonatyr-cli -- mcp

bundle: ## Build Linux packages (.deb, .rpm, .AppImage)
	$(PNPM) run tauri:build -- --bundles deb,rpm,appimage

check: ## Check the Rust workspace (cargo check --workspace)
	$(CARGO) check --workspace

test: test-web test-rust ## Run Angular (Vitest) and Rust workspace tests

test-web: ## Run frontend unit tests (Vitest)
	$(PNPM) run test:ci

test-rust: ## Run Rust unit tests across the workspace
	$(CARGO) test --workspace

test-bridge: build-cli ## Test the Divyr direct .sonatyr/ Python bridge
	python3 -m unittest discover -s bridges/divyr -v

fmt: ## Format Rust and TypeScript/HTML/SCSS files
	$(CARGO) fmt --all
	$(PNPM) exec prettier --write "src/**/*.{ts,html,scss}"

clean: ## Clean build artifacts
	rm -rf dist .angular coverage
	$(CARGO) clean
