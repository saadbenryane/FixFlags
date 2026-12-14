## What it adds

You can connect your GitHub account. FixFlags stores the authorization encrypted. Connecting does not read your code or open pull requests. Website checks and fix instructions work without it.

## Before you connect

Sign in to FixFlags. GitHub requests the **repo** permission, which grants access to public and private repositories. Review that permission on GitHub before authorizing.

## Connect

Open your Site’s **Settings**, choose **Manage GitHub connection**, then **Connect GitHub**. You can also open [GitHub connection settings](/settings/integrations) directly.

## Confirm the connection

After authorization, settings shows the connected GitHub username. Saved authorization is separate from a passing website check.

## Coverage and limitations

FixFlags does not inspect code or open pull requests in the website beta. Connecting does not verify a fix. Fix instructions and rechecks also work without a GitHub connection.

## Permissions and data

The authorization belongs to your FixFlags account. It is separate from GitHub sign-in, which you manage in [account settings](/settings).

## Reconnect or disconnect

Reconnect to replace an expired or revoked authorization. Disconnect removes the saved grant and any existing code checks and fixes in its history. FixFlags requests external revocation and reports whether GitHub confirmed it. If revocation is unconfirmed, remove the FixFlags authorization in [GitHub settings](https://github.com/settings/applications).

## Troubleshooting

An expired authorization request needs a new connection. If setup is unavailable, settings explains that provider configuration is missing. No existing authorization is replaced when a connection fails.

## Optional production releases

If **Connect a repository** appears under your website’s **Integrations**, the website owner can connect a separate GitHub App. You need active monitoring and administrator access to the repository. Install the app on selected repositories, then enter the repository name and authorize the connection in FixFlags. The account authorization above stays separate.

Pushes provide context and use no checks. A successful deployment to the connected production address can use one of the five monthly deployment and integration checks on Pro. Use a single trigger for that release. If your host does not report successful production deployments to GitHub, use the [deployment hook](/docs/site-care#check-after-a-production-deployment) instead.

**Timeline** shows reported releases. A website can return its full commit SHA in the optional `X-FixFlags-Revision` response header. A match identifies a revision reported by a checked page. It cannot establish that a release caused a failure.

In **Timeline**, select **Compare the last two releases** after both checks finish. FixFlags looks for links added to a missing path in the latest check. It needs distinct revisions, a completed earlier check before the next deployment and no conflicting page revisions. If a new release arrived, refresh the list first.

Comparison reads the repository diff, including private changes, and links to up to five matching files at the reported revision. Review the destination and redirects even when no files match. A link built dynamically in code can escape this check. The folder filter only limits the results shown. FixFlags does not save the source code or send it to an AI model.

**Disconnect releases** deletes this website’s release history and stops new release checks. Existing website check results and regular monitoring remain. To remove GitHub access for all connected websites, uninstall the app in GitHub.

## Get help

Read [Help](/help) or [Open Websites](/dashboard). Other integrations remain [coming soon](/docs/integrations).
