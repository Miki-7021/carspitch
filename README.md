# Carspitch — site minimaliste (branche `reset-minimal`)

Ce dépôt contient la coquille minimale de Carspitch : **15 fichiers HTML**, **11 URLs indexables**, français uniquement.
Aucune fiche pSEO, aucun multilingue, aucun contenu généré à la chaîne.

- Accueil / Radar : `/fr/`, `/fr/radar/`
- Dossiers : `/fr/fiabilite/` (MG4, BYD Atto 3, Toyota Yaris)
- Méthode, à-propos, contact, légal, confidentialité
- Confirmation / désinscription, 404, redirection racine

## État de déploiement

- **DNS** : `carspitch.app` utilise Cloudflare depuis le 29 décembre 2026 (nameservers Gandi remplacés ; zone active). Les 27 enregistrements sont en DNS only pour préserver l'existant.
- **Site en ligne actuel** : ancienne version 6 langues sur `main` / GitHub Pages, toujours servie via le DNS Cloudflare.
- **Aperçu Cloudflare** : `https://carspitch.micheldewael.workers.dev` (Worker `carspitch`, assets statiques + API + D1 UE + cron).
- **Bascule du site vers le Worker** : pas encore faite ; elle attend la relecture des textes. Il faudra ensuite retirer les A/AAAA GitHub Pages, attacher `carspitch.app` au Worker et désactiver GitHub Pages.
- **Contact** : `contact@carspitch.app` est un alias Gandi de `alertes@carspitch.app` ; l'envoi des e-mails passe par Brevo.

Le code du Worker, le schéma D1 et la configuration Wrangler se trouvent dans le workspace, sous `autoreport/worker/` et `autoreport/wrangler.toml` (hors de ce dépôt de site construit). Les secrets ne sont jamais versionnés.

Archive de l'ancien site : tag `archive-site-6-langues-2026-12-28`.

## Build et QA

Depuis la racine du workspace :

```powershell
node autoreport/build-minimal.mjs
node autoreport/qa-minimal.mjs
```

Déploiement Cloudflare (depuis `autoreport/`, Wrangler installé ou via `npx wrangler`) :

```powershell
npx wrangler deploy
```

Le fichier `.assetsignore` empêche Workers Assets de téléverser `.git`, `CNAME`, `README.md` et `.nojekyll`.
