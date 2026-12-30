# Afterword

**[Open the interactive demo](https://giletto.github.io/afterword/)** · [Run the workflow locally](docs/runbook.md) · [Read the extraction rules](src/workflow.js)

Jules promised the eligibility roster on Wednesday, then corrected it to Thursday. Another participant asked for a manager briefing without assigning anyone. An automated recap that forwards both dates or guesses an owner creates more follow-up work.

Afterword turns meeting notes into a review queue, traces each proposed task to its source lines and prepares email and Slack drafts. A reviewer resolves gaps before approval. The SQLite CLI keeps revisions separate and prevents an old event from replacing an approved handoff.

![Afterword workspace](docs/preview.png)

[Compare the changed deadline and an action missing from revised notes](docs/review.png) · [Mobile view](docs/mobile.png)

### Try it in one minute

1. In **Benefits rollout**, select **Lines 2, 4** and compare the two dates. Only the corrected date enters the task list.
2. Assign **Mara Chen** to the manager briefing, then choose **Review drafts** and **Approve drafts**.
3. Click **Replay event** twice. **Export audit** still contains a single revision. Use **View drafts → Download drafts** for the approved text.
4. Choose **Try a correction → Process revision → Review drafts**. The guide moves from Friday to Tuesday. The manager briefing disappeared, so approval stays locked until you confirm its withdrawal.
5. Open **Access handover**. Check the masked lines. Only a reviewer who acknowledges that check can approve the packet.

Try **Payroll cutover** to resolve two people claiming the same work. A cancelled task stays out of the draft. **Support sync** covers a reassignment across New Year’s Day.

### Run it

Open [index.html](index.html) directly from a local copy, or use Node.js 22.13+ for the persistent workflow. No packages, API keys or installation steps are required for the default demo.

```sh
npm test
npm run demo
```

The CLI demo runs against an in-memory database. Its final report covers two fictional meetings, three approved tasks and one unresolved conflict. The [runbook](docs/runbook.md) includes a complete stdin-to-SQLite example and the optional local model check.

### Run a meeting in GitHub Actions

Each push processes the fictional Northline meeting. To try a different case, open [Meeting follow-ups](https://github.com/giletto/afterword/actions/workflows/ci.yml), choose **Run workflow** and select `northline`, `meridian`, `fieldnotes` or `access`. Review the run summary for owners, dates, source lines and unresolved actions. The [workflow](.github/workflows/ci.yml) creates a temporary SQLite ledger on the runner and stops before approval. It accepts only the bundled examples, requires no service credentials and uploads no files.

### What runs automatically

```mermaid
flowchart LR
  A[Meeting event] --> B{New revision?}
  B -->|No| C[Suppress retry or reject collision]
  B -->|Yes| D[Mask selected identifiers and extract commitments]
  D --> E[Reconcile corrections and cancellations]
  E --> F[Reviewer resolves gaps]
  D -. Unmasked notes only .-> G[Optional local Ollama check]
  G -. Flag line numbers .-> F
  F --> J{All checks confirmed?}
  J -->|No| F
  J -->|Yes| H[Approved draft packet]
  H --> I[Task changes + owner report]
```

| Component | Responsibility |
| --- | --- |
| [Workflow](src/workflow.js) | Validate the event, match commitments, preserve evidence, compute changes against the last approval and draft both messages. |
| [Ledger](src/store.js) | Serialize writes, enforce one row per meeting revision and recheck the latest revision after slow inference. |
| [Local model adapter](src/assistant.js) | Optionally highlight overlooked lines. Only valid line numbers can pass the review gate. |
| [Browser workspace](src/app.js) | Edit notes, review actions, compare revisions and download audit metadata separately from approved drafts. |
| [Privacy](src/privacy.js) | Apply limited email, phone and staff ID patterns and build a transcript-free receipt. |
| [Tests](test) | Cover date boundaries, bad input, stale events, conflicting owners, model output validation and two SQLite connections racing. |

### Verify the interface

The [browser checks](browser/scenarios.cjs) use Playwright Core with installed Chrome and axe-core. They test a complete correction, acknowledgments, export contents, replay, responsive layouts and automated accessibility rules. The app itself has no runtime packages.

CI runs the offline workflow. The live check targets the public Pages URL. Run either check locally after installing the test packages.

```sh
npm ci --prefix browser --ignore-scripts
npm --prefix browser run check
npm --prefix browser run check:live
```

### Scope

All meetings and organizations are fictional. The input is a normalized transcript similar to meeting-note exports. The browser runs deterministic rules entirely in memory and resets on reload. The CLI has an optional Ollama path tested with simulated responses. Neither version connects to a meeting account, sends email, posts to Slack or writes to a task manager. Review every draft and use fictional notes only.

Reviewer names simulate a handoff. There is no identity provider. Pattern matching can miss personal information, and a local SQLite file still contains the masked notes and drafts. For a real deployment, authenticate the reviewer, enforce retention and access rules, and test any delivery provider in a controlled environment.
