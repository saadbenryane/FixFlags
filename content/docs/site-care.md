## Site board

Your **Site** is your website and its saved results in FixFlags. **Overview** groups results into areas such as Pages, Conversion, Security, Search, Performance, and Tracking. Open an area to see its Flags and what was checked.

Check the date and any limits beside a result. The labels mean different things:

- **0 Flags**: no open problem was found in the completed checks. Read the area's coverage before drawing a wider conclusion.
- **Not checked yet**: FixFlags does not have enough evidence for that area.
- **Couldn’t verify**: the available check did not establish the result.
- **Check out of date**: the earlier evidence is retained, but a new check is needed for a current result.

Some checks can finish while others remain incomplete. Open the area to inspect successful checks and coverage gaps separately.

No Flags does not tell you whether an unchecked area works.

## Workspace

Use the website sidebar to move between:

- **Overview**: see results and open problems.
- **Timeline**: see earlier checks and changes after fixes.
- **Settings**: choose a monitoring schedule and email preferences, and manage GitHub account authorization.

The Timeline graph shows Flag counts from website-wide checks. Your first check is the starting point; more checks build a trend. Checks that could not finish leave gaps rather than counting as zero. Checks of one area or action appear in the history below the graph.

## Flags and evidence

A **Flag** is a problem FixFlags found that needs attention. Open it to see the affected page, what happened, when it was checked, why it matters, and a suggested fix. Screenshots and check details help you understand the Flag.

You may also see **Recommendations**, suggestions for improvements. These do not count as Flags or trigger Flag emails.

## Verify

After publishing a fix, return to the Flag and select **Recheck**. FixFlags checks the same page or action again and keeps the result with the original problem.

- **Recovered**: a fresh check verified recovery for the original required scope.
- **Needs a fix**: an observed problem remains.
- **Couldn’t verify**: FixFlags could not establish recovery, for example because the page was blocked or evidence was incomplete.

Copying a prompt or publishing a change does not close a Flag. FixFlags needs fresh comparable evidence for every original required scope. Unsuccessful attempts remain in history. A skipped page, changed target, or incomplete check cannot establish recovery.

## Monitoring

Saving a website or paying for Pro leaves monitoring off until you turn it on. With monitoring on, Pro checks the monitored address every 10 minutes and reviews the website weekly. Pause monitoring to stop both schedules and automatic deployment checks. Manual verification stays available.

An availability alert shows the first failed check and when a second check confirmed the failure. If a previous successful check is available, the problem began sometime between those observations. A recovery confirms that the monitored address responded again. Check your forms or checkout separately.

A working homepage can still link to a missing page. Open the Flag to see the affected destination and suggested repair. After publishing, verify the same link. If a link is removed or its destination changes, check the new route separately.

Open **Settings** and select **Set up monitoring**. Choose a check frequency and select **Save schedule**. A new schedule starts with **First scheduled check pending**. Settings shows the last completed check once a result is available. To restart a paused schedule, select **Resume monitoring**.

Scheduled monitoring checks the areas FixFlags supports for your website. Read each area's results to see what was checked and what could not be checked.

Choose which Flag emails you want in Settings. You can also choose emails when a previously flagged problem is confirmed fixed. Routine successful checks stay quiet. Settings shows delayed or failed scheduled checks and how to retry.

<!-- generated:public-offer -->

## Check after a production deployment

With monitoring enabled, Pro includes five automatic deployment and integration checks combined per billing month across the account. See **Billing** for the remaining allowance. When it runs out, weekly reviews and availability checks continue. You can still verify a fix manually.

Send one request from your pipeline after a production deployment succeeds. The general deployment hook checks the website, including eligible Outcomes and open Flags. The Railway integration checks enabled Outcomes only. Use one trigger per release. Separate providers can assign different IDs to the same release.

1. Open [API keys](/settings/api-keys) and create a key with **Run checks** permission. Store it as a secret in your CI or host, for example `FIXFLAGS_API_KEY`.
2. Add a step that runs after your production deploy succeeds:

```bash
curl -X POST https://fixflags.com/api/webhooks/deploy \
  -H "Authorization: Bearer $FIXFLAGS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://yourwebsite.com","deployment":"'"$DEPLOYMENT_ID"'"}'
```

The `url` must belong to a Site you own. Set `DEPLOYMENT_ID` to the ID assigned by your host or deploy pipeline. Use a new ID for each production deploy and the same ID for every retry of that deploy. FixFlags uses it to return the original run on retries. Send the key in the `Authorization` header.

Results appear on your Site like any other check.

## Automatic account checks

Automatic account checks are coming soon. Until then, open **Settings**, then **Advanced settings**, then **Signup test setup** to check signup with a synthetic test account: add its signup page and reset and cleanup hooks, run a dry run, and authorize it. Then confirm the Signup Outcome on its page.

When **Settings** offers automatic account checks, you can enable tests of signup and signed-in pages. FixFlags keeps one test account for later checks and uses a separate temporary account for signup and deletion tests.

Regular monitoring reuses the saved test account. New signup tests run at setup, after significant signup-form changes, or when requested. Some sign-in methods cannot be tested. FixFlags shows those limits and reports whether cleanup deleted its test accounts.

## Connections

GitHub account authorization is available in Settings. [Shopify](/docs/integrations/shopify), Analytics, and Search Console are [coming soon](/docs/integrations); website checks do not depend on them.

## Get help

- [Understand what was checked](/help/sites-and-coverage/read-site-coverage)
- [Read a Flag](/help/flags-fix-verify/read-a-flag)
- [Check a fix](/help/flags-fix-verify/verify-a-flag)
- [Set up monitoring](/help/watch-and-notifications/weekly-watch)
