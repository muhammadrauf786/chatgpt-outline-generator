# chatgpt-outline-generator: ChatGPT Outline Worker, Honest Limits

A Manifest V3 Chrome extension that polls a local Python backend for prompts, opens or reuses a ChatGPT tab, injects and submits each prompt, extracts the latest assistant response as text, and posts it back to the backend. It also contains a Google Trends keyword extractor that can rotate through ten countries.

Write-up with honest limits: https://muhammadrauf.com/chatgpt-outline-generator-seo-content-outline/

## Read this first

The backend is not in this repository. There is no Python server, prompt queue, outline template, campaign file, package file or test suite here. The extension expects an unauthenticated service on localhost port 5004 with endpoints for prompts, commands, saved articles, completion marks, trends, heartbeat and logs. Without that missing service it polls, reports the server offline, and generates nothing.

It does not use the ChatGPT API. Despite the repository description, there is no API key, model choice or API request. It automates the signed-in ChatGPT web interface by finding page elements, clearing the composer, inserting text and clicking send. Page changes can break it, and automated use must follow the terms and rate limits of the account being used.

## Honest scope

- Credit: persistent worker identity, queue storage, status badge, six minute busy alarm, layered page selectors, generation observer, backend rejection handling and country rotation for Trends.
- Auto-connect is enabled by default. The background worker polls for commands every two seconds and prompts every five seconds, then can activate an existing ChatGPT tab, navigate it away from a conversation, clear its composer and submit a prompt without per-prompt confirmation.
- The popup only sets the worker ID and shows status. There is no visible start, stop, pause, auto-connect or delay control. The sidebar is not initialised by the popup path, and the toolbar click handler cannot fire while a default popup is registered.
- Manual campaign, pause, stop, delay and auto-connect message handlers exist, but no shipped interface sends those messages. Restored running queues do not resume by themselves, and the reload recovery flag is never set to true.
- Local validation is a stub. Empty content is valid, a refusal is not detected, and article validation always returns no retry reason, verified by execution. The cleaner module is loaded but never called, so raw extracted text is submitted.
- Extraction returns text, not HTML. If the response contains a code block, only the first code block is returned and the rest of the outline is dropped. If the stop button never appears, completion is forced after sixty seconds and the latest visible assistant message can be submitted even if it is old.
- Prompt injection returns success before the delayed send click. It removes the disabled attribute from the send button, and if no send button is found the background still believes injection succeeded until the safety alarm.
- Opening any Google Trends page starts extraction after fifteen seconds, paginates, sends keywords to the backend and closes the tab, including a tab opened manually. Backend skipped or blocked answers rotate to the next country.
- Logs, prompts, trend keywords and worker identity go to the unauthenticated localhost backend. Treat that backend as trusted local software only, never expose it to a network.
- Permissions include tabs, storage, alarms, activeTab and scripting. Scripting and activeTab are not used by the shipped code.

## Installation

```bash
git clone https://github.com/muhammadrauf786/chatgpt-outline-generator.git
cd chatgpt-outline-generator
```

Load the folder as an unpacked Chrome extension only after reviewing the automation behaviour above. A compatible localhost backend on port 5004 must be supplied separately. It is not included.

## Testing

Checked 28 December 2026. There is no test suite and no package file. The manifest parses as JSON and all twelve JavaScript files pass syntax checks. Validator and cleaner behaviour was executed in isolation with invented values. The extension was not loaded, no ChatGPT account or tab was touched, no Trends page was opened, and no backend was contacted.

## Build order

1. Ship the backend or remove every backend claim, with authenticated local endpoints and a documented prompt format.
2. Default auto-connect off, require explicit start, and never take over a tab or composer the user is actively using.
3. Add visible start, stop, pause and status controls, and initialise or remove the sidebar.
4. Restore real validation and cleaning, reject empty and refusal responses, and preserve the full response structure.
5. Confirm the prompt was submitted and that the extracted response belongs to that prompt before saving.
6. Make Trends extraction opt-in per tab and never close a manually opened tab.
7. Add tests with invented page fixtures and a fake backend.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Invented prompts, fake backend responses and page fixtures only.

## License

MIT, see [LICENSE](LICENSE). The existing licence holder line is unchanged.
