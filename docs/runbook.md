# Running Afterword

[Project overview](../README.md) · [Interactive workspace](../index.html) · [Fictional inputs](../src/examples.js)

## Reproduce a review

Run these commands from the repository root with Node.js 22.13+ and a fresh, dedicated database path. SQLite may emit an experimental feature warning on stderr. Successful commands write JSON to stdout.

```sh
node src/cli.js example northline | node src/cli.js ingest --db meetings.sqlite
node src/cli.js report --db meetings.sqlite
```

The report shows one meeting awaiting review, one unresolved action and one correction. The first ingest returns the record with the task keys and numbered source lines. Confirm lines 2 and 4, then resolve the manager briefing.

```sh
printf '%s\n' '{"id":"northline","revision":1,"edits":[{"key":"schedule the manager briefing","owner":"Mara Chen"}]}' |
  node src/cli.js approve --db meetings.sqlite

node src/cli.js example northline | node src/cli.js ingest --db meetings.sqlite
node src/cli.js report --db meetings.sqlite
```

Check for an approved packet, then a `duplicate` event. The report now counts three approved tasks across three owners. The packet contains plain text `slack` and `email` fields. Both are drafts. Repeated approval exits with an error.

To exercise a corrected revision, pipe a modified source event into the same database.

```sh
node src/cli.js example northline |
  node -e "const m=JSON.parse(require('node:fs').readFileSync(0,'utf8')); m.revision=2; m.transcript=m.transcript.replace('by Friday','by Tuesday'); console.log(JSON.stringify(m))" |
  node src/cli.js ingest --db meetings.sqlite

node src/cli.js example northline | node src/cli.js ingest --db meetings.sqlite

printf '%s\n' '{"id":"northline","revision":2,"edits":[{"key":"schedule the manager briefing","owner":"Mara Chen"}]}' |
  node src/cli.js approve --db meetings.sqlite
```

The old event returns `stale`. Approval for revision 2 yields one updated task and two unchanged tasks. A reviewer must resolve any missing owners again because earlier manual choices do not silently carry forward.

## Event contract

The CLI reads one JSON object per call, up to 256 KiB. Convert any upstream meeting export to this format before ingestion. The browser and CLI are independent demonstrations that share the same rules. The browser export is a review snapshot, while the CLI expects the meeting object itself.

```json
{
  "id": "training-handoff",
  "title": "Training handoff",
  "revision": 1,
  "date": "2026-10-12",
  "people": ["Rae Song", "Sam Roy"],
  "transcript": "Rae Song: I will update the guide by Friday.\nSam Roy: Correction: Rae Song will update the guide by Thursday."
}
```

- Use a stable meeting ID of 1–64 lowercase letters, digits, underscores or hyphens, starting with a letter or digit. Use a positive integer revision. The title allows up to 120 characters.
- Supply 1–40 distinct participant names and one speaker per line, with exact roster spelling. The transcript allows 30,000 characters, 200 nonblank lines and 500 characters of speech per line. Blank rows are removed before line numbering.
- Calendar dates use `YYYY-MM-DD` between 2000 and 2099. The words `today` and `tomorrow` use the meeting date. Weekdays resolve to their next occurrence, so Monday spoken on Monday means seven days later. All calculations use UTC calendar days. Past or invalid due dates need review.
- Use `I will`, `I'll`, a roster name followed by `will`, or `Can someone`. Put the due date after `by`. Prefix a replacement with `Correction:`, a withdrawal with `Cancel:` and a decision with `Decision:`. See [examples](../src/examples.js).
- An action key is the lowercased action wording with whitespace collapsed. Dates and owners are separate fields. Rewording a task changes its identity. Two distinct tasks with identical wording may merge. Do not rely on free-form speech recognition, translations or implied commitments.

### Review and reporting

Send `id`, `revision` and optional `edits` to `approve`. Each edit must use an exact extracted `key`. Set `owner` from the roster, set `due` to an ISO date or use `"omit":true`. Unresolved included tasks block approval. Inspect the numbered transcript before approving. Amend the source in a new revision to change the task wording.

A report counts the latest revision of each meeting. Pending revisions replace earlier approved counts until fresh approval. The pending `unresolved` count is the number of extracted tasks needing ownership or date input, prior to any unsaved browser edits. The `corrections` count measures explicit correction lines. The `byOwner` map covers approved tasks only. A newer packet compares tasks to the last approved revision, even if multiple unapproved revisions intervened. Disappearing or intentionally omitted prior tasks appear as withdrawals.

### Optional overlooked-commitment check

On a machine with a trusted, local-only Ollama service and an already installed local model, the CLI can send **only unclassified lines** to the loopback chat endpoint. Replace the example model tag with the local tag if needed. Use a fresh database for this experiment. Inspect your local service configuration before enabling it. A loopback URL alone cannot guarantee how a separate service handles its inputs.

```sh
node src/cli.js example fieldnotes |
  node src/cli.js ingest --db flagged.sqlite --model llama3
```

The model might flag line 5, an offer to take care of an email. Its [structured output](https://docs.ollama.com/capabilities/structured-outputs) can only supply line numbers from the unmatched set. Unexpected fields, malformed JSON, fabricated line numbers and incomplete responses fail intake. Review any flags. For a genuine omission, revise the notes using an explicit commitment and ingest a higher revision. Otherwise, include `"acknowledged":true` when approving the reviewed revision. Model accuracy is unmeasured. The tests use an injected responder, with no daemon or model download.

## Recovery and operating limits

| Event | Behavior | Operator action |
| --- | --- | --- |
| Same revision and normalized payload | Returns `duplicate` with the current record. | Reuse the stored packet. |
| Older revision | Returns `stale` with the latest record. | Inspect the latest version. |
| Same revision, different payload | Exits nonzero. | Resolve the upstream conflict and raise the revision. |
| Unsupported model response or 45-second timeout | Leaves the incoming revision uncommitted. | Check the local service and retry the same event. |
| Database contention | SQLite waits up to four seconds for the write lock. | Retry the same input after contention clears. |
| Invalid or repeated approval | Rolls back the transaction. | Inspect the current record by replaying its source event. |

The optional model runs outside the write transaction. After it returns, the ledger rereads the current revision under `BEGIN IMMEDIATE` so a slower worker cannot override a newer event. Concurrent retries can still spend duplicate inference time. Each accepted revision stores its full transcript and any approved drafts in a dedicated, unencrypted SQLite file. JSON output and browser downloads can contain the same text. Keep fictional data only and exclude local exports and databases from version control. This demo has no user authentication, remote delivery, retention service or automatic deletion.

Run `npm test` for the automated checks. In the browser, test a missing owner, a correction, a conflicting assignment, approval, replay and a revised transcript. Check that citations still point at the correct lines and that no network requests occur after the initial static assets load.
