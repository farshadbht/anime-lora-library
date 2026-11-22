# Licensing and distribution policy

## Intended software model

Anime LoRA Library is intended to be proprietary software distributed to end users as a compiled Windows binary. It is not intended to be an open-source project.

To the extent the project owner holds the relevant rights, the application code, branding, documentation, and original project assets are reserved to the owner. No general right to copy, modify, redistribute, resell, sublicense, or publish the application or modified builds is granted by access to this repository.

This is a statement of the project's intended distribution model, **not a final end-user license agreement (EULA)**. The owner must complete and review the EULA before a public installer release. The final EULA must identify the correct legal owner, contact method, governing jurisdiction, effective date, and the actual permissions granted to end users. Those details are intentionally not invented here.

## Repository and source access

The repository is currently private. Access granted to collaborators is for project development and maintenance only, subject to any separate written agreement. Repository access does not authorize publication of the source code or distribution of unofficial binaries.

The intended end-user package is the compiled installer. Do not publish source code, create a public source mirror, or make the repository public as part of a binary release unless the owner explicitly decides to change that policy.

## Third-party software

The application and build process depend on third-party packages and tools. Those components are not owned by this project merely because they are included in a build. Each component remains subject to its own license and notices.

The current dependency manifests include:

- Runtime dependencies listed in `requirements.txt`.
- Build dependencies listed in `requirements-build.txt`, including PyInstaller and the runtime requirements it includes.
- The installer compiler (Inno Setup), which has separate licensing terms.

Before distributing an installer, maintainers must generate and review a complete inventory of direct and bundled/transitive dependencies, confirm the relevant licenses permit the intended distribution, and include required notices and license texts. This document is not that inventory.

## Model files and creator content

Model weights, checkpoints, images, prompts, metadata, and other content obtained from Civitai or other sources remain subject to their creators' licenses, platform terms, and applicable law. The project does not claim ownership of those materials. Users are responsible for reviewing the applicable terms before downloading, using, modifying, or redistributing creator content.

## Civitai and other services

Anime LoRA Library is an independent application. It is not affiliated with, endorsed by, or sponsored by Civitai. Civitai names, marks, services, and content remain the property of their respective owners.

## Release blockers

Do not treat the application as legally cleared for public distribution until the owner has:

1. Finalized and reviewed the EULA and confirmed the legal owner, jurisdiction, contact details, and effective date.
2. Decided and documented whether the initial binary distribution is free, paid, or otherwise restricted.
3. Completed the runtime and build dependency license inventory, including bundled notices.
4. Checked the installer compiler's licensing requirements for the owner's actual use and distribution circumstances.
5. Prepared the third-party notices and license files required by the included components.
6. Confirmed the installer does not include user data, API keys, or downloaded model content.

This document is informational and is not legal advice.
