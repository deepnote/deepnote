# Build and publish data apps and Streamlit apps

Use **data app** for an HTML, CSS, and JavaScript page hosted by a data app project, and **Streamlit
app** for a Python UI. A data app can be interactive and run notebooks through the Deepnote API. Follow the matching
workflow to prepare files, publish, and verify the result as its intended viewer.

## Choose a workflow

Keep the user's chosen framework and hosting target. If neither is specified, choose by the work
needed:

| Need                                                                | Choose        | Prepare                                                         |
| ------------------------------------------------------------------- | ------------- | --------------------------------------------------------------- |
| Build a custom HTML/JS interface hosted by Deepnote                 | Data app      | A data app project and a browser build directory                |
| Run a Python UI with custom widgets                                 | Streamlit app | A `.py` entrypoint and its dependencies in the project's Files  |
| Use local Python, scheduling, or run history through a local server | Local server  | A browser build, a `.deepnote` file, and a `serveStatic` server |

Data apps run in the browser; their notebook runs use project hardware. Streamlit apps run on
project hardware. A local server runs on the operator's machine and can send notebook runs
to Deepnote.

Data app viewers must sign in and have project access, unless the app is public. A project admin can
make a published data app public in its **Share** dialog in Deepnote (Team and Enterprise plans);
anyone with its link can then open it without a Deepnote account, and other sites can embed it in an
iframe. The CLI, the API, and hosted MCP can publish and unpublish a data app but cannot make it
public. Streamlit apps follow the project's sharing settings, but only signed-in viewers with project access can
use their viewer API access. Apps published from notebook blocks are deprecated; do not build new ones.

## Prepare a Streamlit app

