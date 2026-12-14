---
title: Scheduling
noIndex: false
noContent: false
---

Deepnote lets you execute your notebooks on a daily, weekly, monthly or hourly basis, or with a custom cron string. This is useful if you want to process data or update a dashboard at a regular frequency.

<Callout  status="info">
Scheduling is available on the Pro, Team and Enterprise plans. Hourly and custom cron schedules are available on Team and Enterprise, but not during a Team trial. Schedules that run more often than once an hour are available on the Enterprise plan.
</Callout>

### From exploratory analysis to production pipelines

Deepnote makes it easy to take your explorations to production. For example:

1. Imagine you build a churn prediction model and store it in the filesystem. You can add a second notebook to your project which runs on a weekly basis, fetches the activity data of your customers from the warehouse, runs a prediction, and triggers a retention campaign.
2. You can build a lead scoring model, and [create an app](/docs/creating-apps) which displays the most promising leads to your account executives. However, since you have so many leads and a very advanced model, the process might take a bit of time. You can schedule the notebook to run just before the sales team comes to work, so that the app contains fresh info whenever as soon as they open it.

### How to schedule a notebook

1. Click the calendar icon **Schedule notebook**, which is at the top of the notebook, next to the **Run** button
2. Enable **Schedule notebook**, configure the frequency at which you want the notebook to run, and then click **Save schedule**.
3. Additionally, you can also configure notifications for successful and failed runs, either by email or into Slack.

![Scheduling notifications](../assets/docs/scheduling/scheduling-notifications.webp)

Each notebook in a project can have its own schedule, and one notebook can have several.

### Several schedules for one notebook

Opening the scheduling dialog for a notebook that is already scheduled lists its schedules, and **Add schedule** below the list creates another one. Each schedule keeps its own frequency, input values, notifications and auto-pause settings, and runs independently of the others: a schedule skips a run while its own previous run is still going, but sibling schedules never block each other.

- **Name.** An optional label of up to 100 characters that tells a notebook's schedules apart. It shows in the schedule list, in the project's run history and in Slack and email notifications about the run. Without a name, a run is labelled by its frequency, and in run history also by its input values. Input values stay out of notifications, since Slack channels and email recipients may not have access to the project.
- **Use different input values.** Give a schedule its own values for the notebook's [input blocks](/docs/input-blocks). Its runs use those values instead of the ones saved in the notebook, so the same notebook can run once per region, segment or date. Inputs you leave alone keep the notebook's saved values. If a stored value no longer matches the notebook, for example because the input block was renamed or removed, the run is skipped and counts as a failure towards auto-pause, so update the schedule after changing a notebook's inputs.
- **Update notebook with run results.** At most one schedule of a notebook writes its results back into the notebook. A schedule with its own input values never does, and turning those values off again doesn't turn write-back back on. The option is also unavailable in a project that runs privately. Every run's results stay in the run history and [run snapshots](/docs/run-snapshots) either way.

Deleting a schedule stops its future runs; its past runs stay in version history.

Schedules can also be managed outside the app: with the [Deepnote API](/docs/deepnote-api-runs#schedules), with [`deepnote schedule`](/docs/deepnote-cli) from the terminal, and by AI agents through the [Deepnote MCP server](/docs/deepnote-mcp).

### How to know if your scheduled notebook ran successfully

If an exception is raised during the run, the run is considered failed; otherwise, it's successful. Please note that if an error is raised in a block, the subsequent blocks are not executed. Every run automatically creates a [run snapshot](/docs/run-snapshots), an immutable record of the notebook's state after execution. You can review snapshots of successful and failed runs from the Runs sidebar or the project logs.

![Scheduling versions](../assets/docs/scheduling/scheduling-versions.webp)

<Callout status="info">
Schedules that fail repeatedly are automatically paused to avoid wasting compute on runs that keep erroring. You can review and re-enable a paused schedule from the scheduling settings.
</Callout>

### Federated authentication

Scheduled notebooks can use integrations that rely on federated (OAuth) authentication, such as Snowflake and BigQuery OAuth. Scheduled runs authenticate using the OAuth tokens of the user who set up the schedule. Those tokens can expire or be revoked. For reliable, unattended execution, we recommend service account authentication for BigQuery or username-and-password authentication for Snowflake.

### Projects with private outputs

In a project with [private outputs](/docs/private-outputs), a scheduled run uses its owner's machine, and the owner's credentials for OAuth integrations, and only the owner sees its results. The option to update the notebook with the run's results isn't available.

### Alerts

You can use the scheduled notebook to periodically check the consistency of your data and use the notification system to alert you when the notebook fails (i.e. the consistency check fails).
