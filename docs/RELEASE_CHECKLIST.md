# Release readiness checklist

Use this checklist before publishing any installer. A successful build and passing automated tests do not, by themselves, establish legal, security, or release readiness.

## Ownership and legal

- [ ] Confirm the legal owner/publisher name.
- [ ] Confirm the contact address for legal and support notices.
- [ ] Choose the governing jurisdiction and effective date.
- [ ] Decide whether the initial distribution is free, paid, or otherwise restricted.
- [ ] Finalize and obtain appropriate review of the EULA.
- [ ] Confirm the rights to all original artwork, icons, fonts, and other bundled assets.
- [ ] Review Civitai branding and ensure the product is clearly described as independent and unaffiliated.
- [ ] Complete a runtime and transitive dependency license inventory.
- [ ] Complete a build-tool and installer license review, including Inno Setup for the actual distribution circumstances.
- [ ] Include all required third-party license texts and notices.

## Security and privacy

- [ ] Recheck that API keys and local user data are excluded from the installer and Git.
- [ ] Verify that the Civitai API key is only sent to trusted Civitai hosts.
- [ ] Review network behavior and update the privacy notice if it changes.
- [ ] Review logs and error messages for accidental secret exposure.
- [ ] Configure a private vulnerability-reporting channel before inviting external users.
- [ ] Decide whether to add Windows Credential Manager support instead of plain-text API-key storage.

## Build and installation

- [ ] Build from the intended release commit on a clean Windows environment.
- [ ] Scan the output and installer with reputable security tools.
- [ ] Test a fresh install on a clean Windows 10/11 x64 machine.
- [ ] Test an upgrade from a supported previous installation.
- [ ] Verify migration preserves external imported model paths.
- [ ] Verify migration does not overwrite existing destination files.
- [ ] Verify uninstall removes application shortcuts but preserves user data.
- [ ] Verify reinstall can reopen the preserved library.
- [ ] Test the installer on a second Windows machine/user account.
- [ ] Confirm version numbers, publisher metadata, icons, and shortcuts.
- [ ] Consider code signing and document the signing certificate/publisher identity.
- [ ] Confirm the installer contains no API key, settings, library index, downloads, or logs.

## Publishing

- [ ] Decide where the binary will be hosted. The source repository is currently private; a release hosted there will not be publicly downloadable.
- [ ] Decide whether the source repository remains private. Do not make it public as a side effect of publishing a binary.
- [ ] Prepare release notes, system requirements, installation steps, privacy notice, and EULA.
- [ ] Publish only the intended compiled installer and required notices.
- [ ] Provide a checksum for the installer.
- [ ] Confirm the public support and vulnerability-reporting routes.
- [ ] Verify all public links and release instructions from a non-collaborator account.
