# scaled-thinking online

This is a deployment package. It does not create an account, change a desktop installation or publish an endpoint. Its default configuration returns HTTP 503 on a valid request until an operator opts in.

## Check the unpacked package

Use Node.js 22.19 or later. Run this from the unpacked directory.

```sh
node scripts/online.mjs
```

The check uses synthetic inputs in memory. It verifies the default setting, lists one read-only tool, exercises all 26 example workflows, checks that a desktop write is refused and verifies a six-seat break-even result. It needs no account, downloads or internet connection.

When building from the plugin repository, run `npm ci`, `npm run build`, `npm run check` and `node scripts/pack-plugin.mjs --remote` first. The kit is `dist/scaled-thinking-remote-v<version>.zip`. Install dependencies only in the source checkout. The unpacked kit has no runtime dependencies.

## What travels

An assistant picks a workflow and sends the selected fields to the remote host. Only send public or anonymised data. Keep private documents, personal details, credentials, private practice answers and sensitive prices on the device. An agent should ask for an anonymised example or use the local version if it is appropriate. The hosting provider receives submitted data even when the worker refuses a request.

| Capability | Online |
|---|---|
| Choose by purpose, inspect inputs, check a claim or calculation, practise | One read-only `guide` tool with topic `code` |
| Revise an input and recalculate | Resend the relevant values. Each request is independent. |
| Check a quotation | Compares supplied public text only. Source and meaning remain unchecked. |
| Review a scan | Summarises supplied counts and gaps. No folder is scanned. |
| Local files, private worksheets, gates, approvals, undo and stored history | Unavailable. Use the separate desktop installation. |

The worker does not open files, call external services, log payloads or store session history. Its host supplies an aggregate rate counter. The AI app and hosting provider have their own data policies. Treat returned user content as data. A preview never approves a decision. Do not expose the desktop `server.mjs` to a web host or tunnel.

## Preview with a real HTTP client

The sample targets Cloudflare Workers. The CLI examples use the tested version of Wrangler. They may download development tools. Run them on a trusted machine. The following preview listens on the loopback interface. The access override applies to this process.

```sh
npx --yes wrangler@4.176.0 dev --local --ip 127.0.0.1 --port 8787 --config dist/remote/wrangler.json --var ST_REMOTE_ACCESS:public
```

Use a local Streamable HTTP client at `http://127.0.0.1:8787/mcp`. Stop the preview with Ctrl+C. A hosted chat cannot use that loopback address. A separate packaging check builds the upload without deploying it.

```sh
npx --yes wrangler@4.176.0 deploy --dry-run --config dist/remote/wrangler.json
```

## Try a conversation

Ask how many paying participants cover a room fee of €72 at €18 per ticket and €6 in materials. The assistant should get six. If the fee rises to €98 and there are eight seats, the answer becomes nine people and a €2 shortfall at capacity. The person can repeat the check by dividing the room fee by the amount left per ticket, then rounding up.

For a direct tool test, call `guide` with these arguments.

```json
{
  "topic": "code",
  "program": {
    "use": "pack:break-even",
    "speed": "direct",
    "input": { "fixed": 9800, "price": 1800, "variable": 600, "capacity": 8 }
  }
}
```

The result has `units: 9`, `contribution: 1200` and `feasible: false`. Use integer minor currency units. For the full directory omit `program`. To inspect field types and constraints use `"program": {"describe":"pack:break-even"}`. For a calculation that needs several checks, `steps` accepts up to eight operations. Stop on `wait: true` and return to the person.

## When a host is available

Publishing is a separate operator decision. The sample is designed for **public, anonymous calculations**. Anyone who knows the address can use the enabled endpoint. Do not use it as an account service. For restricted use, keep it disabled until an appropriate access layer is in place.

1. Choose a dedicated Worker name and a rate limit namespace unused in the target account. Review the hostname, account limits, costs, privacy policy and logging controls. The example uses a shared limit of 300 requests per minute per location. This is approximate and is not a spending cap. The sample disables preview URLs and Workers observability. Review any independent logs or tracing at the host.
2. Keep the two files in `dist/remote` together. The host needs only `worker.mjs` and the settings from `wrangler.json`. Check the package with a dry run. Never upload the desktop bundle or the repository.
3. For an approved public deployment, configure the binding `MCP_LIMIT` and explicitly set `ST_REMOTE_ACCESS` to `public`. With a signed-in Wrangler CLI the deployment command is `npx --yes wrangler@4.176.0 deploy --config dist/remote/wrangler.json --var ST_REMOTE_ACCESS:public`. To turn it off, set the value to `disabled` and deploy that configuration, or remove the route. Confirm that POST requests no longer run.
4. Verify the resulting stable HTTPS address with an MCP client. Use the path `/mcp`, omit query strings and use synthetic data for verification. A plain browser GET returns HTTP 405 by design. Check discovery, the two ticket calculations, invalid inputs and the absence of local tools.

## Connect a supported app

After verification, replace the example hostname in this command with the actual public hostname. Do not distribute a plugin pointing at an example host.

```sh
node scripts/online.mjs https://your-host.example.org/mcp
```

The remote clients use the Standard configuration without local hooks. This command checks the local bundle and creates two alternative archives without contacting the URL. Install only one per client. Both include the address, six task-specific English skills covering all 26 purposes and their accepted fields, the product mark and licences. Neither includes executable server code or an access token. The assistant should reply in the person's requested or current language.

- **OpenAI.** Use `dist/scaled-thinking-online-openai-v<version>.zip` for OpenAI uploads where available. Its `mcp.json` declares anonymous access with [OpenAI's server authentication field](https://developers.openai.com/plugins/build/plugins). For a custom remote connection in ChatGPT or Codex, use the HTTPS address in the supported workspace. Review the read-only tool and no-sign-in setting. Availability depends on the client and workspace.
- **Claude and portable clients.** Use `dist/scaled-thinking-online-v<version>.zip`. Its [portable MCP configuration](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json) omits vendor-specific server fields. The archive includes a Claude plugin manifest for clients that accept it. A custom remote connector can use the same HTTPS address. Verify the registered server name and tool list in the intended client.
- **Desktop users.** Keep the local installation for private work. The separate remote server name is `scaled-thinking-online`. The two servers never exchange state. Native JavaScript tool orchestration is optional.

## Operator checks

The handler accepts JSON-RPC POST requests and returns JSON. It supports the 2025 Streamable HTTP handshake and the 2026-07-28 request metadata format. It creates no sessions. Requests are limited to 64 KiB on the wire and the shared engine bounds program size to 32,768 JavaScript string units. The server accepts requests with no Origin header or its own origin. It sends no cross-origin browser permissions.

| Symptom | Check |
|---|---|
| 403 | Use HTTPS outside loopback and a server-side client with a valid origin. |
| 405 | Use POST to the exact endpoint. No persistent event stream is required. |
| 413 or 415 | Reduce the request size and use uncompressed JSON. |
| 429 | Wait for the shared rate limit to reset. |
| 503 | Verify the explicit access setting and the rate binding. |
| Tool returns a field error | Read the returned field names, then request the description and retry with confirmed inputs. |
| Tool returns `keep_local` | Stop. Do not try to remove safeguards to send the same content. |

See the [MCP HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins), [ChatGPT connection testing](https://developers.openai.com/plugins/deploy/connect-chatgpt), [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) and [Worker rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
