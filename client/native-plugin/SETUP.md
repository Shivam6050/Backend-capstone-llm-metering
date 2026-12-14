# LLM Meter plugin setup

## 1. Choose a workspace

Sign in to [LLM Meter](https://backend-capstone-llm-metering-pied.vercel.app/), select your personal or team workspace, and open **Data sources → Connect a runtime**. Generate a collector key. It only submits as your signed-in member. Replacing or revoking it disconnects installations using that key.

The collector requires Python 3.9 or later. Make the key available as `LLM_METER_KEY` in the environment running the hook or bridge. In Bash, enter it without terminal echo:

```bash
read -rs -p 'Collector key: ' LLM_METER_KEY
export LLM_METER_KEY
```

In PowerShell 7.1 or later, use `$env:LLM_METER_KEY = Read-Host "Collector key" -MaskInput`. Keep credentials out of chats, source control and shared plugin manifests.

## 2. Connect your host

### Codex and ChatGPT Work

Add the repository marketplace with `codex plugin marketplace add Shivam6050/Backend-capstone-llm-metering --ref main`, then run `codex plugin add llm-meter@llm-meter-tools` or install **llm-meter** from the plugin browser in a supported Codex client. A Work workspace that accepts private plugin uploads can use the ZIP. Review and trust the three hooks in the host. The executor needs Python available as `python3`, writable user storage, the collector environment variable and HTTPS access to the dashboard. Check host support before enabling collection in a managed or remote executor. If Python on Windows is available only as `py`, use a Python-enabled WSL environment or adapt the command in a private plugin copy and review the changed hooks.

Send a prompt in that runtime and open **Runtime usage** in the same LLM Meter workspace. Each PostModelRequest event creates one request. A turn can have several requests. Missing usage remains unavailable. Cached and reasoning counts are subsets. Status and pending counts are available with `python3 hooks/meter.py status` from the extracted plugin folder. Use `python3 hooks/meter.py flush` to retry pending deliveries with the same key. Pending records are isolated per credential. Flush before rotating a key if you need those records.

### Claude Code

Run `python3 hooks/meter.py claude` from the extracted plugin folder in a terminal with the collector key set. The bridge listens on 127.0.0.1 port 4318. In a second terminal set the following variables and launch Claude Code. On Windows substitute `$env:NAME = "value"` for Bash's `export NAME=value` syntax.

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_LOGS_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://127.0.0.1:4318/v1/logs
export OTEL_LOG_USER_PROMPTS=0
export OTEL_LOG_TOOL_DETAILS=0
claude
```

The bridge forwards only normalized API request and error records. Input includes uncached, cache-read and cache-write tokens. Prompt text, tools, headers, resource attributes and response bodies stay out of the upload. Managed telemetry policy may select a different destination. Stop the bridge with Ctrl+C.

### Personal ChatGPT and Claude chats

Use the custom MCP URL `https://backend-capstone-llm-metering-pied.vercel.app/api/v1/native/mcp` in a client supporting custom connectors. Ask **“Save this exchange to LLM Meter.”** Review the two texts before permitting them to be sent for counting. Open the returned review link and select **Save to this browser**. The link contains estimated counts and identifiers. The server processes the texts in memory. The Personal history page keeps saved exchanges and account export estimates in separate views to avoid counting an overlapping exchange twice. The timestamp is when you requested the preview.

## 3. Optional local coaching

From the extracted folder, with the same key as the running hook, run `python3 hooks/meter.py coach-on`. For Claude Code coaching, also enable OTEL_LOG_USER_PROMPTS=1 and OTEL_LOG_ASSISTANT_RESPONSES=1 specifically for a session using the loopback bridge. Restart Claude Code after changing its environment. Subsequent prompt excerpts (up to 16,000 characters) and final replies (up to 4,000) are paired locally by turn. The helper removes drafts older than 24 hours on its next run. Run `ollama pull qwen2.5:1.5b` once and start Ollama on its default loopback port. Then run `python3 hooks/meter.py rewrite` to review a suggested wording for the most recent prompt. Nothing is sent to the next chat automatically. Run `python3 hooks/meter.py coach-off` to disable coaching and delete drafts for that key. The default local data folder is ~/.llm-meter; set LLM_METER_DATA to choose another private folder accessible to both processes.

The live runtime report and session-file imports are independent views. Reported tokens and reference-tokenizer estimates do not establish the price of an individual subscription chat.
