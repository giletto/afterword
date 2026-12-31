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

### Scan approved work

Use the approved revision 1 from above. The scan date is explicit, so a timer can call the same command without relying on the host clock. No timer is installed. Use ISO calendar dates in the meeting’s agreed time zone.

```sh
printf '%s\n' '{"id":"northline","revision":1,"asOf":"2026-10-15"}' |
  node src/cli.js scan --db meetings.sqlite
printf '%s\n' '{"id":"northline","revision":1,"asOf":"2026-10-15"}' |
  node src/cli.js scan --db meetings.sqlite
printf '%s\n' '{"id":"northline","revision":1,"asOf":"2026-10-16"}' |
  node src/cli.js scan --db meetings.sqlite --drafts
printf '%s\n' '{"id":"northline","revision":1,"asOf":"2026-10-16","complete":["R1-T1"]}' |
  node src/cli.js scan --db meetings.sqlite
```

| Pass | Expected result |
| --- | --- |
| First Thursday scan | One owner reminder for R1-T1. |
| Same date | Zero new routes. The owner reminder is still active. |
| Friday | Two newly staged routes. Operations gets the overdue roster, the owner gets the guide. The prior roster reminder retires. |
| Roster complete | One active route remains. Repeating completion leaves counts unchanged. |

The default receipt contains dates, counts, task references and routes. The explicit `--drafts` switch also prints names and action text. A route key is local to its meeting. Use the meeting ID with the key when correlating records. A scan is a snapshot, so sending every returned row again would duplicate messages. This demo never sends them.

An immediate SQLite transaction checks the latest approval and saves the scan. Backdated scans, unknown references, duplicate references within one request and stale revisions fail. New notes pause reminders. An unchanged action, owner and deadline keep their prior reference and completion state across approval. Reassignment or a deadline change creates a new slot. Removed work cannot reappear as a current draft.

### Correct a deadline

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

### Prove a withdrawal and a privacy check

After the two approvals above, use the same test database for a third revision. The manager briefing is now absent. Check its exact action key in the `baseline` array returned by ingest.

```sh
node src/cli.js example northline |
  node -e "const m=JSON.parse(require('node:fs').readFileSync(0,'utf8')); m.revision=3; m.transcript=m.transcript.split('\n').filter(line=>!line.includes('manager briefing')).join('\n'); console.log(JSON.stringify(m))" |
  node src/cli.js ingest --db meetings.sqlite

printf '%s\n' '{"id":"northline","revision":3,"reviewer":"mina","confirmedWithdrawals":["schedule the manager briefing"]}' |
  node src/cli.js approve --db meetings.sqlite
node src/cli.js audit northline --db meetings.sqlite
```

Each previously approved action that is absent, explicitly cancelled or omitted must appear once in `confirmedWithdrawals`. An extra, duplicated or missing key rejects the entire approval. An action omitted before its first approval is never counted as a withdrawal. The reviewer's choice is recorded as `desk` by default, `jordan` or `mina`. These are fixed demonstration identities.

```sh
node src/cli.js example access | node src/cli.js ingest --db meetings.sqlite
printf '%s\n' '{"id":"access","revision":1,"reviewer":"jordan","privacyReviewed":true}' |
  node src/cli.js approve --db meetings.sqlite
node src/cli.js audit access --db meetings.sqlite
```

Review lines 3 and 4 before confirming. The CLI masks selected email, ten-digit phone and labelled staff ID formats before parsing new notes. A detected contact in the title is rejected. The ledger keeps a fingerprint of normalized original lines to distinguish different source events that produce the same masked text. Audit output contains counts, reviewer codes, line numbers and timestamps. The `report` command is different and includes a breakdown by participant. Do not publish operational output.

## Event contract

The CLI reads one JSON object per call, up to 256 KiB. Convert any upstream meeting export to this format before ingestion. The browser and CLI are independent demonstrations that share the same rules. Browser downloads contain audit metadata or approved draft text. Neither is an intake event.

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

### Check an indirect commitment

