# Contributing to WearKit

Thanks for your interest in WearKit. This guide covers how to set up the repository, the standards a
change needs to meet, and how pull requests get reviewed.

WearKit handles personal health data and OAuth credentials. Please read
[Working with health data and credentials](#working-with-health-data-and-credentials) before you
write code that touches tokens, API responses, or logs.

## Ways to contribute

- **Report a bug** with the bug report issue template.
- **Propose a feature** with the feature request template. For anything larger than a small fix,
  open an issue first so we can agree on the approach before you write the code.
- **Improve the documentation.** Fixes to unclear or wrong docs are always welcome.
- **Report a security vulnerability privately.** Never open a public issue for one. See
  [SECURITY.md](SECURITY.md).

## Development setup

Prerequisites:

- Node.js 22.12 or later. The repository's `.nvmrc` pins the version used for local development.
- pnpm 10. The version is pinned in `package.json`, and [Corepack](https://nodejs.org/api/corepack.html)
  picks it up for you: run `corepack enable` once.

```bash
git clone https://github.com/aaryanved/Open-WearKit.git
cd Open-WearKit
pnpm install
pnpm check
```

`pnpm check` runs everything CI runs. If it passes locally, CI should pass too.

| Command          | What it does                                             |
| ---------------- | -------------------------------------------------------- |
| `pnpm check`     | Format check, build, lint, type check, and tests         |
| `pnpm test`      | Run the test suite once                                  |
| `pnpm typecheck` | Type-check every workspace package                       |
| `pnpm lint`      | Run ESLint                                               |
| `pnpm format`    | Format all files with Prettier                           |
| `pnpm build`     | Build the `wearkit` package into `packages/wearkit/dist` |

You don't need Google credentials to develop or test WearKit. The test suite runs entirely against
recorded fixtures and mocked HTTP responses.

## Repository layout

```
packages/wearkit/   The published npm package: SDK, Google Health provider, and CLI
examples/           Example applications (not published)
docs/               Architecture decisions and reference material
```

## Making a change

1. Fork the repository and create a branch from `main`. Name it after the change, for example
   `fix/refresh-token-expiry` or `feat/cli-express-detection`.
2. Make your change, with tests. Bug fixes should include a test that fails without the fix.
3. Run `pnpm check`.
4. Add an entry to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) if users will notice
   the change.
5. Open a pull request and fill in the template.

### Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
<type>(<optional scope>): <summary in the imperative mood>
```

Common types are `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, and `ci`. Useful scopes
include `sdk`, `cli`, `auth`, `google`, and `webhooks`. Examples:

```
feat(cli): detect Express projects
fix(auth): treat invalid_grant as a revoked connection
docs: explain the 100-user limit for unverified apps
```

Mark breaking changes with `!` after the type or scope, and explain the migration in the commit body:

```
feat(sdk)!: return sleep durations in seconds
```

Keep each commit to one coherent change. Small, focused pull requests are reviewed faster.

## Code standards

- **TypeScript strict mode.** Avoid `any`. Public APIs need explicit types and TSDoc comments.
- **No new runtime dependencies without discussion.** The SDK currently has none. Every dependency
  becomes part of every user's supply chain, so open an issue first.
- **Verify provider behavior against official documentation.** Don't add an endpoint, scope, or field
  based on a blog post or an old tutorial. Link the Google Health API documentation or the API's
  discovery document in your pull request.
- **Don't claim support that doesn't exist.** If the provider doesn't return a metric, WearKit must
  report it as unavailable rather than returning a fabricated or zero value.
- **Tests are deterministic.** No network access, no real clocks where time matters, and no live
  accounts.

## Working with health data and credentials

- Never commit real OAuth client secrets, access tokens, refresh tokens, or `.env` files.
- Never commit real health data, including your own. Test fixtures must be synthetic. If you base a
  fixture on a real response, replace every value and identifier first.
- Never log tokens, authorization codes, or health values. Errors may include data type names and HTTP
  status codes, but not response bodies that could contain health data.
- Tokens stay on the server. Code that would send a refresh token or client secret to a browser will
  not be merged.

## Pull request review

A maintainer reviews every pull request. To be merged, a pull request needs:

- passing CI;
- tests for new behavior;
- documentation for any user-visible change;
- a clear description of what changed and why.

Reviewers may ask for changes. That's a normal part of the process, not a rejection.

## Versioning and releases

WearKit follows [Semantic Versioning](https://semver.org/). Until 1.0.0, minor versions may contain
breaking changes; these are always listed in the changelog. Releases are made by the maintainer.

To release, the maintainer bumps the version in `packages/wearkit/package.json`, dates the changelog
entry, and pushes a matching tag (`v1.2.3`). The [release workflow](.github/workflows/release.yml)
then checks, tests, and publishes the package with npm trusted publishing: no npm token exists
anywhere, and npm records which workflow built each version. Only a maintainer can push tags.

## License

WearKit is licensed under the [Apache License 2.0](LICENSE). Under section 5 of that license, any
contribution you intentionally submit for inclusion in WearKit is licensed under the same terms. You
don't need to sign a separate agreement.

## Code of Conduct

Everyone who participates in this project is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).
