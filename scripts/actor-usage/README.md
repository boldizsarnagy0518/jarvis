# Actor session usage experiment

Run from the repository root with Node.js 24.13.0 (tested). No package installation or running Agent Host is needed.

```powershell
node scripts/actor-usage/report.mts --demo
node --test scripts/actor-usage/usage.test.mts scripts/actor-usage/ahp.test.mts
```

For a local snapshot, pass pairs of Actor addresses and paths to existing Copilot logs.
Replace the example paths with your own. The parent folder of each file must be its SDK session ID.

```powershell
node scripts/actor-usage/report.mts "Alex@one" "C:\logs\s1\events.jsonl" "Alex@one" "C:\logs\s2\events.jsonl"
```

The caller supplies the Actor bindings. The script reads only the named files and prints
counts, Actor addresses and session IDs. It does not discover chats or verify who owns them.
Keep real logs outside the repository. Rerun to refresh.

- `0` is measured. `unknown` means no usable measurement for that field.
- `partial` means at least one supplied session or usage record lacks that field.
  Missing events or sessions outside the supplied data cannot be detected.
- The experimental reader expects individual `session.usage_record` events in the
  prototype's JSONL format. It counts a record with an explicit source only in that
  source session, deduplicating by accounting usage ID or, as a fallback, event ID.
  Include the original session log to count those calls.
- An unreadable or malformed file, duplicate session binding or conflicting count
  aborts the report. An incomplete final line can occur during a write. Retry after it completes.

`usage.mts` takes normalized measurements independently of Copilot.
The adapter in `report.mts` has only been tested on synthetic data. There is no
VS Code UI, automated session mapping, or task or contract attribution.

## Agent Host experiment

`ahp.mts` separately evaluates a snapshot shaped like the turns returned by Jarvis
`readActorChatHistory`. Its tests use synthetic snapshots. The demo and JSONL CLI
above do not connect to VS Code. See [findings and live test plan](FINDINGS.md)
and the [proposed issue](ISSUE.md).