1. Write the `.py` entrypoint and install its dependencies so they survive a machine restart: list
   them in the project's `requirements.txt`, which the Init notebook installs on every start. An
   ad-hoc `!pip install` is gone after the restart that creating the app triggers. A customized Init
   notebook can drop that install, so check it still runs before publishing. Adding a package for an
   app that already exists installs nothing by itself, because re-publishing does not restart the
   machine; the app picks it up when the project's shared machine restarts and Init runs again. A
   hosted Streamlit app stays on that shared machine, so in a privately-run project an install from
   the editor, a terminal or `POST /v2/projects/{projectId}/machine/restart` hits the caller's own
   machine and never reaches the app; the shared machine is the one `PATCH …/machine` with
   `"restart": true` acts on (see [machines](https://deepnote.com/docs/deepnote-api-machines)). The
   app inherits the project's integrations and sharing settings and sleeps when its hardware is
   inactive.
2. If the app runs a notebook, deploy that notebook before publishing. Keep the local `.deepnote`
   file's block IDs aligned with the deployed notebook; preview with
   `deepnote run <file> --cloud --push --dry-run`, then apply the intended changes with
   `deepnote run <file> --cloud --push --yes`.
3. Put the local dependencies in the project's Files: upload them in Deepnote, or push them with
   `deepnote sync --all-files` alongside a notebook push. Sync does not push a `.py`-only edit
   alone. Upload the entrypoint in Deepnote, or with `--upload` in the next step.
4. Follow [Publish a Streamlit app](cli-publish.md#publish-a-streamlit-app), then open the returned
   URL and test the app as its intended viewer.

Creating a Streamlit app restarts the project machine and interrupts active work. `--upload` and
sync both overwrite a changed entrypoint in place, so it keeps its app and URL. Deleting and
re-uploading an entrypoint can remove its app registration instead; publish again after that and use
the new URL. Some Streamlit apps created in the UI retain their registration.

For ordinary Python integration access, use the project's integrations. Federated-auth integrations
require each viewer to authenticate; see [Streamlit apps](https://deepnote.com/docs/streamlit).

For public API calls as the viewer, the project owner must enable Streamlit app API access, and
the viewer must be signed in with direct project access. This token can access notebooks and stored
DataFrames only in the hosting project. Handle missing viewer credentials with a sign-in/access
hint or saved results instead of offering a run that will fail.
Do not substitute the publisher's personal token.

## Prepare a data app

1. Use a data app project. Publishing refuses any other project type, and a `.deepnote` file cannot
   create one. Create it on the first publish with `deepnote publish <dir> --create <name>`, or have
   the user create it in Deepnote with **Create new → New data app**.
2. Build the HTML, CSS, JavaScript, and assets into a dedicated output directory such as `dist`.
   Exclude credentials and files that viewers should not receive.
3. Use browser-compatible code. A published app has no local `serveStatic` routes or Python
   server. If it runs notebooks, implement the viewer API flow below.
4. Follow [Publish a data app](cli-publish.md#publish-a-data-app).
5. Open the returned URL as a viewer with project access. Check assets, navigation, and any notebook
   runs in that hosted page.

Use the URL returned by Deepnote. `/` serves `index.html`; a path ending in `/` serves that
directory's `index.html`. Other paths serve exact filenames, so link to `about.html`, not `/about`.

### Add viewer API access

A published data app always has viewer API access. When it needs notebook inputs or runs, use the token handshake in
[cloud app example](https://github.com/deepnote/deepnote/tree/main/examples/local-runner/cloud-app): request a token from the Deepnote shell over `postMessage`, pin
the shell origin when sending and receiving messages, and send API requests to the returned API
origin. Keep personal development tokens out of the published build.

An app's viewer token can access notebooks and stored DataFrames in the hosting project, even when
it is private, and in other projects in the same workspace where the viewer has direct access,
unless they are private (workspace members have No access). Another private project is refused
even when the viewer owns it or was invited to it. Starting runs in other projects also requires
execute permission. The token cannot list notebooks. Use the handshake reply's
`notebookId` for the app's own notebook and supply other notebooks' IDs explicitly. Design the UI
around its supported operations:

- Read notebook inputs and block metadata, without source content.
- Read the notebook's [app data](https://deepnote.com/docs/deepnote-api-runs#return-structured-data-from-a-notebook).
- Start a detached run and poll that viewer's own run by ID.
- Render the returned `snapshotBlocks`; raw snapshot YAML and download URLs are unavailable.
- Read pages of a
  [stored DataFrame](https://deepnote.com/docs/deepnote-api-runs#read-a-stored-dataframe-page-by-page),
  except in a privately-run project.

A viewer's run replaces stored DataFrames unless it is started with
`detachedRunStorageMode: "readonly"`, so an app that reads them starts its viewers' runs with it.
Start over at page 0 whenever a page's `referenceId` differs from page 0's.
Instead of the handshake, a page can load `https://deepnote.com/static/app-client/v1.js`, whose
`Deepnote.connect()` gets and refreshes the token for the app's own project. Errors from its
`dataframe(name, { pageIndex, pageSize })` carry the server's message but not the status, so when a
page after page 0 fails, read page 0 again and start over if its `referenceId` changed.

Visitors of a public data app can start runs only when its public access is **Execute**. They get an
empty `snapshotBlocks` and no `error` for their runs, so read their results from app data once the
run succeeds.

Do not offer notebook enumeration, run history, or access to another viewer's runs in the embedded
app. Other endpoints return 403. If a local preview has these features, hide them when `isEmbedded`
is true and surface unexpected API errors.

Refresh the token through the handshake before its 15-minute expiry and retry authentication on a 401. Verify the hosted flow: a successful local preview with a personal token does not test viewer
permissions or token refresh.

## Run a local server

Use `serveStatic` from `@deepnote/local-runner` to serve the build and a notebook from `127.0.0.1`:

```ts
const { port, close } = await serveStatic({
  dir,
  notebookPath,
  runTarget: "cloud",
});
```

Choose `runTarget: "cloud"` (the default) to run in Deepnote using `DEEPNOTE_TOKEN`, or `"local"`
to use a local Python environment with `deepnote-toolkit[server]`. Cloud mode creates the notebook
if it does not exist; local mode writes snapshots beside the notebook and returns no cloud run ID.

Open the page at `127.0.0.1` or `localhost`: the server answers `403` to a request addressed to a
host name that is not a loopback name.

Build controls from `GET /api/info`, submit inputs to `POST /api/run`, and render outputs in the
page. Serve that page from the same server: its `POST` routes refuse browser requests from any other
origin, including a page on another port. Use the `@deepnote/local-runner/snapshot-reader` browser
bundle to read snapshot YAML.
For cloud scheduling and run history routes, consult the
[local-runner API](https://github.com/deepnote/deepnote/tree/main/packages/local-runner#readme) and
[run app example](https://github.com/deepnote/deepnote/tree/main/examples/local-runner/run-app).

Publishing this build as a data app does not deploy the local server. Replace local API calls
with the viewer API flow before publishing it to Deepnote.

## Choose the available tool

- With a terminal, use the CLI publishing workflow linked above.
- With only hosted MCP (`https://deepnote.com/mcp`), inspect its advertised tools. Use
  `write_file` to write a data app's files below `_deepnote_static/`, then `update_project` to publish
  or unpublish it. Set `overwrite` when replacing an existing file, and check the returned path:
  without it, Deepnote writes a uniquely named copy and the app keeps serving the old file. Do not use notebook execution to write app files. Hosted MCP can also write a
  Streamlit entrypoint with `write_file` and serve it with `create_streamlit_app`.
- Use local `@deepnote/mcp` for local `.deepnote` file work. It does not manage hosted apps or
  publish files.
