---
title: Custom environments
noIndex: false
noContent: false
---

If [default environments](https://deepnote.com/docs/default-environment) don't meet your project's requirements, you can create **custom environments** in Deepnote. You build the image outside Deepnote and add it to your project.

## How does it work?

At its core, each project's runtime environment is a **Docker image**, giving you extensive customization options. Anything you can define in a Dockerfile can be implemented in your Deepnote project. This is particularly powerful for:

- Building libraries from source with specific versions
- Installing custom binary dependencies
- Managing Python packages through requirements.txt

Custom environments are especially valuable for complex projects where dependency installation is time-consuming and needs to be reused across multiple notebooks.

## Requirements

We recommend building your custom Dockerfile on top of our `deepnote/python:3.x` base image to ensure compatibility with all Deepnote features. If you're creating an environment from scratch, your image must meet these requirements:

- Python (versions 3.11-3.14) installed and accessible via the `python` command
- Built for the `linux/amd64` platform (M1 Mac users: use `-platform linux/amd64` flag)
- Functioning `pip` installation that can install packages to Python's path
- `bash` and `curl` installed

### Package Installation

All pip installations must use our constraints file:

```bash

pip install tensorflow -c https://tk.deepnote.com/constraints<PYTHON_VERSION>.txt

```

This constraints file helps prevent library conflicts and ensures compatibility with Deepnote's features like the variable explorer and interactive DataFrame views. You don't need to install dependencies for these features. Deepnote detects and loads them at runtime.

## How to create a custom environment?

### Local Dockerfile

<Callout status="warning">
**Building a Dockerfile in Deepnote will stop working on January 15, 2027.** Build your image outside Deepnote and add it as a [hosted Docker image](#hosted-docker-image) instead. See [Move a Dockerfile environment to a hosted image](#move-a-dockerfile-environment-to-a-hosted-image).
</Callout>

Building a local Dockerfile in Deepnote is available only on **Team** and **Enterprise** plans.

You can customize your environment by placing a `Dockerfile` in your project's root directory. Deepnote handles all the image building and hosting for you.

The most common approach is to extend one of our default environments. For example, here's how to add [OpenCV](https://opencv.org/) dependencies to our Python 3.11 base image:

```
FROM deepnote/python:3.11

RUN apt update && apt install -y ffmpeg libsm6 libxext6

```

To use your local Dockerfile, simply select **Dockerfile** from the Environment dropdown.

![The Environment selection dialog with Dockerfile selected.](../assets/docs/CzaaCxT1QO5mqxUtXavA.webp)

When building from a local Dockerfile, only the following Docker instructions are supported:

- **FROM**: Start with any public base image or [Deepnote environment](https://hub.docker.com/u/deepnote)
- **RUN**: Execute commands as root to install libraries and tools
- **ENV**: Set environment variables or define default Jupyter kernels

Local Dockerfile builds are available on **Team** and **Enterprise** plans with the following constraints:

- Maximum build time: 60 minutes
- For longer builds, build outside of Deepnote (see below)

### Hosted docker image

**Public images**

You can use any publicly available Docker image from repositories like [Docker Hub](https://hub.docker.com/), giving you access to thousands of pre-configured environments.

**Private Repositories**

**Team** and **Enterprise** users can connect to private image repositories from:

- [Docker Hub](https://deepnote.com/docs/docker-hub)
- [Google Container Registry](https://deepnote.com/docs/google-container-registry)
- [Amazon ECR](https://deepnote.com/docs/amazon-ecr)

To use private repositories:

1. Create an integration with your repository provider
2. Add your credentials
3. Connect the integration to projects where you need your private images

![The Add Docker environment dialog with the Name and Docker image fields and private image provider guidance.](../assets/docs/m8a18CpYRaCyRNQEF0bk.webp)

### Move a Dockerfile environment to a hosted image

If a project uses the **Dockerfile** environment, move it to a hosted image before January 15, 2027:

1. Build the image from the same Dockerfile on your computer or in CI. Build it for the `linux/amd64` platform:

   ```bash
   docker build --platform linux/amd64 -t <registry>/<image>:<tag> .
   ```

2. Push the image to a registry, for example Docker Hub, Google Container Registry or Amazon ECR:

   ```bash
   docker push <registry>/<image>:<tag>
   ```

3. For a private registry, create an integration for it and connect the integration to the project. See [Private Repositories](#hosted-docker-image).
4. In the project's **Environment** settings, add the image as a custom environment and select it.

Packages that you install in the Dockerfile with `pip` must still use the [constraints file](#package-installation).

## Keep environment settings

When you duplicate a project, all environment configurations come with it - saving you from setting everything up again.
Note: This doesn't apply when duplicating to a different workspace. In that case, you'll need to reconfigure your environment.

Pro tip: Need the same environment across many projects? Create a [project template](https://deepnote.com/docs/projects#project-templates) - it's the most efficient way to standardize your setup.
