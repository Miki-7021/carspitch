# Carspitch — site minimaliste (branche `reset-minimal`)

Ce dépôt contient la coquille minimale de Carspitch : **15 fichiers HTML**, **11 URLs indexables**, français uniquement.
Aucune fiche pSEO, aucun multilingue, aucun contenu généré à la chaîne.

- Accueil / Radar : `/fr/`, `/fr/radar/`
- Dossiers : `/fr/fiabilite/` (MG4, BYD Atto 3, Toyota Yaris)
- Méthode, à-propos, contact, légal, confidentialité
- Confirmation / désinscription, 404, redirection racine

La branche `main` et le site en ligne restent sur l’ancienne version jusqu’à relecture et fusion.
Archive de l’ancien site : tag `archive-site-6-langues-2026-12-28`.

Build (depuis le workspace) : `node autoreport/build-minimal.mjs` puis `node autoreport/qa-minimal.mjs`.
