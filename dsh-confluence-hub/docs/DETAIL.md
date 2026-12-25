![Confluence Hub channel selector, statistics and account list](preview.svg)

Switch between WorkBuddy, CodeArts and connected channels in the header. Open **更多渠道** to select another client. Each channel uses the existing local DSH services for sign-in, model catalogs and quotas.

**Plugin self-update**: once a new version is published to GitHub, the update card at the top of the Updates page, the DSH plugin detail page and a dot on the sidebar icon show the available version. Click **一键更新** to upgrade online (Release `.tgz` first with pinned-git fallback, automatic rollback on failure; `link:` or ZIP-directory installs migrate to a managed online source on their first update). Accounts, tokens, keys and gateway settings live under `~/.dsh/` and are never touched by plugin updates.
