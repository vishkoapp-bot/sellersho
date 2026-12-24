# Project workflow

- For authorized development, follow this order: change, validate, commit, and push. Production deployment requires the user's explicit approval of the release after reviewing the isolated test results. A request to build, test, commit, or push alone does not authorize deployment.
- Always exclude the 13 Persian documents under `docs/fa/` from commits and deployment. Do not ask about including them.
- Network-reward development is paused. Keep `backend/internal/networkreward/` outside commits and deployment until the user explicitly resumes it.
- Use `deploy.ps1` for production releases. It ships committed source, builds both apps, preserves runtime credentials, creates a verified backup, and checks health.
- Preserve the server's existing services and primary-site access. Moving Xray from port 443 to 24443 was explicitly authorized for enabling seller-domain HTTPS; do not make additional unrelated service changes.
- Never print deployment passwords, private keys, API keys, or full runtime environments. Backups containing secrets stay on the server with restricted permissions.

## Live release policy

- Production is `sellersho.com` on `185.129.117.9` (SSH alias `sellersho-newserver`). The retired host is outside the deployment scope.
- Use the rolling mode of `deploy.ps1` for compatible application releases. Keep the existing HTTPS edge serving, verify temporary capacity before shifting traffic, drain in-flight requests before retiring an upstream, and verify readiness and release identity before serving the new revision. Preserve prior browser assets, existing sessions, and shared PostgreSQL, Redis, and upload storage.
- Rehearse the full rollout and recovery on an isolated Compose stack before the first production use or any change to the rollout mechanism. Exercise in-flight signup, checkout, and payment callbacks with synthetic data and fake providers, including candidate failure and checks for lost or duplicate writes. Report any gaps and the tested SHA to the user before requesting production approval.
- A blocked rolling release stays blocked. Database migrations, incompatible application contracts, or infrastructure changes need a separately tested and approved release plan. Use `-AllowServiceRestart` only with separate explicit approval for a maintenance window.
- Use read-only production verification after an approved release. Do not send real SMS, register real accounts, create real orders, or move real money as part of deployment checks. See `docs/operations/rolling-release.md` for the rollout procedure.
