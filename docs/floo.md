---
title: Floo
noIndex: false
noContent: false
---

Connect your Floo Postgres database to Deepnote to query data with SQL and analyze it with Python.

[Floo](https://getfloo.com/) is a platform for building and running production web apps with your agent: hosting, Postgres, auth, scheduled jobs and storage, managed through MCP and an API. An app that runs on Floo gets a managed Postgres database, and that database is a standard Postgres database, so Deepnote can connect to it with its PostgreSQL integration.

## Setup

### Step 1: Create a Floo app with a Postgres database

Go to [getfloo.com](https://getfloo.com/) and sign up, then create an app (or ask your agent to create one through the [Floo MCP server](https://getfloo.com/docs/guides/mcp)). Floo provisions a managed Postgres database for the app.

### Step 2: Get your database credentials ready

From your Floo app's database settings, copy the connection details for its Postgres database: host, database, port, and user, together with the database password, or the full connection string. Keep all values from the same database.

Treat the connection string as a secret: it carries your database password, so store it in the Deepnote integration below rather than pasting it into a notebook cell.

### Step 3: Create a Postgres integration in Deepnote

Open **Integrations** from the workspace sidebar and select **PostgreSQL**. Enter your connection details from the previous step, then click **Create integration**. See [PostgreSQL](/docs/postgresql) for the connection form and the environment variables Deepnote generates from your integration name, which let you connect from Python with `psycopg2` or SQLAlchemy.

If Floo restricts database access by IP address, add Deepnote's IP addresses to the allowlist. See [securing connections](/docs/securing-connections).

### Step 4: Connect a project and query your data

After creating the integration, connect it to your project when prompted. You can also click **SQL** below the notebook and select the integration. This lets you:

- Insert and execute SQL blocks in your notebook
- Browse the schema with **View schema** in the SQL block

## Use cases

### Exploratory data analysis

Use SQL and Python to explore the data your Floo app collects in production, such as signups, orders, or usage over time. Create charts, forecasts, or dashboards and organize them in your data workspace.

### Sharing reports

Share your Deepnote projects with colleagues to discuss results, get comments, or ask for help with code.

### Scheduled notebooks

Use [scheduled notebooks](/docs/scheduling) to run an ETL pipeline or a regular cleanup job against your Floo database.

## Resources

Learn more about [Floo](https://getfloo.com) or read its [documentation](https://getfloo.com/docs/guides/mcp)
