# Security

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use
GitHub's private reporting instead: the repository's **Security** tab,
then **Report a vulnerability**.

Include the affected version, the steps to reproduce and the expected
impact. You will get an answer as soon as possible; the fix is released
before the details of the issue.

## Supported versions

Only the latest release (image `ghcr.io/dnkreis/g8keeper:latest` and the
latest `vX.Y.Z` tag) receives security fixes.

## Scope

G8Keeper assumes a deployment that follows the
[README](README.md#requirements): behind a reverse proxy that replaces
`X-Forwarded-For`, with an exact `TRUST_PROXY_HOPS`, and a healthcheck /
metrics port that cannot be reached from the Internet. Issues that only
occur outside these conditions are still welcome, but will be handled as
hardening improvements.
