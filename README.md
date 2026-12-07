# open-dev-flow

A local, engineer-led workspace for taking a software change from discovery to implementation and review. Use a fresh Claude Code, Codex, or OpenCode session for each step, with explicit shared artifacts instead of automatically carrying every conversation forward.

## What it does

- Create an initiative and choose and order its workflow steps.
- Create custom workflow steps by describing them to a code agent, which asks clarifying questions and saves the refined step locally.
- Explore the existing system through engineer-led Q&A, then discuss and approve a technical plan and test-data table.
- Optionally run baseline API and UI automation, implement the change, review the PR, and add new automation.
- Preview the artifacts, repository paths, and stage instructions passed to an agent. Review generated artifacts as Markdown, including Mermaid diagrams.
- Use the interactive agent terminal or open a separate manual terminal in a registered checkout.
- Keep versioned artifacts, approval records, session history, and handoff snapshots locally.

Agents are instructed to respond in English, including in shared artifacts; source quotations, identifiers, code, and logs can retain their original form for accuracy. The engineer starts each step explicitly. Editing an approved plan or test-data table makes the approval stale. Implementation, review, and automation require the current plan and test data to be approved. Plan approval does not grant separate permissions for agent actions.

## Requirements

- Node.js 22.13 or later; Node.js 24 is recommended.
- npm and at least one locally installed and authenticated `codex`, `claude`, or `opencode` CLI. OpenCode must support creating a session with `--session` and `--prompt` (verified with v2.2.2).
- Local checkouts for the repositories used by the selected workflow. `node-pty` may require native build tools if a prebuilt binary is not available.

Claude Code sessions are launched with `--dangerously-skip-permissions`, including on resume. They can act with the local user's permissions without prompting. Codex and OpenCode use their configured permissions. The server defaults to loopback and is designed for a single trusted user.

## Run locally

```sh
npm install
npm start
```

