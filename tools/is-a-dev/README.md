# is-a.dev subdomain request generator

Helper for requesting `*.is-a.dev` subdomains under the two parent domains you
already own — **garv.is-a.dev** and **garv767.is-a.dev** (both registered to the
GitHub account `Garv767`) — for projects you host on **Vercel** or **Netlify**.

Given a project name it produces the two correctly-formatted JSON files that
`is-a-dev/register` expects, pre-fills the PR template, and (optionally) commits
them to a review branch in this fork. **You** then confirm the site is live and
open the pull request.

---

## ⚠️ Read this first — why this is a generator, not an auto-submitter

The upstream `is-a-dev/register` repository **does not accept automated or
AI-generated pull requests**, and it actively blocks them:

- **`AGENTS.md`** (in the upstream repo) instructs any bot/agent: do not open a
  PR, or push a branch intended for one, on the user's behalf. If forced, the PR
  title must contain the literal string `(dns-preflight)` and disclose that it is
  automated.
- **`.github/workflows/clanker-honeypot.yml`** auto-labels any PR whose title
  contains `(dns-preflight)` as `reason: ai generated pr` + `status: denied`.
  So the required disclosure guarantees rejection.
- The **PR checklist** is judged by humans: the website must be *reachable and
  completed* (no "Hello world" or templates), *software-development related*, and
  *non-commercial*, and the submitter is expected to understand the JSON.

A bot that opened a PR to upstream on every deploy would be rejected on sight and
could get your GitHub account flagged for spamming the service. So this tool
stops short of that line: it prepares a correct, ready-to-submit request and
leaves the actual submission — the human judgement the maintainers require — to
you.

---

## 1. Generate files locally

```bash
# Vercel project -> my-app.vercel.app
node tools/is-a-dev/generate-request.mjs --project my-app --host vercel

# Netlify project (site name is the "<name>.netlify.app" host)
node tools/is-a-dev/generate-request.mjs --project my-app --host netlify \
  --netlify-site stellar-unicorn-123abc
```

This writes, into `domains/`:

| File | Record |
| --- | --- |
| `my-app.garv.json` | `CNAME` → target (below) |
| `my-app.garv767.json` | `CNAME` → target (below) |

and prints the filled PR body (also saved to
`tools/is-a-dev/pr-body.my-app.md`, which is git-ignored).

### Options

