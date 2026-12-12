# Connecting SaralAutomation to a Salesforce org

SaralAutomation does **not** support username/password/security-token login (SOAP `login()` or the
OAuth password flow). Salesforce is retiring SOAP `login()`, and new orgs have it switched off
("Failed: SOAP Login Disabled" in Login History). Use one of the four connection types below.
Secrets (refresh tokens, consumer secrets, private keys) are stored only in the OS keychain.

| Type | Best for | Needs an External Client App? |
|---|---|---|
| **Salesforce CLI alias** (`sfCli`) | Local development; quickest start | No |
| **OAuth Web** (`oauthWeb`) | People using Studio | Yes |
| **OAuth JWT Bearer** (`oauthJwt`) | CI and headless runs as a named user | Yes, with a certificate |
| **OAuth Client Credentials** (`oauthClientCredentials`) | Server-to-server runs as an integration user | Yes |

## Salesforce CLI alias

1. Install the CLI: `npm install -g @salesforce/cli`
2. Log in once: `sf org login web --alias saral-dev --instance-url https://<my-domain>.my.salesforce.com`
3. Create a connection with type **Salesforce CLI alias** and alias `saral-dev`.

SaralAutomation reads the instance URL with `sf org display --target-org <alias> --json`. Newer CLI
versions hide the access token there, so it then asks `sf org auth show-access-token`. The token
stays in memory and is never written to disk by SaralAutomation.

## Creating the External Client App (OAuth Web, JWT, Client Credentials)

In Setup, search **External Client App Manager** → **New External Client App**.

1. **Basic info:** a name (e.g. `SaralAutomation`), contact email, distribution state **Local**.
2. **API (Enable OAuth Settings):** tick **Enable OAuth**.
   - **Callback URL:** `http://localhost:1717/callback` — use the same port as the connection's
     *Callback port* (default 1717). Add one line per port if people use different ports.
   - **OAuth scopes:** `Manage user data via APIs (api)`, `Perform requests at any time
     (refresh_token, offline_access)`, `Manage user data via Web browsers (web)`.
3. **Flow enablement / security:**
   - OAuth Web: tick **Require Proof Key for Code Exchange (PKCE)**. If you untick
     **Require secret for Web Server Flow**, no consumer secret is needed; otherwise enter it in
     the connection's *Consumer secret* field.
   - JWT: tick **Enable JWT Bearer Flow** and upload the certificate (`server.crt`, see below).
   - Client Credentials: tick **Enable Client Credentials Flow** and, under **Policies → OAuth
     Policies**, set the **Run As** user (an integration user with the permissions tests need).
4. Save, then **Settings → OAuth Settings → Consumer Key and Secret** to copy the
   *Consumer key* (the connection's *Client ID*) and, if needed, the secret.
5. **Policies → OAuth Policies:** for JWT, set *Permitted users* to **Admin approved users are
   pre-authorized** and add the user's profile or permission set under **App Policies**.
   Changes can take up to 10 minutes to apply.

### Making a JWT certificate

```sh
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout server.key -out server.crt -subj "/CN=SaralAutomation"
```

Upload `server.crt` to the app. Keep `server.key` private: either point the connection's
*Private key file* at it (outside source control) or paste it into the *Private key* field to store it
in the keychain.

## Connection fields per type

| Type | Fields in YAML | Secrets in keychain |
|---|---|---|
| `sfCli` | `alias` | — |
| `oauthWeb` | `loginUrl`, `clientId`, `callbackPort` | `refreshToken` (after **Authorize…**), optional `clientSecret` |
| `oauthJwt` | `loginUrl`, `clientId`, `username`, `certPath` | optional `privateKey` |
| `oauthClientCredentials` | `loginUrl` (**My Domain URL** required), `clientId` | `clientSecret` |

`loginUrl` is `https://login.salesforce.com` for production/Developer Edition,
`https://test.salesforce.com` for sandboxes, or the org's My Domain URL.

## Run as user

A Run as user connection signs in as another org user through an admin connection, so tests can
run as a role user without storing that user's credentials:

```yaml
name: AsSalesRep
auth: runAs
runAs:
  via: AdminDev # an admin connection in connections/
  user: sales.rep@acme.dev # username or user ID (005…)
```

The Engine and the Saral Recorder open a browser with the admin's session, then use Salesforce's
log-in-as-user, and check that the page belongs to that user before any step runs. API steps on
this connection use the user's own browser session; metadata is read through the admin
connection. The org needs **Setup → Login Access Policies → Administrators Can Log in as Any User**
(or the user granting access), and the admin needs the "Manage Users" permission. An environment
can switch the user with `overrides: { AsSalesRep: { runAs: { user: … } } }`.

## Environment overrides

An environment can replace a connection's settings for runs in that environment, so one test runs as
a different user in `dev` and `uat` with no change to the test or the connection file. Edit them in
Studio (**Connections → Per environment**) or in `environments/<env>.yaml`:

```yaml
name: uat
connections:
  AdminDev: AdminDev
overrides:
  AdminDev: # connection name
    username: qa.admin@uat.example # oauthJwt
    loginUrl: https://test.salesforce.com
```

Allowed keys are the connection file's own (`username`, `alias`, `loginUrl`, `clientId`, `certPath`,
`callbackPort`, `apiVersion`, `secretRef`). A key that does not fit the connection's auth type is
rejected when saved in Studio and when a run resolves the connection. Secrets are never allowed.

## Secrets in CI (env vars)

The keychain is the default store. Where there is no keychain (CI), set each secret as an env var
named `SARAL_SECRET_<REF>_<KEY>`: `<REF>` is the connection's `secretRef` (default: its name)
upper-cased, with any other character turned into `_`; `<KEY>` is the secret key in upper snake case.

| Connection | Secret | Env var |
| --- | --- | --- |
| `AdminDev` (`oauthClientCredentials`) | `clientSecret` | `SARAL_SECRET_ADMINDEV_CLIENT_SECRET` |
| `uat-admin` (`oauthWeb`) | `refreshToken` | `SARAL_SECRET_UAT_ADMIN_REFRESH_TOKEN` |
| `Jwt` (`oauthJwt`) | `privateKey` | `SARAL_SECRET_JWT_PRIVATE_KEY` |

When both are set, the env var wins. Values read from either place are masked as `***` in run
logs, step results and `result.json`. Studio reads and writes the keychain only. A CLI flag that
overrides both comes with `saral run` (M11).

## Running the e2e check

```sh
# Option A: CLI alias
SARAL_SF_CLI_ALIAS=saral-dev pnpm e2e
# Option B: JWT
SARAL_SF_CLIENT_ID=<consumer key> SARAL_SF_USERNAME=<user> SARAL_SF_JWT_KEY_FILE=./server.key \
  SARAL_SF_LOGIN_URL=https://login.salesforce.com pnpm e2e
```

The test skips with a message when neither set of variables is present. `pnpm e2e:install` downloads
Chromium once.