The browser runs the [local classifier](../src/screen.js) automatically. In the CLI use `--screen` on the **first** intake of each new revision. A retry reads the stored result without running inference again. Choose one of `--screen` and `--model`, or omit both to use only the explicit grammar.

```sh
node src/cli.js example vendor | node src/cli.js ingest --screen --db vendor.sqlite
printf '%s\n' '{"id":"vendor","revision":1,"acknowledged":true,"privacyReviewed":true}' |
  node src/cli.js approve --db vendor.sqlite
node src/cli.js audit vendor --db vendor.sqlite
npm run evaluate
```

Review lines 2 and 4 before accepting the example decision to leave them as notes. Masked line 5 needs a separate privacy check. A confirmed commitment should instead be recorded explicitly in a new revision. Neither flag can add task text, dates or recipients.

The model fits logistic regression to 40 positive and 40 negative fictional examples once per process or tab. It uses binary word and word-pair features, 160 full-batch steps, L2 regularization and a fixed 0.63 threshold. The transcript never updates the weights. The UI shows contributing phrases, not calibrated probabilities. Only unclassified lines without detected identifiers are eligible.

The [development set](../examples/evaluate.js) contains 32 separately written English lines. Its labels mean that a reviewer should check for a missed request. The model flagged 13 of 16 requests and 2 of 16 ordinary remarks. Three requests were missed. For example, “How about I do the first pass?” was missed, while “Can you hear me clearly?” raised a false alarm. The evaluation prints all five errors. This is a reproducible development check with a known vocabulary. It cannot establish performance on unseen meetings, other languages or real customer data.

### Optional Ollama check

On a machine with a trusted, local-only Ollama service and an already installed local model, the CLI can send **only unclassified lines without detected identifiers** to the loopback chat endpoint. Replace the example model tag with the local tag if needed. Use a fresh database for this experiment. Inspect your local service configuration before enabling it. A loopback URL alone cannot guarantee how a separate service handles its inputs.

```sh
node src/cli.js example fieldnotes |
  node src/cli.js ingest --db flagged.sqlite --model llama3
```

The model might flag line 5, an offer to take care of an email. Its [structured output](https://docs.ollama.com/capabilities/structured-outputs) can only supply line numbers from the unmatched set. Unexpected fields, malformed JSON, fabricated line numbers and incomplete responses fail intake. Review any flags. For a genuine omission, revise the notes using an explicit commitment and ingest a higher revision. Otherwise, include `"acknowledged":true` when approving the reviewed revision. Ollama accuracy is unmeasured. The tests use an injected responder, with no daemon or model download.

## Recovery and operating limits

| Event | Behavior | Operator action |
| --- | --- | --- |
| Same revision and normalized payload | Returns `duplicate` with the current record. | Reuse the stored packet. |
| Older revision | Returns `stale` with the latest record. | Inspect the latest version. |
| Same revision, different payload | Exits nonzero. | Resolve the upstream conflict and raise the revision. |
| Unsupported model response or 45-second timeout | Leaves the incoming revision uncommitted. | Check the local service and retry the same event. |
| Database contention | SQLite waits up to four seconds for the write lock. | Retry the same input after contention clears. |
| Scan against a pending or old revision | Generates no reminders. | Inspect the latest approval and its references before scanning again. |
| Invalid or repeated approval | Rolls back the transaction. | Inspect the current record by replaying its source event. |

The optional model runs outside the write transaction. After it returns, the ledger rereads the current revision under `BEGIN IMMEDIATE` so a slower worker cannot override a newer event. Concurrent retries can still spend duplicate inference time. Each newly accepted revision stores its masked transcript and approved drafts in an unencrypted SQLite file. Previously stored records are not rewritten. Use a fresh database when upgrading this demo. Intake output includes masked notes. The browser audit omits free text, while the separate draft download includes names and message content. Keep fictional data only and exclude local exports and databases from version control. This demo has no user authentication, remote delivery, retention service or automatic deletion.

Run `npm test` for the automated checks. In the browser, test a missing owner, a correction, a conflicting assignment, approval, replay and a revised transcript. Check that citations still point at the correct lines and that no network requests occur after the initial static assets load.
