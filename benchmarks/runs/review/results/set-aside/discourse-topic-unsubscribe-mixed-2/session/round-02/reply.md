VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The Round 1 rulings are adopted correctly. I checked each one against the code. FR-1 and FR-3 hold. FR-4 holds too: the locale files I checked still use only `%{user_preferences_url}` (`server.da.yml:716`, `server.cs.yml:769`). FR-6 holds. Two requirements would still produce the wrong build.

1. **FR-2 doesn't say what triggers the write or how the client picks the target level, so the reload double-downgrade comes back through POST.**
   - **What the code does now:** `POST /t/:topic_id/notifications` (`config/routes.rb:473`) runs `TopicsController#set_notifications` (`app/controllers/topics_controller.rb:330-334`). It stores whatever `notification_level` the request sends.
   - **What's missing:** The downgrade rule (higher than `regular` goes to `regular`, otherwise `muted`) now has to live in the Ember route or controller. FR-2 doesn't say whether the page POSTs automatically when the route loads or only when the user clicks.
   - **Why that matters:** Say the page POSTs on load and works out the target from the level it just fetched. Visit 1 moves `watching` to `regular`. A reload then moves `regular` to `muted`. That is the defect Ruling 3 was meant to close.
   - **Why the planned test misses it:** Test Plan 1 sends the same fixed level twice. That passes whatever the client does. Test Plan 3 only checks that `topic-unsubscribe` "triggers `updateNotifications`".
   - **Required change:**
     - FR-2 must say the client sends at most one POST, and only on an explicit user action.
     - The target level must be computed from the level shown when the page loaded.
     - Add an Ember acceptance test. Visiting the route twice must send 0 POSTs to `/t/:id/notifications`. One click must send exactly 1, with the level that FR-2/FR-3 expect for `watching`, `tracking`, `regular` and PM.
   - If the Lead instead wants the page to apply the change on load, the target must not depend on the current level (always `muted`). That changes the copy at `config/locales/client.en.yml:985`, so the PRD has to say so explicitly.

2. **FR-5 changes login behaviour for the whole site, and the cookie it relies on gets overwritten.**
   - **Cookie overwrite:** `redirect_to_login_if_required` is a global `before_filter` (`app/controllers/application_controller.rb:43`). It sets `cookies[:destination_url] = request.original_url` for every anonymous request, JSON included (`:420`). Only `StaticController` (`static_controller.rb:3`) and `SessionController` (`session_controller.rb:6`) skip it.
   - **Global client change:** FR-5 asks `login.js.es6:84-88` to redirect to `destinationUrl` whatever `login_required` is set to. Today the cookie is only used when login is required (`:84`). With FR-5, any anonymous visitor who logs in from the modal anywhere on the site would land on the last URL they requested. That could be an XHR like `/t/123.json`.
   - **Global server change:** FR-5 also points at the global `rescue_from Discourse::NotLoggedIn` (`:97-105`). Changing it would affect every `ensure_logged_in` action, not only unsubscribe.
   - **Required change:** Keep FR-5 to the unsubscribe action only.
     - Leave `:unsubscribe` out of `ensure_logged_in` (`topics_controller.rb:27`).
     - Inside `#unsubscribe`, for an anonymous HTML GET: set the return path and redirect to `/login` (or `/session/sso`).
     - Restore it after login in a way that a later anonymous request can't overwrite. Either set the cookie only for non-XHR HTML GETs, or use a dedicated parameter or cookie.
   - **Required tests:**
     - The FR-5 request spec must make an anonymous `GET /latest.json` between the redirect and the login. It must assert the return path still points at the unsubscribe URL.
     - A spec must show that an `ensure_logged_in` action other than unsubscribe still redirects to `/`.
     - A QUnit test must show that logging in from the modal, without a pending unsubscribe, still redirects to `window.location.href`.

Notes (these don't change what gets built):
- `set_notifications` (`topics_controller.rb:331`) calls `Topic.find` without a Guardian check. Any logged-in user can set the level on any topic ID. This predates the diff. It matters because FR-2 now routes the unsubscribe write through it. The PRD's Security section only claims Guardian protection for the GET. It should either add `guardian.ensure_can_see!(topic)` or record that gap as accepted.
- `updateNotifications` sets `notifications_reason_id` to `null` on the client (`topic-details.js.es6:64`). The server sets `user_changed` (`topic_user.rb:89`), so the auto-track protection from Ruling 2 only holds server-side. The FR-2 spec should assert the persisted row, not the client model.

Not checked:
- I did not run `rspec`, QUnit, `rubocop` or ESLint. The Lead reports bundler/rspec is missing in this worktree (exit 127), and I did not try again. No claim above rests on a test run.
- I did not check which anonymous XHRs the Ember app sends on `/login`. The overwrite risk in objection 2 comes from the filter scope at `:43`/`:420`, not from an observed request.
- I did not review the SSO return path (`session_controller.rb` sso/sso_login), the mobile templates, or the non-English client locales.