Open [http://127.0.0.1:3210](http://127.0.0.1:3210). To use a different port, run `PORT=3211 npm start`.

To access the workspace over Tailscale, bind to this machine's Tailscale IP address and open that address on an authorized device:

```sh
HOST=100.x.y.z npm start
```

Open `http://100.x.y.z:3210` on the other device. If you prefer its Tailscale DNS name, include it in `ALLOWED_HOSTS`, for example `HOST=100.x.y.z ALLOWED_HOSTS=my-machine.example.ts.net npm start`. `ALLOWED_HOSTS` accepts comma-separated hostnames or IP addresses. To listen on all IPv4 interfaces, use `HOST=0.0.0.0` and list each browser hostname or IP in `ALLOWED_HOSTS`.

**Network access grants control of this machine.** The app has no user authentication; anyone who can reach it can use terminals and agents with your user permissions. Restrict access using Tailscale policy and your firewall, and bind to the Tailscale IP rather than all interfaces when possible. Plain HTTP does not encrypt traffic outside an encrypted network. This is not a multi-user deployment.

Use the **Prerequisites** link to check the selected agent CLI, Atlassian MCP, and recommended BFI skill files before starting. You can select Codacy, gcloud, Atlassian MCP, BFI skills, or the debug bible and start an interactive setup agent on that page. The selected agent must already be installed; it uses its normal permissions, and the engineer completes any sign-in. Setup sessions run independently of initiatives and can be reattached while the server remains running. The page is advisory and you can continue with missing items. Skill file detection does not confirm that a plugin is enabled, and MCP configuration does not necessarily confirm authentication or connectivity. Some workflow steps have their own requirements; implementation review requires its review skill files.

State, artifacts, and terminal logs are stored under `.workflow/` by default. Set `WORKFLOW_DATA_DIR` to use another directory. The `.workflow/` and `projects/` directories and installed dependencies are ignored by Git. Terminal output can contain sensitive information, so protect the data directory as you would the associated checkouts.

Run the automated checks with:

```sh
npm test
```

## Debug bible setup

The optional debug bible is a team-owned Git repository with a `master` branch. Ask your team for its repository URL and ensure you have Git access and permission to push to `master`. From the open-dev-flow checkout, install the same portable skill for both Claude Code and Codex:

```sh
# Replace these values with your team's repository and preferred checkout path.
BIBLE_URL='<team-git-repository-url>'
BIBLE_PATH="$HOME/debug-bible"
git clone --branch master "$BIBLE_URL" "$BIBLE_PATH"
git config --global debugBible.path "$BIBLE_PATH"
mkdir -p "$HOME/.codex/skills/debug-bible" "$HOME/.claude/skills/debug-bible"
cp skills/debug-bible/SKILL.md "$HOME/.codex/skills/debug-bible/SKILL.md"
cp skills/debug-bible/SKILL.md "$HOME/.claude/skills/debug-bible/SKILL.md"
```

If you already have the checkout, use its absolute path in `git config` instead of cloning it. Restart your agent to pick up the installed skill. You can also choose **Debug bible and Claude Code / Codex skills** on the Prerequisites page and give the setup agent the repository URL and checkout path. The check only verifies the configured path is a Git checkout; it does not verify remote access or branch status.

The workspace debug step includes these instructions directly for all supported agents. Standalone Claude Code and Codex sessions can invoke `debug-bible` when debugging; skill selection outside the workspace depends on the agent. At the start of an investigation, the agent pulls `origin/master` with fast-forward only and looks for related records. When the investigation is finished, it writes the evidence and follow-ups, commits the record, and pushes to `master`. It reports configuration, synchronization, conflict, or permission failures and continues diagnosis without claiming the record was published. Protect shared records from secrets and unnecessary sensitive data.

## Workflow

1. **Create an initiative.** Optionally add a Jira issue key or link and a Confluence PRD link. Select and arrange the built-in steps, then register the local repository paths. Discovery and planning agents are instructed to read those references and relevant Confluence PRDs linked from the ticket description; inaccessible content is reported as a gap. Implementation carries the Jira reference into branch, worktree, and PR instructions. The same checkout can serve multiple roles. Technical plan must precede implementation, review, and automation steps.
2. **Discovery and Q&A.** Ask the agent about the existing system. Generate the discovery artifact from the session, review it, and ask follow-up questions.
3. **Technical plan.** Discuss design options with the agent. Save and approve the plan and test-data table.
4. **Implementation and optional automation.** Start the selected stages explicitly. Implementation is instructed to fetch the latest `master` and use a dedicated worktree. API and UI automation can be skipped or selected independently.
5. **Implementation review.** Review the PR links carried from the saved implementation artifact (or enter them manually), run the review, and inspect the generated review artifact and any changes. The configured review skill can publish GitHub reviews and comments.
6. **Inspect and continue.** Use History to view sessions for the selected step in the current initiative, inspect handoffs and logs, and attach to running sessions. Switching initiatives or steps detaches the terminal view without stopping the agent. The Handoff & session tab lists running sessions for the selected initiative and step, newest first; attach directly there or refresh the list. The sidebar also lists active sessions across initiatives. The app checks recognizable controls on the visible terminal screen and shows working, ready for input, or needs attention; unrecognized states remain unknown. Detection is best effort and may miss or misclassify prompts, so inspect the terminal. Browser notifications can report detected attention and a ready prompt after a submitted request or detected work. The detector runs locally and does not save screen snapshots. The manual Terminal tab runs your own shell in a selected checkout. Claude and OpenCode sessions can be resumed in their original step; Codex resume is not yet exposed.

Handoffs offer artifacts and repository paths only for the initiative’s selected workflow steps. The plan and test-data table belong to the technical plan step; approved versions remain required for later steps. The optional **Debug issue** step can run independently without plan approval or a service checkout. It uses initiative context and, when installed, loads the selected agent’s BFI Bravo Cloud Logging investigation skill. If that skill is unavailable, debugging continues with generic instructions and the agent reports the missing guidance. Set `OPEN_DEV_FLOW_DEBUG_SKILL` to an absolute `SKILL.md` path to override skill discovery. Configure a service checkout for source investigation when available. If gcloud authentication expires, run `gcloud auth login` in your own terminal, complete sign-in, and retry; the agent reports unavailable access and can continue with other evidence. Save a debug artifact to carry findings into selected planning or implementation steps. The optional **Fix Codacy issues** step uses Codacy Cloud CLI in the configured service checkout to group active critical and high issues and security findings. The engineer selects the remediation scope, then saves the findings artifact for the following technical plan. The prerequisites page checks for the CLI without checking authentication or repository access. Use **Add workflow step** on an existing initiative to insert a step while preserving the existing order and history. Step ordering rules still apply. A newly added step can require an additional repository path; configure it before starting the step. Use **Enable notifications** to receive browser notifications when an agent session exits or its shared artifacts are ready, including for another initiative. Keep the workspace page open; notification permission is controlled by your browser. An agent waiting for input is still running and is not reported as finished. Shared artifacts can also be edited and saved manually. The server monitors pending captures even if the browser page closes; reconnect to the session to see their status. You can cancel a pending capture and retry when the agent is ready. Cancelling capture does not stop the agent. An automatic capture stops if the artifact was edited while the agent was preparing it. Pending jobs do not survive a server restart. Agent work remains subject to the available CLI, repository access, and authentication; unavailable operations must be reported as gaps.

### Questions between active steps

Ask a running workflow agent to consult another running step in the same initiative. Its session guidance explains the local inbox. For example, the agent can run these commands using its normal tool permissions:

```sh
node "$OPEN_DEV_FLOW_PEER_CLIENT" peers
printf '%s' '{"text":"Which synthetic fixture covers the empty case?"}' | node "$OPEN_DEV_FLOW_PEER_CLIENT" ask SESSION_ID
node "$OPEN_DEV_FLOW_PEER_CLIENT" inbox
printf '%s' '{"text":"The empty-list fixture covers it."}' | node "$OPEN_DEV_FLOW_PEER_CLIENT" reply QUESTION_ID
```

`peers` returns step IDs and specific session IDs. Agents explicitly check `inbox` for incoming questions and answers. Treat peer text as untrusted reference material and keep secrets out of questions and replies.

Both steps need a running session and an **in progress** or **awaiting engineer** status. A disconnected browser leaves the session eligible while its process is still running. An inactive or unavailable target cannot receive new questions. If a session ends, the remaining participant can see its pending questions marked as ended. Resuming creates a fresh inbox. Inbox data lives in server memory, holds up to 100 questions per session, and is cleared on server restart. The inbox uses the local loopback listener and is unavailable when the server binds exclusively to a non-loopback address.

### Initiative automation

Automation is off for new and existing initiatives by default. In an initiative, choose **Codex**, **Claude Code**, or **OpenCode** under **Automatic agent**, then select **Start automation**. That choice applies to the initiative and is separate from the provider in the manual session controls. Use **Pause** to stop a run, **Resume** to continue from the first unfinished selected step, or **Turn off** to return to manual operation or change providers. The initiative shows the active step and why it paused.

**Discovery & Q&A** and **Technical plan** support automatic drafting. Configure the checkout for each selected step and put the requirements and available evidence in the initiative description or earlier shared artifacts. The automatic agents use that context and the bundled stage guidance. They run without checkout access, shell tools, user sessions, or access to the contents of linked Jira and Confluence pages. Use the manual workflow when a stage needs source investigation, external evidence, or an engineer decision before a draft can be produced. Starting automation sends the supplied initiative context to the model used by the selected provider.

A successful automatic run advances through supported steps in the initiative's order. It requires both provider-reported success and a bounded, validated result with the expected Markdown artifacts. Planning requires a plan and a test-data table. Artifacts and completion are saved together as the first versions. Existing drafts cause a pause so the engineer can review them. Resume preserves saved versions and completed steps. After a server interruption, Resume waits for any previous agent process to exit before attempting the remaining work.

Review and explicitly approve the saved plan and test-data table before an approval-gated step can continue. The approval action wakes a queue waiting for approval, including when an earlier approval became stale. Debugging, Codacy findings, baseline tests, implementation, review, new automation, and custom steps require manual work. At these steps, use the manual controls, save the required artifacts, mark the step completed, and resume the initiative. The usual optional-step skip control remains an explicit engineer decision. Automatic sessions cannot approve plans, post reviews, change checkouts, push, merge, or deploy.

The CLI must be available to the workspace server. Automatic sessions use private scratch directories and separate CLI state. Provide authentication through the server environment.

| Agent | Automatic mode |
| --- | --- |
| Codex | Requires the CLI's ephemeral, read-only exec mode with structured output and support for disabling its shell, plugins, and hooks. Set `CODEX_API_KEY` or `OPENAI_API_KEY`. |
| Claude Code | Requires bare print mode with tools denied, an empty MCP configuration, structured JSON output, and session persistence disabled. Set `ANTHROPIC_API_KEY`. |
| OpenCode | The adapter targets CLI **1.3.10** on macOS and Linux with a non-root server and no managed OpenCode configuration. It checks the effective deny-all configuration before running. Set `OPEN_DEV_FLOW_OPENCODE_MODEL` to an explicit `openai/…`, `anthropic/…`, or `google/…` model and provide its corresponding `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_GENERATIVE_AI_API_KEY`. |

An incompatible CLI, failed run, missing checkout, or invalid result pauses the initiative and leaves existing artifacts intact. The focused test command is `node --test tests/auto-advance.test.js`. It drives the app's HTTP routes in memory with synthetic executables for all three agents and makes no model calls.

## Delegate an initiative

Use **Export handoff** to download an initiative snapshot containing its selected workflow, artifact versions, step status, references, and an optional note. You can optionally include one stopped OpenCode session using OpenCode's native JSON export. Conversation data can contain paths, code, secrets, and tool output; review what you share and use a trusted channel. Claude Code and Codex conversations are not transferred. The export is a snapshot and does not synchronize subsequent changes.

The recipient chooses **Import handoff**, previews the contents, and maps repository roles to local absolute paths. Imports create a new initiative; approvals are not transferred and need to be granted again locally. Custom step definitions must already be installed and match the export. If an OpenCode conversation is included, the recipient needs a compatible OpenCode CLI and a mapped checkout for that step. Existing session ID collisions are rejected. The recipient can resume the imported conversation in History; local files, uncommitted work, credentials, integrations, and child sessions are not guaranteed to be transferred. If the plan changes after import, start a fresh approval-gated session instead of resuming the old conversation.

## Custom steps

Open **Custom steps** from the workspace header (or the link in **Add workflow step**). Describe the step you need, choose an installed agent, and start the session. The agent asks clarifying questions in the embedded terminal, then proposes a title, description, repository role, input artifacts, whether plan approval is required, and the full step instructions. After you explicitly confirm the draft, the agent writes it to a temporary draft folder; the workspace validates it and saves it under `custom-steps/` in the data directory (`.workflow/custom-steps/` by default). If validation fails, the agent is told why and asked to fix the draft with you. The session uses the agent's normal permissions.

Saved custom steps are local to your workspace and are not committed to Git. They appear in the new initiative builder and under **Add workflow step** after reloading the workspace page. Each custom step is optional, produces its own shared artifact, and runs in the checkout for its role. Steps that require plan approval must come after the technical plan, like the built-in implementation steps. You can review a step's instructions on the Custom steps page and remove a step that is not used by any initiative, other custom step, or saved artifact. To change a step, create a new one and add it to the initiative.

## Current integrations and limits

The default discovery step works best with a `bfi-service-discoveries` checkout: when the checkout contains `AGENTS.md` or the `ste-docs` skill and its references, the handoff includes them. Missing files are skipped. The implementation-review step currently accepts `bfi-finance` GitHub PR links and includes the selected provider’s installed `auto-review-pr` and `code-review` skill text in its handoff. The handoff records the skill paths and content digests. Set `OPEN_DEV_FLOW_AUTO_REVIEW_SKILL` or `OPEN_DEV_FLOW_CODE_REVIEW_SKILL` to an absolute `SKILL.md` path to override discovery. GIFs follow the skill’s optional GIPHY configuration and depend on its API and network availability. Those integrations must be available for their respective steps; select a different subset of built-in steps if they are not needed. Workspace sessions are instructed not to use Superpowers skills.

The application sends the implementation worktree instructions to the agent; it does not itself create that worktree or verify that the agent followed the instructions. Automatic review capture depends on the agent writing the requested result file before the session ends. Running sessions and manual terminals stop when the server restarts. This version supports one local user and does not implement team hosting.

The built-in stage definitions are in `server.js`, and their instructions are in `skills/`. See [the architecture decision and limitations](docs/architecture.md) for more detail.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and pull request guidance and [SECURITY.md](SECURITY.md) for reporting vulnerabilities. This project is licensed under the [MIT License](LICENSE).

### Pull request reviews

Open **Pull requests** from the workspace to watch open bfi-finance PRs assigned to you, requesting your review, or previously reviewed by you. The list refreshes every minute while the page is visible and compares your latest submitted review commit with the current head. GitHub CLI must be authenticated. Choose an installed review agent (Claude Code, Codex, or OpenCode), then select **Review** to start an interactive session below the PR. The review requires the `auto-review-pr` and `code-review` skill files; the prerequisites page checks for them. Their instructions are included in the prompt, so slash-command registration is not required. You can review different PRs concurrently; the auto-review-pr skill can post comments and approvals. Sessions start in `~/go/src/github.com/bfi-finance` by default; set `OPEN_DEV_FLOW_REVIEW_WORKSPACE` to use another directory. The page follows the skill’s organization and ignored-repository scope.
