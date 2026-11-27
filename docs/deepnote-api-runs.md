---
title: Running notebooks with the Deepnote API
description: Run a Deepnote notebook from your own code with input values, wait for it to finish, read its outputs as JSON, and manage schedules through the API
noIndex: false
noContent: false
---

A notebook is a function your other systems can call. Pass it input values, let it run with the
project's environment and integrations, and read back the tables, charts and text it
produced. Use this to put a notebook behind a product feature, refresh a report when a pipeline
finishes, or post this week's numbers to Slack.

All examples use `$DEEPNOTE_TOKEN`; see [Authentication](/docs/deepnote-api#authentication).

## 1. Find the notebook and its inputs

`GET /v2/notebooks/{notebookId}` returns the notebook's blocks and, when it has
[input blocks](/docs/input-blocks), the inputs you can set:

```bash
curl -s "https://api.deepnote.com/v2/notebooks/$NOTEBOOK_ID" \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN" | jq '.notebook.inputs'
```

```json
[
  {
    "name": "region",
    "type": "input-select",
    "value": "EU",
    "options": ["EU", "US"]
  },
  { "name": "since", "type": "input-date", "value": "2026-01-01" }
]
```

Each input has a `name`, its `type` and its current `value`, plus `options`, `min`, `max` or `step`
where the input type has them.

## 2. Start a run

```bash
curl -s -X POST https://api.deepnote.com/v2/runs \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "notebookId": "'"$NOTEBOOK_ID"'",
    "inputs": { "region": "US", "since": "2026-10-01" }
  }'
```

```json
{
  "runId": "4f6c…",
  "status": "pending",
  "createdAt": "2026-11-04T09:00:00.000Z"
}
```

Input values are strings, booleans (checkboxes) or arrays of strings (multi-selects), keyed by
input `name`. They never change the values saved in the notebook. In a detached run they apply to
that run only; in a live run (`"detached": false`) they stay in the kernel and affect later
executions until they are overwritten or the kernel restarts.

By default the run is **detached**: Deepnote runs a copy of the notebook on its own machine, so it
does not disturb anyone working in the editor and does not change the outputs they see. A detached
run also accepts:

- `machineType`: run on different hardware than the project uses, for example a GPU for one heavy
  job. Valid ids come from `GET /v2/machine-types`. It needs permission to manage the project's
  hardware and a plan that includes that machine.
- `detachedRunStorageMode: "readonly"`: make the project's persistent storage read-only for the
  run. The run can still create temporary files.

Set `"detached": false` to run in the project's live editor session instead. A live run reuses the
kernel's state and updates the outputs everyone sees, and it can run selected blocks with
`blockIds`. Add `"runDependentBlocks": true` to also re-run the blocks that depend on them.

## 3. Wait for the result and read the outputs

Poll `GET /v2/runs/{runId}` until `status` is one of `success`, `error`, `internal_error` or
`stopped`. Ask for `snapshotDelivery=blocks` to get every executed block's outputs as JSON:

```bash
curl -s "https://api.deepnote.com/v2/runs/$RUN_ID?snapshotDelivery=blocks" \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN"
```

The response's `run.snapshotBlocks` lists each block with its `id`, `type` and Jupyter-style
`outputs`. Outputs are stored a moment after the run finishes, so also wait until `snapshotStatus`
is no longer `pending`: it becomes `available`, or `unavailable` when nothing was stored. A notebook
with no blocks to run can stay `pending`, so stop waiting after a short while. Very large outputs
are shortened to `outputHead` and `outputTail` unless you add `fullOutputs=true`.

There are two other ways to receive the result:

| `snapshotDelivery`      | You get                                                                         |
| ----------------------- | ------------------------------------------------------------------------------- |
| `downloadUrl` (default) | `snapshotDownloadUrl`, a short-lived link to the full `.snapshot.deepnote` file |
| `inline`                | `snapshotContent`, the same file as a string in the response                    |
| `blocks`                | `snapshotBlocks`, the executed blocks with their outputs and no source          |

A snapshot is a regular [`.deepnote` file](/docs/deepnote-format) with outputs, so you can open it
in the editor, keep it as a record, or read it with the
[Deepnote CLI](/docs/deepnote-cli) (`deepnote cat`, `deepnote inspect`).

### End to end in Python

```python
import os
import time

import requests

API = "https://api.deepnote.com/v2"
HEADERS = {"Authorization": f"Bearer {os.environ['DEEPNOTE_TOKEN']}"}
DONE = {"success", "error", "internal_error", "stopped"}
# (connect, read) timeouts, so a stalled request fails instead of hanging. The read timeout
# limits each wait for data, not the whole response, so `timeout` below is best effort: a
# request started just before the deadline can finish after it.
REQUEST_TIMEOUT = (5, 30)


def wait_for_retry(response: requests.Response, deadline: float, message: str) -> None:
    delay = int(response.headers["Retry-After"])
    if time.monotonic() + delay > deadline:
        raise TimeoutError(message)
    time.sleep(delay)


def poll_timeout(run_id: str, status: str | None, timeout: float) -> str:
    if status in DONE:
        return f"Run {run_id} ended with {status}, but its outputs weren't stored within {timeout} seconds"
    return f"Run {run_id} did not finish within {timeout} seconds"


def run_notebook(notebook_id: str, inputs: dict, timeout: float = 1800) -> list[dict]:
    deadline = time.monotonic() + timeout

    while True:
        if time.monotonic() > deadline:
            raise TimeoutError("Rate limited for longer than the timeout")
        response = requests.post(
            f"{API}/runs",
            headers=HEADERS,
            json={"notebookId": notebook_id, "inputs": inputs},
            timeout=REQUEST_TIMEOUT,
        )
        # A 429 means the run was not created, so starting it again is safe.
        if response.status_code == 429:
            wait_for_retry(response, deadline, "Rate limited for longer than the timeout")
            continue
        response.raise_for_status()
        break

    run_id = response.json()["runId"]

    status = None
    snapshot_checks = 0
    while True:
        if time.monotonic() > deadline:
            raise TimeoutError(poll_timeout(run_id, status, timeout))
        try:
            response = requests.get(
                f"{API}/runs/{run_id}",
                headers=HEADERS,
                params={"snapshotDelivery": "blocks"},
                timeout=REQUEST_TIMEOUT,
            )
        except (requests.ConnectionError, requests.Timeout):
            # Reading a run is safe to repeat, and the run keeps going meanwhile.
            time.sleep(max(0, min(5, deadline - time.monotonic())))
            continue
        if response.status_code == 429:
            wait_for_retry(response, deadline, poll_timeout(run_id, status, timeout))
            continue
        response.raise_for_status()
        result = response.json()["run"]
        status = result["status"]
        if status in DONE:
            # Outputs are stored a moment later; a notebook with nothing to run never gets them.
            if result["snapshotStatus"] != "pending" or snapshot_checks >= 6:
                break
            snapshot_checks += 1
        time.sleep(max(0, min(5, deadline - time.monotonic())))

    if status != "success":
        raise RuntimeError(result.get("error") or status)
    return result["snapshotBlocks"] or []


blocks = run_notebook(os.environ["NOTEBOOK_ID"], {"region": "US"})
for block in blocks:
    for output in block["outputs"]:
        print(block["type"], output.get("output_type"))
```

## Return structured data from a notebook

When the caller is code rather than a person, have the notebook return exactly the data it needs.
Display a JSON object in a block as an `application/json` output:

```python
from IPython.display import display

display({"application/json": {"revenue": float(total), "orders": int(order_count)}}, raw=True)
```

`GET /v2/notebooks/{notebookId}/app-data` then returns that object as `appData` from your newest
successful detached run of the notebook, together with `runCreatedAt`, when that run started, and
`agentBlockSummary` when the notebook has an [agent block](/docs/deepnote-agent) that writes a
summary. It reads the first `application/json` output, so keep one such block per notebook. This is
the same mechanism [data apps](/docs/data-app-projects) use to get their data. When a
data app [lets everyone with access see results without running it](/docs/data-app-projects#data-and-refreshes),
a viewer without results of their own gets the latest results from the app's editors and admins.

## Read a stored DataFrame page by page

When a result is too large for one JSON output, or callers should read it without starting a run,
have the notebook store it as a DataFrame under a name:

```python
from deepnote_toolkit.artifacts import store_dataframe

store_dataframe(df, "orders")
```

`store_dataframe` stores a pandas or polars DataFrame whole in the project's files and replaces the
one stored before under that name, which must match `[A-Za-z0-9_-]{1,128}`. Runs with read-only
project storage store nothing and get `None`, such as a public app's visitor runs and, by default,
the runs that data apps and `StreamlitCloudRunner` start for their viewers. Other runs store it,
even ones started with an app's viewer token.

- A pandas index other than the default `RangeIndex`, such as the one sorting, filtering or
  `groupby` leaves, is stored as an extra column. Call `df.reset_index(drop=True)` first to leave it
  out.
- A SQL block in **Query preview** mode can't be stored. Switch it to
  [DataFrame mode](/docs/sql-cells#output-modes) and run it again.

`GET /v2/projects/{projectId}/dataframes/{name}` then returns one page of it:

```bash
curl -s "https://api.deepnote.com/v2/projects/$PROJECT_ID/dataframes/orders?pageIndex=0&pageSize=100" \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN"
```

The response, with its rows cut to two:

```json
{
  "referenceId": "9d1e…",
  "rowCount": 2500,
  "columnCount": 2,
  "pageIndex": 0,
  "pageSize": 100,
  "pageCount": 25,
  "columns": [
    { "name": "order_id", "type": "int64", "timezone": null },
    { "name": "amount", "type": "float", "timezone": null }
  ],
  "rows": [
    ["100001", 42.5],
    ["100002", null]
  ]
}
```

`pageIndex` starts at 0, and `pageSize` defaults to 10 and can be at most 1000. Each row has one
value per column, in the order of `columns`. A missing value is `null`; otherwise a column's `type`
says how its values are encoded:

| `type`                  | Value                                                                        |
| ----------------------- | ---------------------------------------------------------------------------- |
| `integer`, `float`      | A number. NaN and infinities are `null`                                      |
| `int64`, `decimal`      | A decimal string, such as `"9007199254740993"`. pandas integers are `int64`  |
| `boolean`, `string`     | A boolean or a string                                                        |
| `date`, `time`          | `"YYYY-MM-DD"` or `"HH:MM:SS.sss"`                                           |
| `timestamp`             | ISO 8601 with milliseconds; with a `timezone`, in UTC and ending in `Z`      |
| `duration`              | A number of seconds                                                          |
| `binary`                | A base64 string                                                              |
| `list`, `struct`, `map` | An array, an object keyed by field name, or an array of `[key, value]` pairs |
| `null`                  | Always `null`                                                                |

To read the whole DataFrame, request pages `0` to `pageCount - 1` with the same `pageSize`. When
`referenceId` changes between pages, or a page below a `pageCount` returned earlier comes back
`400`, a new DataFrame was stored under the name: start again at page 0.

An API key reads stored DataFrames in the projects its user can view; in a private project, only
the owner's key can. Apps read them
[as their viewer](/docs/deepnote-api#apps-that-call-the-api-as-their-viewer). Besides the
[usual errors](/docs/deepnote-api#conventions), the endpoint returns `400` for a page past the last
one, `404` when nothing is stored under the name, and `422` when a page can't be served, where a
smaller `pageSize` may help. See the [API reference](/docs/api-reference) for its parameters.

## Run history

`GET /v2/notebooks/{notebookId}/runs` lists past runs of a notebook (started from the editor, a
schedule or the API), newest first, with their status and timestamps. It returns 20 runs per page
by default (`pageSize` up to 100); pass `pagination.nextPageToken` as `pageToken` to get older ones
until `hasMore` is `false`. Pass any `runId` to
`GET /v2/runs/{runId}` to read that run's outputs while its snapshot is kept; `snapshotExpiresAt`
says how long that is. See [Run snapshots](/docs/run-snapshots).

## Schedules

Keep schedules in code alongside everything else:

```bash
# Every weekday at 07:00 New York time
curl -s -X POST "https://api.deepnote.com/v2/notebooks/$NOTEBOOK_ID/schedule" \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "cron": "0 7 * * 1-5", "timezone": "America/New_York" }'
```

The same path takes `GET` to read the schedule, including `nextRunAt` and whether it is paused, and
`DELETE` to remove it. Posting again updates its `cron` and `timezone`, keeps its notification
settings, resumes it if it was paused after failures, and makes you its owner. `timezone` defaults to
UTC. Where the workspace allows several schedules per notebook, this path answers `409` for a
notebook that has more than one; use [schedules by ID](#schedules-by-id) for it. Creating or changing
a schedule needs a plan that includes scheduling, hourly and custom cron schedules need Team or
Enterprise, and schedules that run more often than once an hour need Enterprise. See
[Scheduling](/docs/scheduling) for what a scheduled run does, and
[`deepnote schedule`](/docs/deepnote-cli) for the same from the terminal.

### Schedules by ID

`GET /v2/schedules?notebookId=` lists a notebook's schedules, oldest first, each with the `id` the
routes below take:

```bash
curl -s "https://api.deepnote.com/v2/schedules?notebookId=$NOTEBOOK_ID" \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN"
```

`POST /v2/schedules` adds a schedule next to the notebook's others. Where the workspace allows only
one schedule per notebook, a second one answers `409`:

```bash
# Every day at 18:00 Prague time, with its own input values
curl -s -X POST https://api.deepnote.com/v2/schedules \
  -H "Authorization: Bearer $DEEPNOTE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "notebookId": "'"$NOTEBOOK_ID"'",
    "cron": "0 18 * * *",
    "timezone": "Europe/Prague",
    "name": "Evening",
    "inputs": { "region": "EU" }
  }'
```

`timezone` defaults to UTC, and `name` and `inputs` are optional. A name has up to 100 characters,
and runs of whitespace in it become one space. Where the workspace allows several schedules per
notebook, `inputs` sets the values the schedule's runs use: as in a run, strings, booleans or arrays
of strings keyed by input `name`. Elsewhere, input values answer `400`.

`PATCH /v2/schedules/{scheduleId}` with any of `cron`, `timezone`, `name` and `inputs` changes one
schedule, and `DELETE /v2/schedules/{scheduleId}` removes it. `inputs` replaces all of the
schedule's input values, `null` or `{}` removes them, and `"name": null` removes the name. A `PATCH`
resumes the schedule if it was paused and makes you its owner. Schedules added with
`POST /v2/schedules` don't update the notebook's outputs, and setting input values stops a schedule
from updating them. Removing the values doesn't turn that back on, but you can in Deepnote.

## Related

- [Deepnote API](/docs/deepnote-api) and the [API reference](/docs/api-reference)
- [Interactive sessions](/docs/deepnote-api-sessions): keep state between runs
- [Running notebooks in CI](/docs/deepnote-cli-ci): `deepnote run --cloud` does all of the above
  in one command
