# Carspitch — site minimaliste

Ce dépôt contient la coquille minimale de Carspitch : **15 fichiers HTML** et **11 URLs indexables** de base, français uniquement. Chaque numéro publié du Radar ajoute une page d’archive `/fr/radar/<date>/` et une URL au sitemap.
Aucune fiche pSEO, aucun multilingue, aucun contenu généré à la chaîne. Les dossiers de fond sont sourcés, rédigés avec l’aide d’une IA et validés par Michel ; la mention figure sur chaque dossier.

- Accueil / Radar : `/fr/`, `/fr/radar/`
- Dossiers : `/fr/fiabilite/` (MG4, BYD Atto 3, Toyota Yaris)
- Méthode, à-propos, contact, légal, confidentialité
- Confirmation / désinscription, 404, 410 de retrait, redirection racine

## État de déploiement

- **Production** : `carspitch.app` est servi par **Cloudflare Workers** (domaine personnalisé, HTTPS), avec les assets statiques, l'API d'inscription et la mesure d'audience.
- **DNS** : nameservers Cloudflare ; les A/AAAA de l'apex sont gérés par le Custom Domain du Worker ; le CNAME `www` reste la redirection Gandi vers l'apex. Les MX, SPF, DKIM et SRV Gandi Mail ainsi que DKIM Brevo et DMARC sont conservés.
- **Données** : base Cloudflare **D1 juridiction UE** (`carspitch-newsletter`), tables `subscribers`, `page_views`, `radar_issues` et `radar_deliveries`.
- **E-mails** : envoi par Brevo (`alertes@carspitch.app`), réponse vers `contact@carspitch.app`, qui est un alias Gandi de `alertes@carspitch.app`. Le Radar n’utilise ni pixel ni mesure d’ouverture ou de clic.
- **GitHub Pages et l'ancien workflow d'alertes sont arrêtés.** L'ancien site reste archivé : tag `archive-site-6-langues-2026-12-28`, branche `archive/site-6-langues-2026-12-28`, zips dans `sauvegardes/`.
- L'aperçu `https://carspitch.micheldewael.workers.dev` reste disponible pour les tests.

## Anciennes URL

Le Worker est exécuté avant les assets (`run_worker_first = true` dans `wrangler.toml`) et traite les anciennes URL :

- **301** quand un équivalent direct existe : `/fr/alerte/` → `/fr/radar/` ; anciennes fiches MG4, BYD Atto 3 et Yaris/Yaris Cross couvertes par les guides → dossier correspondant (formes `/voiture/...` et `/fr/voiture/...`, avec ou sans slash final, query string conservée) ;
- **410 Gone** pour les autres anciennes fiches, pages prix, marques, comparaisons, classements, langues (`/en/`, `/de/`, `/nl/`, `/es/`, `/it/`) et anciens dossiers (`/confirmation/`, `/trial/`, `/og/`, `/scanner/`, `/voiture/`).

Aucune redirection massive vers l'accueil. La page 404 reste un vrai 404 et ne redirige plus en JavaScript. La logique et ses tests sont dans `worker/legacy.mjs` et `worker/legacy.test.mjs`.

Le code du Worker, le schéma D1 et la configuration Wrangler se trouvent dans le workspace, sous `autoreport/worker/` et `autoreport/wrangler.toml` (hors de ce dépôt de site construit). Les secrets (`TOKEN_SECRET`, `BREVO_API_KEY`, `RADAR_ADMIN_TOKEN`) ne sont jamais versionnés. Le fichier `autoreport/cloudflare-migration-2026-12-29.md` documente la bascule et le pipeline Radar.

## Radar à pépites — pipeline

Le pipeline vit dans le workspace, sous `autoreport/radar/` :

- `scan.mjs` interroge **AutoScout24 (Belgique, France)** et **2ememain (Belgique)** sur la shortlist de 21 modèles (japonais, européens/coréens, quatre électriques), estime un **prix attendu** (régression log-linéaire âge + km, sinon médiane de panier étroit) et écrit un **brouillon** dans `issues/<date>.json` ;
- `review.mjs` affiche le brouillon et ses alternatives ; `--approve` le passe en `approved`, sans rien publier ni envoyer ;
- `review-ui.mjs` ouvre une interface locale (`127.0.0.1:8787`) pour lire, approuver puis publier depuis le navigateur ; un raccourci « Relire le Radar » est installé sur le Bureau ;
- `publish.mjs <date>` vérifie les liens, construit et contrôle le site, déploie, puis envoie aux abonnés confirmés via le Worker (journal D1, liens de désinscription individuels). Seuls les numéros `published` sont rendus par le build et ajoutés au sitemap ;
- `weekly.mjs` lance le scan du lundi et notifie Michel du brouillon (notification interne uniquement). Il n’approuve ni ne publie aucun numéro.

La tâche Windows `Carspitch Radar` exécute `weekly.mjs` le lundi à 07:00 (session ouverte requise). Les brouillons, alternatives et URL de l’annonce écartée restent locaux ; seuls les champs éditoriaux sont publiés.

La comparaison est segmentée par pays, motorisation, boîte et palier de puissance (capacité batterie pour l’électrique) ; le vendeur (professionnel/particulier) est pris en compte. Le prix attendu vient d’une **régression log-linéaire** âge + km quand la cohorte compte au moins 15 annonces propres, sinon d’une **médiane de panier étroit** (±1 an, ±15 000 km ; ±20 000 km pour l’électrique). La grille de décote dépend de la tranche de prix attendu (double condition en pourcentage et en euros) : 15 %/1 000 € sous 10 000 €, 12 %/1 500 € de 10 000 à 20 000 €, 10 %/2 500 € au-delà. Plafonds éditoriaux : **130 000 km**, **150 000 km** pour les hybrides japonaises (bilan batterie hybride obligatoire) ; au-delà de 25 000 km/an, revue manuelle ; sous 4 000 km/an, alerte de contrôle renforcé ; étiquettes 95 000–125 000 km, 100 000–110 000 km et hybride ≥ 120 000 km. Chaque modèle a une fenêtre d’années, un plafond de prix et une whitelist moteur (voir `radar/config.mjs`). Une semaine sans au moins trois modèles avec une pépite saine ne produit pas de numéro.

Une mémoire locale des annonces (`radar/data/observations.json`) détecte les baisses de prix de 8 à 15 % après 3 à 6 semaines : c’est un second déclencheur, plafonné par la grille. La case électrique est optionnelle (une place maximum) : MG4, BYD Atto 3, Hyundai Ioniq 5 et Hyundai Kona Electric, comparaison par capacité batterie (palier de 10 kWh, 4 comparables minimum) et contrôles batterie, charge et ADAS renforcés.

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
