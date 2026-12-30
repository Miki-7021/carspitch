# Carspitch — site minimaliste

Ce dépôt contient la coquille minimale de Carspitch : **15 fichiers HTML**, **11 URLs indexables**, français uniquement.
Aucune fiche pSEO, aucun multilingue, aucun contenu généré à la chaîne. Les dossiers de fond sont sourcés, rédigés avec l’aide d’une IA et validés par Michel ; la mention figure sur chaque dossier.

- Accueil / Radar : `/fr/`, `/fr/radar/`
- Dossiers : `/fr/fiabilite/` (MG4, BYD Atto 3, Toyota Yaris)
- Méthode, à-propos, contact, légal, confidentialité
- Confirmation / désinscription, 404, 410 de retrait, redirection racine

## État de déploiement

- **Production** : `carspitch.app` est servi par **Cloudflare Workers** (domaine personnalisé, HTTPS), avec les assets statiques, l'API d'inscription et la mesure d'audience.
- **DNS** : nameservers Cloudflare ; les A/AAAA de l'apex sont gérés par le Custom Domain du Worker ; le CNAME `www` reste la redirection Gandi vers l'apex. Les MX, SPF, DKIM et SRV Gandi Mail ainsi que DKIM Brevo et DMARC sont conservés.
- **Données** : base Cloudflare **D1 juridiction UE** (`carspitch-newsletter`), tables `subscribers` et `page_views`.
- **E-mails** : envoi par Brevo (`alertes@carspitch.app`), réponse vers `contact@carspitch.app`, qui est un alias Gandi de `alertes@carspitch.app`.
- **GitHub Pages et l'ancien workflow d'alertes sont arrêtés.** L'ancien site reste archivé : tag `archive-site-6-langues-2026-12-28`, branche `archive/site-6-langues-2026-12-28`, zips dans `sauvegardes/`.
- L'aperçu `https://carspitch.micheldewael.workers.dev` reste disponible pour les tests.

## Anciennes URL

Le Worker est exécuté avant les assets (`run_worker_first = true` dans `wrangler.toml`) et traite les anciennes URL :

- **301** quand un équivalent direct existe : `/fr/alerte/` → `/fr/radar/` ; anciennes fiches MG4, BYD Atto 3 et Yaris/Yaris Cross couvertes par les guides → dossier correspondant (formes `/voiture/...` et `/fr/voiture/...`, avec ou sans slash final, query string conservée) ;
- **410 Gone** pour les autres anciennes fiches, pages prix, marques, comparaisons, classements, langues (`/en/`, `/de/`, `/nl/`, `/es/`, `/it/`) et anciens dossiers (`/confirmation/`, `/trial/`, `/og/`, `/scanner/`, `/voiture/`).

Aucune redirection massive vers l'accueil. La page 404 reste un vrai 404 et ne redirige plus en JavaScript. La logique et ses tests sont dans `worker/legacy.mjs` et `worker/legacy.test.mjs`.

Le code du Worker, le schéma D1 et la configuration Wrangler se trouvent dans le workspace, sous `autoreport/worker/` et `autoreport/wrangler.toml` (hors de ce dépôt de site construit). Les secrets (`TOKEN_SECRET`, `BREVO_API_KEY`) ne sont jamais versionnés. Le fichier `autoreport/cloudflare-migration-2026-12-29.md` documente la bascule.

## Build, QA et déploiement

Depuis la racine du workspace :

```powershell
node autoreport/build-minimal.mjs
node autoreport/qa-minimal.mjs
```

Déploiement Cloudflare (depuis `autoreport/`, Wrangler installé ou via `npx wrangler`) :

```powershell
npx wrangler deploy
```

La configuration Wrangler attache `carspitch.app` comme domaine personnalisé du Worker. Le fichier `.assetsignore` empêche Workers Assets de téléverser `.git`, `CNAME`, `README.md` et `.nojekyll`.
