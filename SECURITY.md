# Security Policy

WearKit handles OAuth credentials and personal health data, so we take security reports seriously.
Thank you for helping keep WearKit and its users safe.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull
requests.**

Report them privately through GitHub's private vulnerability reporting:

1. Go to the [Security tab](https://github.com/aaryanved/Open-WearKit/security) of this repository.
2. Click **Report a vulnerability**.
3. Fill in the form.

Only the maintainers can see your report. Please include:

- the affected version or commit;
- a description of the issue and its impact;
- steps to reproduce, or a proof of concept;
- any suggested fix, if you have one.

**Do not include real health data, access tokens, refresh tokens, or client secrets in your report.**
Use synthetic values. If you accidentally exposed a real credential while investigating, revoke it.

## What to expect

WearKit is maintained by a small team, so we can't promise fixed response times. We aim to:

- acknowledge your report within 7 days;
- keep you informed while we investigate and fix the issue;
- credit you in the security advisory when the fix is released, unless you prefer to stay anonymous.

Please give us a reasonable amount of time to release a fix before you disclose the issue publicly.

## Scope

In scope:

- the `wearkit` npm package: the SDK, the Google Health provider, and the CLI;
- code that the CLI generates into users' projects;
- the example applications in this repository.

Examples of issues we especially want to hear about:

- tokens or client secrets that could reach a browser, a log, or an error message;
- weaknesses in token encryption or token storage;
- OAuth flaws, such as missing `state` validation or authorization code injection;
- webhook signature or authorization checks that can be bypassed;
- generated code that is insecure by default.

Out of scope:

- vulnerabilities in the Google Health API or other Google services. Report those to Google through
  the [Google Bug Hunters](https://bughunters.google.com/) program;
- vulnerabilities in an application that uses WearKit, unless WearKit itself causes them.

## Supported versions

WearKit has not reached 1.0.0. Security fixes are released only for the latest published version.
