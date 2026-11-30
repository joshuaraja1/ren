# OpenApply voice handoff

In the original Ren app, say “Prepare my job application queue” or “Run OpenApply.”
Ren invokes OpenApply Agent's queue preparation entry point and reports how many
handoffs it prepared. The runner prepares a review queue. Employer submissions
remain in OpenApply's separate workflow.

Build the OpenApply Agent checkout with Node 22 and `npm ci && npm run build`.
Configure these environment variables for Ren's main process using absolute paths:

| Variable | Purpose |
| --- | --- |
| `REN_OPENAPPLY_DIR` | Trusted OpenApply Agent checkout containing `dist/src/cli.js` |
| `REN_OPENAPPLY_NODE` | Path to the Node 22 or newer executable |
| `OPENAPPLY_INPUT` | Private discovery configuration JSON |
| `OPENAPPLY_CANDIDATE` | Private candidate profile JSON |
| `OPENAPPLY_PREFERENCES` | Private search and application policy JSON |
| `OPENAPPLY_STATE` | Private discovery state JSON |
| `OPENAPPLY_OUTPUT` | Private queue output JSON |

Keep these files outside source control. Ren passes the configured paths to the
runner and reads the count from the runner's output. The model does not choose a
command or receive the private profile. Run Ren with these settings in its
process environment. A normal Finder launch may not inherit shell variables.

This integration uses the OpenApply Agent queue workflow as its execution
boundary. Production distribution still needs a supported configuration UI,
packaged dependency or hosted runner, and live verification of the complete
voice and application workflow.