| Flag | Meaning |
| --- | --- |
| `--project <label>` | **Required.** Subdomain label. Lowercase `a-z0-9-_`, no consecutive dashes, not reserved. |
| `--host vercel\|netlify` | **Required.** Deployment host. |
| `--netlify-site <name>` | Netlify site host. Defaults to `<project>.netlify.app`. |
| `--parents a,b` | Parent subdomains you own. Default `garv,garv767`. |
| `--owner <login>` | `owner.username`. Default `Garv767` (must match the parent's owner and the PR author). |
| `--email <email>` | `owner.email`. Default `garvrahut@gmail.com`. |
| `--cname <host>` | Override the CNAME target, e.g. the project-specific host Vercel shows during verification (`xxxx.vercel-dns-0NN.com`). |
| `--vercel-verify <spec>` | Vercel only. Writes `_vercel.*.json` TXT files. Single token for all parents, or per-parent pairs: `garv=abc,garv767=def` (Vercel gives a different token per domain). |
| `--preview <url>` | Website preview URL for the PR body. Defaults to the deployment URL. |
| `--purpose <text>` | Website-purpose line for the PR body. |
| `--dry-run` | Print, write nothing. |

### CNAME targets (verified against current provider docs)

- **Vercel** custom subdomain → `cname.vercel-dns.com`
- **Netlify** custom subdomain → `<your-site>.netlify.app`

### Vercel domain verification

When you add `my-app.garv.is-a.dev` as a custom domain in Vercel, Vercel may ask
you to add a TXT record to prove ownership. If so, copy the token it shows and
re-run with `--vercel-verify <token>`; the tool then also writes:

```
domains/_vercel.my-app.garv.json   -> TXT "vc-domain-verify=my-app.garv.is-a.dev,<token>"
domains/_vercel.my-app.garv767.json -> TXT "vc-domain-verify=my-app.garv767.is-a.dev,<token>"
```

Vercel gives a **different token per domain**, so pass them per-parent:
`--vercel-verify "garv=<token1>,garv767=<token2>"`.

If Vercel says the domain is *"linked to another Vercel account"*, it will show a
**project-specific CNAME** like `xxxx.vercel-dns-0NN.com` instead of the generic
`cname.vercel-dns.com`. Use that exact value via `--cname xxxx.vercel-dns-0NN.com`
— it routes to the right account/project; the generic target may not.

Include the `_vercel.*.json` files in the same PR. Netlify does not need a
verification record for a CNAME subdomain.

---

## 2. Prepare a branch via GitHub Actions (optional)

The **Prepare subdomain request** workflow
(`.github/workflows/prepare-subdomain-request.yml`) runs the generator and
commits the files to a `request/<project>` branch **in this fork**. It never
pushes to `main` and never opens a PR.

- **By hand:** Actions tab → *Prepare subdomain request* → *Run workflow*, fill
  in `project` and `host`.
- **From a deploy:** it also listens for a `repository_dispatch` event of type
  `deploy-subdomain-request` (see the relay below).

After it runs, open the run summary — it contains the PR body and the manual
next steps. Then open the PR from the `request/<project>` branch yourself.

The workflow uses the built-in `GITHUB_TOKEN` (with `contents: write`) only to
push the branch within this fork. **No PAT is needed for the workflow itself** —
a PAT is only needed by the relay that *triggers* it (next section).

---

## 3. Deploy-webhook glue (optional, documented)

> This wires "a new deploy happened" to "a review branch is prepared". It still
> stops at a prepared branch — you open the PR.

Vercel and Netlify outgoing deploy webhooks send a JSON POST to a URL of your
choice, but **cannot set the `Authorization` header** that GitHub's
`repository_dispatch` API requires. So you need a tiny relay that receives the
deploy webhook and calls `repository_dispatch` with a token.

### The token

Create a **fine-grained personal access token** scoped to `Garv767/register`
only, with **Repository permissions → Contents: Read and write** (this also
authorizes the `dispatches` endpoint). Store it as the relay's secret
`GH_DISPATCH_TOKEN`. Do **not** put it in this repo.

(The default `GITHUB_TOKEN` cannot be used here: it only exists inside workflow
runs, and a `repository_dispatch` it sent would not re-trigger workflows.)

### Minimal relay — Cloudflare Worker

```js
// Set GH_DISPATCH_TOKEN as a Worker secret. Set RELAY_SECRET too and configure
// the deploy webhook URL as https://<worker>/?key=<RELAY_SECRET> so only your
// provider can call it.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.searchParams.get("key") !== env.RELAY_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    const body = await req.json().catch(() => ({}));

    // Map the deploy payload to a project name + host. Adjust to your provider's
    // payload shape, or hard-code per webhook. Examples:
    //   Vercel:  body?.deployment?.name / body?.payload?.name
    //   Netlify: body?.name (site name) / body?.subdomain
    const project = (body.project || body?.deployment?.name || body?.name || "").toString();
    const host = (body.host || "vercel").toString(); // or "netlify"
    if (!project) return new Response("no project", { status: 400 });

    const resp = await fetch(
      "https://api.github.com/repos/Garv767/register/dispatches",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "deploy-relay",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          event_type: "deploy-subdomain-request",
          client_payload: { project, host },
        }),
      }
    );
    return new Response(await resp.text(), { status: resp.status });
  },
};
```

Equivalent as a Vercel serverless function (`api/relay.js`) or a Netlify
function — same three steps: check a shared secret, read the deploy payload,
POST to the `dispatches` endpoint with the token.

### Configure the deploy webhook

- **Vercel:** Project → Settings → Webhooks (or Account → Webhooks) → add the
  relay URL, event *Deployment succeeded*.
- **Netlify:** Site configuration → Build & deploy → Deploy notifications → add
  an *Outgoing webhook* on *Deploy succeeded* pointing at the relay URL.

### `client_payload` fields the workflow understands

| Field | Meaning |
| --- | --- |
| `project` | **Required.** Subdomain label. |
| `host` | `vercel` or `netlify`. |
| `netlify_site` | Netlify site host (if host is netlify). |
| `vercel_verify` | Vercel verification token (optional). |
| `preview` | Website preview URL for the PR body. |
| `purpose` | Website-purpose line. |

---

## Flow at a glance

```
deploy on Vercel/Netlify
        │  (deploy webhook)
        ▼
   tiny relay  ──POST /dispatches (PAT)──►  GitHub
        │
        ▼
"Prepare subdomain request" workflow
        │  generates domains/<project>.garv.json + <project>.garv767.json
        ▼
   branch request/<project> in this fork
        │
        ▼
   YOU: confirm the site is live, open ONE PR to is-a-dev/register,
        fill the template honestly  ✅
```

Everything up to the branch is automated; the pull request is yours to open.
