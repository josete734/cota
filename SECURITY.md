# Security

## Report a problem privately

Use [GitHub private vulnerability reporting](https://github.com/josete734/cota/security/advisories/new). Include the affected version, operating system, installation method, impact and the smallest reproduction you can provide with synthetic data.

Leave out credentials, pairing codes, session cookies, certificates, private photos, model weights and workspace databases. If a credential was exposed, revoke it with the provider before sharing a redacted report. Use [public issues](https://github.com/josete734/cota/issues) for ordinary bugs and feature requests.

## Deployment boundaries

- **Local access.** The default service listens on loopback without a password and trusts everyone who uses that computer. Use a trusted one and keep the port off the public internet.
- **Network access.** Use [private HTTPS pairing](docs/SETUP.md#private-network) only for trusted devices. Paired users share all projects, saved provider accounts and compute. They cannot change the accounts or quit Cota.
- **Cota Web.** Only the linked Cometa account can reach the computer, with the [permissions](cloud/README.md#permissions) you turn on there. The relay passes traffic through Cloudflare. Tailscale does not.
- **Models.** Load weights only from sources you trust. Loading a model can execute code. Keep untrusted files out of the `models` folder.
- **Accounts.** Cota keeps [provider keys](docs/PROVIDERS.md#saved-accounts) in a private file outside the project data and never sends them back to the browser. Never put secrets in URLs, model IDs or agent arguments.
- **Agents.** Start with [read-only MCP](docs/MCP.md). Review actions in your client before enabling exports, edits, remote inference or training. Apps connected through Cota Web get every tool, so approve only the ones you started connecting.
- **Backups.** Treat dataset exports, project archives and training artifacts as private. Inspect provenance, original names and group metadata before sharing.

Use the [latest release](https://github.com/josete734/cota/releases/latest) when checking whether a problem still occurs.
