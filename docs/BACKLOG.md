# Backlog

Ideas and improvements not yet scheduled into a milestone.

## Engine

- **Reuse the logged-in browser session in `ui.connect`.** Today every run gets a fresh session
  (`sf org display`), launches Chromium and logs in through frontdoor.jsp: ~25 s on saral-dev (M5
  e2e). Save Playwright `storageState` per connection (under `.saral/`, git-ignored; treat it as
  a secret — it holds session cookies) and start new contexts from it. Detect an expired session
  (redirect to the login page, or a 401 from `/aura`) and fall back to frontdoor, then refresh the
  saved state. Target: `ui.connect` in ~2 s when the session is still valid.
