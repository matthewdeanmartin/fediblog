.PHONY: help install format format-check lint typecheck test test-browser audit pack check demo serve gha-lock gha-check clean

ZIZMOR := zizmor@1.33.1
PORT ?= 8070

help:
	@echo "  install       npm ci and the Playwright browsers"
	@echo "  format        Prettier, writing changes"
	@echo "  format-check  Prettier, read-only"
	@echo "  lint          ESLint (TypeScript, Angular templates, accessibility)"
	@echo "  typecheck     tsc --noEmit"
	@echo "  test          Unit tests"
	@echo "  test-browser  Build example/ and drive it in Chromium and Firefox"
	@echo "  audit         npm audit, all dependencies"
	@echo "  pack          List what the npm package would contain"
	@echo "  check         All of the above gates"
	@echo "  demo          Build the demo site into dist/demo"
	@echo "  serve         Build the demo for localhost and serve it on PORT"
	@echo "  gha-lock      Regenerate .github/workflows/actions.lock"
	@echo "  gha-check     actionlint, lockfile verification and zizmor"
	@echo "  clean         Remove build output"

install:
	npm ci
	npx playwright install chromium firefox

format:
	npm run format
format-check:
	npm run format:check
lint:
	npm run lint
typecheck:
	npm run typecheck
test:
	npm test
test-browser:
	npm run test:browser
audit:
	npm audit
pack:
	npm pack --dry-run

check:
	npm run check
	npm audit
	npm pack --dry-run

demo:
	npm run demo

serve:
	npm run demo -- --quiet --url http://localhost:$(PORT)/ --noindex
	uv run --no-project python -m http.server $(PORT) --bind 127.0.0.1 --directory dist/demo

gha-lock:
	gh actions-lock --no-interactive

gha-check:
	actionlint
	gh actions-lock --verify
	uv tool run --no-build $(ZIZMOR) --min-confidence medium .github/workflows

clean:
	rm -rf dist .angular
