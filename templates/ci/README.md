# CI templates

Pipeline files that run a SaralAutomation Test Plan headless on Linux and keep the HTML and JUnit
reports. Every template uses the Docker image built from [`docker/Dockerfile`](../../docker/Dockerfile):

    docker build -t <registry>/saral-automation:<version> -f docker/Dockerfile .
    docker push <registry>/saral-automation:<version>

Then set the image name in the template.

| File                      | CI system                                 | Copy to                       |
| ------------------------- | ----------------------------------------- | ----------------------------- |
| `github-actions.yml`      | GitHub Actions                            | `.github/workflows/saral.yml` |
| `azure-pipelines.yml`     | Azure Pipelines                           | `azure-pipelines.yml`         |
| `Jenkinsfile`             | Jenkins (Docker Pipeline + JUnit plugins) | `Jenkinsfile`                 |
| `gitlab-ci.yml`           | GitLab CI                                 | `.gitlab-ci.yml`              |
| `circleci-config.yml`     | CircleCI                                  | `.circleci/config.yml`        |
| `bitbucket-pipelines.yml` | Bitbucket Pipelines                       | `bitbucket-pipelines.yml`     |

## Connection

`--connection-env <name>` builds the connection `<name>` (the one your tests use) from env vars, so
the project's own connection file (for example an `sfCli` alias on your laptop) is not needed in CI:

| Login               | Env vars                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| OAuth JWT (default) | `SARAL_SF_CLIENT_ID`, `SARAL_SF_USERNAME`, `SARAL_SF_JWT_KEY` (PEM text) or `SARAL_SF_JWT_KEY_FILE`, `SARAL_SF_LOGIN_URL` |
| Client Credentials  | `SARAL_SF_AUTH=clientCredentials`, `SARAL_SF_CLIENT_ID`, `SARAL_SF_CLIENT_SECRET`, `SARAL_SF_LOGIN_URL` (My Domain URL)   |

Other secrets your tests read (Password variables, other connections) come from
`SARAL_SECRET_<REF>_<KEY>` env vars. Keep all of them in the CI system's secret store.

## Exit codes

`0` all tests passed · `1` a test failed · `2` bad input or validation errors · `3` could not run
(login, browser). Run settings follow CLI flags > `SARAL_*` env vars > the plan > `saral.project.yaml`.
