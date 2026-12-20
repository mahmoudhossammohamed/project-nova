# Branch strategy

Trunk-based with short-lived branches.

- `main` – always releasable; protected (PR + green CI required, linear history preferred – squash merge).
- Feature branches: `feat/<scope>-<short-desc>`, fixes: `fix/<scope>-<short-desc>`, plus `chore/`, `docs/`, `refactor/`, `test/`, `ci/`.
  Keep them < 3 days old; rebase on `main` before opening the PR.
- Releases: tag `vMAJOR.MINOR.PATCH` on `main`. Mobile store builds are cut from tags (`mobile-vX.Y.Z+build`). Hotfixes branch from the tag (`hotfix/<desc>`) and are merged back to `main`.
- Database migrations are forward-only; a migration must be backward compatible with the previous API version (expand → migrate → contract) so rolling deploys are safe.
- Environment mapping: PR → preview/CI, `main` → staging, tag → production (see `docs/DEPLOYMENT.md`).
