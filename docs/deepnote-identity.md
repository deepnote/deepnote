---
title: Deepnote identity
description: Filter SQL query results by the person running the project, so each app viewer sees only their own data.
noIndex: false
noContent: false
---

<Callout status="info">
Available on the Team and Enterprise plans
</Callout>

The Deepnote identity integration lets SQL blocks know who is running them. Use it to filter rows by viewer, so one app shows each person only the data meant for them.

## Setting up the integration

1. Open **Integrations** in the project's right-hand sidebar.
2. Create a **Deepnote identity** integration and give it a name.
3. Connect it to the project.

Deepnote identity requires **Private outputs**. If the project doesn't have them on yet, Deepnote asks you to turn them on when you connect the integration. With private outputs on, each person runs the project on their own machine and sees only their own results. Turning them on stops everything running in the project and clears all results, and it can't be undone.

Keep your database integration connected as well. Deepnote identity doesn't connect to a database. It only tells your queries who is running them.

## Filtering rows by viewer

In a connected project, SQL blocks can use two functions:

- `deepnote_logged_in_user()` returns the email of the person running the block.
- `deepnote_user_groups()` returns the names of their [user groups](/docs/team-permissions#user-groups) in the workspace.

Use them like any other [Python variable in SQL](/docs/sql-cells#using-python-and-sql-together):

```sql
SELECT *
FROM deals
WHERE owner_email = {{ deepnote_logged_in_user() }}
```

To filter by groups, use `inclause`:

```sql
SELECT *
FROM regional_sales
WHERE region IN {{ deepnote_user_groups() | inclause }}
```

If a person isn't in any group, the query returns no rows.

<Callout status="warning">
Anyone who can edit the project can change the query, so only give edit access to people who may see all the data.
</Callout>

## Apps

An app in a project connected to Deepnote identity opens only for signed-in people with access to the project. Each viewer runs the app as themselves, so everyone sees their own rows.

A data app must be private before you connect the integration, and it can't be made public while the integration is connected. See [Data apps](/docs/data-apps).

## Disconnecting the integration

When you disconnect Deepnote identity, queries that use its functions stop working, and private outputs stay on. A published app shared publicly or by link opens for signed-out visitors again.
