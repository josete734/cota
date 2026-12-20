# Security

## Report a problem privately

Use [GitHub private vulnerability reporting](https://github.com/josete734/cota/security/advisories/new). Include the affected version, operating system, installation method, impact and the smallest reproduction you can provide with synthetic data.

Leave out credentials, pairing codes, session cookies, certificates, private photos, checkpoints and workspace databases. If a credential was exposed, revoke it with the provider before sharing a redacted report. Use [public issues](https://github.com/josete734/cota/issues) for ordinary bugs and feature requests.

## Deployment boundaries

- **Local access.** The default service trusts the host and listens on loopback without a password. Use a trusted machine and keep the port off the public internet.
- **Network access.** Use [private HTTPS pairing](docs/SETUP.md#private-network) only for trusted devices. Paired users share the host’s workspace, provider accounts and compute privileges.
- **Models.** Load checkpoints only from sources you trust. Model loading can execute code. Keep untrusted files out of the models directory.
- **Accounts.** Store [provider credentials](docs/PROVIDERS.md#host-accounts) outside the repository. Never put secrets in URLs, model IDs or agent arguments.
- **Agents.** Start with [read-only MCP](docs/MCP.md). Review actions in your client before enabling exports, edits, remote inference or training.
- **Backups.** Treat dataset exports, project archives and training artifacts as private. Inspect provenance, original names and group metadata before sharing.

Use the [latest release](https://github.com/josete734/cota/releases/latest) when checking whether a problem still occurs.
