# Bagin Code Signing Policy

## Scope and official source

This policy applies to the Windows installer packages named `Bagin-...-win-x64.exe` published for Bagin. Official source code is maintained at <https://github.com/azizgiorgis/bagini>. Official releases are built from that repository by its GitHub Actions workflows. A locally built executable is not an official signed release.

The Windows package job checks out the repository, installs the lockfile dependencies with `npm ci`, and runs `npm run dist -- --win --x64 --publish never` on a GitHub-hosted Windows runner. The workflow uploads that build output and the release job publishes the resulting files. Release versions are taken from `package.json`.

## Release and signing approval

The developer and release approver is Atilla Yılmaz, using the repository-owner GitHub account `azizgiorgis`. Release tags, the source revision, CI run, and published assets must remain traceable to the official repository. The repository owner must approve the source revision and the exact Windows artifacts before signing or publication.

## Signing service and key handling

Private code-signing keys must not be stored on a developer's local disk, committed to the repository, or placed in ordinary workflow files. Signing is intended to be delegated to SignPath Foundation or its approved signing infrastructure. Any required credentials must be provided only through the signing service's protected integration.

## Current integration status

The current `.github/workflows/release.yml` builds and publishes release artifacts but does not yet contain a SignPath signing action or signing approval gate. Therefore, this policy does not claim that current Windows installers are Authenticode-signed. Until the SignPath integration and approval gate are configured, released `.exe` files may be unsigned. Once enabled, the signing job must sign only the Windows artifact produced by the approved GitHub Actions run and record the source revision and artifact provenance.
