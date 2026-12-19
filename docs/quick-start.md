# Quick start

From a new project to a recorded, passing test in about ten minutes. Studio shows this page
under **Help → Quick start**. There is a video too: [quick-start.mp4](quick-start/quick-start.mp4),
and a 30-second clip on adding a step: [how-to-add-a-step.mp4](quick-start/how-to-add-a-step.mp4).
Both are rendered locally and not kept in Git (see `scripts/video/`).

## 1. Install and start Studio

Install SaralAutomation Studio and start it. The first time, the **Setup guide** opens. It takes
you through the next four sections one step at a time. Every step has *Skip setup*, and
**Help → Setup guide…** opens the guide again later.

![The Setup guide's first step](screenshots/m12a-4/setup-guide-welcome.png)

## 2. Create a project

A project is a folder that holds your tests, connections and settings as plain YAML files, so you
can keep it in Git. Type a name and choose **Create project…**, then pick the folder. If you
already have a project, use *Open a project folder…* or pick one of the *Recent projects*.

![Project step](screenshots/m12a-4/setup-guide-project.png)

## 3. Connect to Salesforce

Studio signs in to your org to read its fields and to run tests. Choose one of these:

- **Browser login** (recommended): sign in to Salesforce in your browser, the same way you
  always do. Studio does this through the Salesforce CLI (`sf org login web`), and the CLI keeps
  the sign-in. No password is stored in the project. Pick *Production or Developer Edition*,
  *Sandbox* or your *My Domain URL*, and type a short alias such as `my-dev-org`.
- **Salesforce CLI alias**: if you already use the Salesforce CLI and are logged in to the
  org, pick its alias from the list.
- **Use my own connected app**: OAuth with your company's own External Client App. Enter its
  client id and callback port, then sign in. How to create the app:
  [connections-setup.md](connections-setup.md).

Both CLI options need the Salesforce CLI. If it is missing, the guide says so: install it with
`npm install -g @salesforce/cli` (or Salesforce's installer) and choose *Check again*.

![Connect to Salesforce with Browser login](screenshots/m12a-4/setup-guide-connect.png)

**Test connection** then signs in and shows the org's name and id, your user name and the API
version. If it fails, the message says why in one line. Fix the connection (*Back*) and choose
*Try again*.

![Test connection](screenshots/m12a-4/setup-guide-test-connection.png)

## 4. Sync Metadata

**Sync Metadata** copies the org's objects, fields, page layouts and apps into the *Metadata
Cache* on your computer. Studio uses it to name fields in steps (by API name, never by a CSS
selector) and to find them on the page when the test runs. The guide reads the object list,
then the fields of Lead, Account, Contact, Opportunity and Case, then the apps. The progress bar
shows how far it has got.

![Sync Metadata progress](screenshots/m12a-4/setup-guide-sync.png)

Later, use **Metadata Explorer → Sync Metadata…** after admins change the org.

## 5. Record your first test

The guide's last step, **Record your first test**, opens the New Test dialog already filled in:
name *My first test*, folder *lead*, your connection, the *Sales* app and the start page
*New record · Lead*. Choose **Create**.

![The New Test dialog, filled in](screenshots/m12a-4/new-test-first.png)

The browser opens on the left, already signed in and on the New Lead form. The **Saral
Recorder** opens on the right. The test already has its first three steps: UI Connect, go to the
Sales app, and go to New Lead.

## How adding steps works

### Right-click a field: Set value… and Assert value…

In the browser, right-click a field. The menu offers **Set value…**, **Assert value…** and
**Click**. Set value… and Assert value… open a small **Quick add** popover next to the field:

- *Set value…*: type the value, or pick it for a picklist, checkbox or date.
- *Assert value…*: check the field's value. The popover is filled in with the value the field
  shows now; change it if you expect something else.

![Quick add popover in the browser](screenshots/m12a-2/browser-quick-add.png)

For a button, a tab or a link, the menu leads with *Click*. Choosing Click on an app tab (such
as *Leads*) records a *Go to* step for that object.

### Any element, no locators to write

Right-click works on every part of a Salesforce page, not only form fields, and you never write
a locator or fill in a page-object form:

- **The record header and highlights panel**: *Assert value…* on the record's title or a field
  under it (Company, Email…) checks it by its field, from the org's compact layout.
- **The path, record actions, tabs and related lists** are found by their names (*New Case*,
  *Related*, *Campaign History*).
- **Salesforce messages**: *Assert value…* on a toast or on the "We hit a snag" error dialog
  adds a **Check Salesforce message** step. When the error comes right after a Save you
  recorded, that Save is marked *Expect save error*, so the test expects Salesforce to refuse it.
  *Click* on *Close error dialog* closes it.
- **Buttons and inputs of dialogs, cards and sections** are found by their label inside that
  dialog, card or section (*New* in the *Contacts* card).
- **Anything else** (a custom component, for example) gets a **Smart locator**: what a user would
  call the element (its role and name, its label, its text) plus two fallbacks, named after
  where it is (`Saral Tasks card · Add task`). If the first one stops matching, a run uses a
  fallback and the Run view offers **Update locator**. To reuse the element in other tests,
  open *Save to page object* in the step card.

When the value you set or check is the value of a variable (a test parameter, a value an
earlier step stored), the popover offers `{LeadName}` instead of the text; *Use the text
instead* keeps the text.

### Save step or Save & Run

- **Save & Run** (Enter) adds the step and runs it on the page at once. The field changes as the
  test will change it, and the step gets a ✓ or ✗. While it runs you see the time it has taken
  and a **Stop** button; *Status history* (in the *More* menu) lists how long each step waited
  and acted.
- **Save step** only adds it. Use it when the page is already in the right state or the step
  must not run yet.

A badge on the page names what was captured (`Last Name · Set`), and numbered markers show which
fields already have steps.

### Open in Recorder: every option

**Open in Recorder** in the right-click menu (or *More options* in the popover) opens the step
in the **step card** in the Saral Recorder: the field, the action, the value. Location, Element,
Action options, Timing and Behaviour are under *Advanced*. Save from the card with the same
*Save & Run* and *Save step* buttons.

![Step card for Set value](screenshots/m12a-2/recorder-set-480-125.png)

![Step card for Assert value](screenshots/m12a-2/recorder-assert-480-125.png)

### Where new steps go

- After the **selected** step in the Recorder's step tree, or after the step you recorded last.
- If the selected step is a page section (UI Page Context) for the same page, at its end.
- If you record on a different page than the selected step's, Studio starts a **new page
  section** for that page after the current one.
- With nothing selected, at the end of the last page section, or in a new page section at the
  end of the test.

So select a step first to record in the middle of a test.

### The Step Library

For steps you can't click on the page, such as waits, If, data loops, Salesforce API calls and
asserts on variables, choose **Add step** (or *Add step after*) in the step tree, or press **Insert**. Search the
**Step Library** and pick a step type. It goes after the selected step.

### Move, disable, delete

Drag steps in the tree, or use Alt+↑ / Alt+↓. Ctrl+/ disables a step, Delete deletes it, and
Ctrl+Z undoes. **Save** (Ctrl+S) writes the test file. *Help → Keyboard shortcuts* lists all
keys.

## Run the test

- **Run test** in the Saral Recorder runs the whole test in the Recorder's browser. With
  *Fresh browser* on (More menu ⋯), it opens a new browser instead.
- **Run from here** (More menu ⋯, or the step tree) runs the selected step and every step after
  it, in the Recorder's browser as you left it. Earlier steps are skipped. If the browser is on a
  different page than the step needs, the Recorder says so and offers *Run whole test instead*.
- In Studio, **Run** runs the test open in the editor. The Run view shows each step's result
  and screenshots and opens the HTML report.
- When a run fails, the Recorder and the Run view name the step that failed, its error and its
  screenshot (*Show step* selects it). If the run stopped outside a step (the browser closed, a
  time-out, a problem loading the test), they say that in plain words.

## Come back later: Continue recording

Close the browser when you are done. To add more steps another day, select the test in Studio
and choose **Continue recording** in the toolbar (or right-click the test in the explorer).
Studio opens the browser on the test's start page, and new steps go after the selected step.

## When something is empty

Studio always shows the next step to take:

- *No connection yet*: **Connect to Salesforce**.
- *No tests yet*: **Record your first test**.
- *No metadata yet* (Metadata Explorer): **Sync Metadata**.
- *No runs yet* (Run view): **Run this test** or **New Test**.

![No connection yet](screenshots/m12a-4/empty-no-connection.png)

## Help menu

The **?** button in the toolbar, and the Help menu of the window, have:

- **Quick start**: this page.
- **Setup guide…**: the guide again, for example to add another connection.
- **Keyboard shortcuts**: every key of the step tree, dialogs and the Saral Recorder.
- **What's new**: the latest changes.
- **Report a problem…**: the Studio version, your system and the last messages Studio showed,
  with paths and user names masked. *Copy details*, or *Open GitHub issue* to report it.

![Help menu](screenshots/m12a-4/help-menu.png)
